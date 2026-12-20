"""Everything that is loaded once per process: chunks, vectors, BM25, reranker, Act reference graph, LLM."""
import re
import threading
import time
from typing import Any

import networkx as nx
import numpy as np
import tiktoken
from tax_rag import caching
from tax_rag import config as rag_config
from tax_rag.knowledge_base import KnowledgeBase

from . import settings
from .settings import CACHE_DB


def gemini_llm():
    """Notebook 09's rate-limited Gemini, with the model and requests per minute from settings (.env can change them)."""
    from langchain_core.rate_limiters import InMemoryRateLimiter
    from langchain_google_genai import ChatGoogleGenerativeAI
    return ChatGoogleGenerativeAI(model=settings.LLM_MODEL, max_retries=6,
                                  rate_limiter=InMemoryRateLimiter(requests_per_second=settings.LLM_REQUESTS_PER_MINUTE / 60))


class Engine:
    def __init__(self, llm=None):
        start = time.perf_counter()
        self.kb = KnowledgeBase()                       # chunks + Chroma + BM25 + FlashRank (notebook 09)
        self.ids = self.kb.ids
        self.position = {cid: n for n, cid in enumerate(self.ids)}
        self.vectors = self._load_vectors()             # (4912, 384), normalised, same order as self.ids
        self.parents = self._parent_groups()
        self.section_ids, self.ref_graph = self._reference_graph()
        self.encoder = tiktoken.get_encoding("cl100k_base")
        if llm is None:
            from . import keys
            # no key: the app runs, LLM calls explain what to do
            llm = gemini_llm() if keys.KEY_AT_START else keys.MissingKeyLLM()
            keys.STAND_IN = not keys.KEY_AT_START
        self.llm = llm
        self.embed_model = rag_config.EMBED_MODEL
        self.rerank_model = rag_config.RERANK_MODEL
        self.llm_model = settings.LLM_MODEL
        # notebook 10: the chunk set's fingerprint goes into every cache key, so a re-index invalidates old entries
        self.index_version = caching.index_version([self.kb.chunks[i] for i in self.ids])
        self.query_cache = caching.EmbeddingCache(CACHE_DB, self.embed_model, kind="query")
        self.kv = caching.KVCache(CACHE_DB)
        self.semantic = caching.SemanticCache(self.kv)
        self.load_seconds = round(time.perf_counter() - start, 1)

    # ------------------------------------------------------------------ loading
    def _load_vectors(self):
        got = self.kb.collection.get(include=["embeddings"])
        by_id = dict(zip(got["ids"], got["embeddings"]))
        matrix = np.array([by_id[cid] for cid in self.ids], dtype=np.float32)
        return matrix / np.linalg.norm(matrix, axis=1, keepdims=True)

    def _parent_groups(self):
        groups = {}
        for cid in self.ids:
            parent = self.kb.chunks[cid]["metadata"].get("parent_id")
            if parent:
                groups.setdefault(parent, []).append(cid)
        return groups

    def _reference_graph(self):
        """Notebook 08 Graph RAG: section -> sections it cites."""
        section_ids = {}
        for cid in self.ids:
            meta = self.kb.chunks[cid]["metadata"]
            if meta.get("source_type") == "law" and meta.get("section"):
                section_ids.setdefault(str(meta["section"]), []).append(cid)
        graph = nx.DiGraph()
        for section, ids in section_ids.items():
            text = " ".join(self.kb.chunks[i]["text"] for i in ids)
            for cited in re.findall(r"sections?\s+(\d{1,3}[A-Z]?)\b", text):
                if cited != section and cited in section_ids:
                    graph.add_edge(section, cited)
        return section_ids, graph

    # ------------------------------------------------------------------ helpers
    def chunk(self, cid):
        return self.kb.chunks[cid]

    def meta(self, cid):
        return self.kb.chunks[cid]["metadata"]

    def embed_query(self, text):
        vec = np.asarray(next(self.kb.embedder.query_embed([text])), dtype=np.float32)
        return vec / np.linalg.norm(vec)

    def embed_query_cached(self, text, use_cache=True):
        """(vector, "hit" | "miss" | "off"): the query embedding cache keyed by (model, "query", sha256(text))."""
        if not use_cache:
            return self.embed_query(text), "off"
        found = self.query_cache.get_many([caching.sha256_text(text)])
        if found:
            return next(iter(found.values())), "hit"
        vec = self.embed_query(text)
        self.query_cache.put_many({caching.sha256_text(text): vec})
        return vec, "miss"

    def embed_passages(self, texts):
        vecs = np.array(list(self.kb.embedder.passage_embed(texts)), dtype=np.float32)
        return vecs / np.linalg.norm(vecs, axis=1, keepdims=True)

    def vectors_for(self, ids):
        return self.vectors[[self.position[i] for i in ids]]

    def tokens(self, text):
        return len(self.encoder.encode(text))

    def describe(self, cid, width=90):
        """Short label used everywhere in the trace."""
        meta = self.meta(cid)
        text = " ".join(self.chunk(cid)["text"].split())
        return {"id": cid, "file": meta.get("path", "").split("/")[-1], "title": meta.get("title", ""),
                "access": meta.get("access_level"), "year": meta.get("latest_ay") or "",
                "section": meta.get("section"), "snippet": text[:width]}


# ------------------------------------------------------------------ first run: no data yet
NB_CMD = "cd notebooks; ..\\.venv\\Scripts\\jupyter nbconvert --to notebook --execute --inplace --ExecutePreprocessor.timeout=-1 "
STEPS = {   # what each missing piece needs, in the order to run it
    "data": {"notebook": "00", "title": "Download the official data and the golden set", "builds": "data/raw/, data/eval/golden_qa.json",
             "command": NB_CMD + "00_setup_and_data.ipynb"},
    "chunks": {"notebook": "02", "title": "Split the documents into chunks", "builds": "data/chunks/chunks.jsonl",
               "command": NB_CMD + "02_document_parsing_and_chunking.ipynb"},
    "index": {"notebook": "03", "title": "Embed the chunks and build the vector index (local, ~6 min)", "builds": "data/chroma_tax/",
              "command": NB_CMD + "03_embeddings_and_hybrid_search.ipynb"},
}


class NotReady(RuntimeError):
    """The knowledge base can't load yet. Turned into a 503 that says exactly which notebook to run."""

    def __init__(self, missing, detail):
        super().__init__(detail)
        self.missing, self.detail = missing, detail

    def to_dict(self) -> dict[str, Any]:
        return {"code": "not_ready", "detail": self.detail, "missing": self.missing,
                "steps": [{"id": m, **STEPS[m]} for m in self.missing if m in STEPS]}


def missing_data():
    """Which build steps have not run. Looks at files only: opening Chroma on a missing folder would create it."""
    from .settings import DATA_RAW, GOLDEN_FILE
    missing = []
    if not (DATA_RAW / "corpus_index.json").exists() or not GOLDEN_FILE.exists():
        missing.append("data")
    if not rag_config.CHUNKS_FILE.exists():
        missing.append("chunks")
    if not (rag_config.CHROMA_DIR / "chroma.sqlite3").exists():
        missing.append("index")
    return missing


_engine = None
_failure = None
_lock = threading.Lock()


def get_engine():
    """The loaded engine, or NotReady. A missing-files failure is re-checked on every call (cheap), so the app
    picks the data up as soon as the notebooks have written it, without a restart."""
    global _engine, _failure
    if _engine is not None:
        return _engine
    with _lock:
        if _engine is not None:
            return _engine
        missing = [m for m in missing_data() if m in ("chunks", "index")]     # what loading needs
        if missing:
            nbs = [STEPS[m]["notebook"] for m in missing_data()]
            names = f"notebook {nbs[0]}" if len(nbs) == 1 else "notebooks " + ", ".join(nbs[:-1]) + " and " + nbs[-1]
            _failure = NotReady(missing_data(), f"No knowledge base yet: run {names} first (see the Home tab).")
            raise _failure
        if _failure is not None and not _failure.missing:
            raise _failure                          # a load error: retried only by retry_engine()
        try:
            _engine = Engine()
            _failure = None
        except Exception as exc:                    # e.g. index built with another embedding model
            _failure = NotReady([], f"The knowledge base failed to load: {exc}")
            raise _failure from exc
        return _engine


def retry_engine():
    """Home's "Check again": forget a load error and try once more."""
    global _failure
    with _lock:
        if _engine is None:
            _failure = None
    try:
        return get_engine()
    except NotReady:
        return None


def engine_or_none():
    try:
        return get_engine()
    except NotReady:
        return None


def not_ready_info() -> dict[str, Any] | None:
    if _engine is not None:
        return None
    try:
        get_engine()
        return None
    except NotReady as exc:
        return exc.to_dict()


def set_engine(engine):
    """Tests inject an engine with a fake LLM."""
    global _engine
    _engine = engine
