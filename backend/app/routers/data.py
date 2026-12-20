"""Data tab: what is stored and how (notebook 10). This is an admin view: everything is visible, including the
synthetic private returns. Nothing here calls the LLM.

- /overview                sizes and counts of every store
- /files, /file, /raw/...  original sources (with their sha256 and chunks)
- /chunks, /chunk/{id}     chunk text, metadata, text hash
- /embedding/{id}          the stored vector, its neighbours, and where it is cached
- /hashes                  manifest vs disk now, duplicates, index records vs chunks.jsonl
- /cache                   app caches (query vectors, retrieval, LLM, semantic); DELETE clears one
- /golden                  golden questions joined with their labelled relevant chunk ids
- /index/info, /index/search, /index/term
                           the six index structures (Flat, IVF, HNSW mirror, PQ, TF-IDF, BM25): how each stores the
                           vectors or terms, and one query through all of them, with the walk / probed clusters
- /cache/explain           how each cache layer would build its key for a question, and whether it is stored
"""
import json
import time
from functools import lru_cache
from pathlib import Path

import numpy as np
from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import FileResponse
from tax_rag import caching, config as rag_config

from ..engine import get_engine
from ..indexes import get_lab
from ..personas import PERSONAS
from ..pipeline import runner
from ..pipeline.config import PRESETS, PipelineConfig
from ..pipeline.steps import cache as cache_steps
from ..settings import CACHE_DB, DATA_RAW

router = APIRouter(prefix="/api/data", tags=["data"])
TEXT_SUFFIXES = {".md", ".json", ".txt"}
MEDIA = {".pdf": "application/pdf", ".md": "text/markdown; charset=utf-8", ".json": "application/json", ".txt": "text/plain"}
NAMESPACES = {"retrieval": "Retrieval results", "llm": "LLM replies (exact)", "semantic": "Answers (semantic)"}


def _dir_bytes(path: Path):
    return sum(p.stat().st_size for p in path.rglob("*") if p.is_file()) if path.exists() else 0


@lru_cache(maxsize=1)
def _documents():
    """path -> metadata, from the two source indexes (public/CA corpus + synthetic private returns)."""
    docs = {d["path"]: d for d in json.loads((DATA_RAW / "corpus_index.json").read_text(encoding="utf-8"))}
    private = DATA_RAW / "private_itrs" / "metadata_index.json"
    if private.exists():
        docs.update({d["path"]: d for d in json.loads(private.read_text(encoding="utf-8"))})
    return docs


@lru_cache(maxsize=1)
def _chunks_by_path():
    engine = get_engine()
    out = {}
    for cid in engine.ids:
        out.setdefault(engine.meta(cid).get("path", ""), []).append(cid)
    return out


def _safe(path: str) -> Path:
    root = DATA_RAW.resolve()
    target = (root / path).resolve()
    if not target.is_relative_to(root) or not target.is_file():
        raise HTTPException(404, "no such file")
    return target


def _corpus_cache():
    return caching.EmbeddingCache() if caching.EMBED_CACHE_FILE.exists() else None


def _records():
    return caching.IndexRecords() if caching.RECORDS_FILE.exists() else None


# ------------------------------------------------------------------ overview
@router.get("/overview")
def overview():
    engine = get_engine()
    files = caching.source_files(DATA_RAW)
    by_folder = {}
    for p in files:
        folder = p.split("/")[0]
        entry = by_folder.setdefault(folder, {"folder": folder, "files": 0, "bytes": 0})
        entry["files"] += 1
        entry["bytes"] += (DATA_RAW / p).stat().st_size
    manifest = caching.MANIFEST_FILE
    corpus_cache, records = _corpus_cache(), _records()
    return {
        "raw": {"files": len(files), "bytes": sum(f["bytes"] for f in by_folder.values()), "folders": list(by_folder.values()),
                "documents": len(_documents()),
                # one vocabulary across the app: official documents (public + CA) and synthetic returns, never "files"
                "official": sum(1 for d in _documents().values() if d.get("access_level") != "user_private"),
                "synthetic": sum(1 for d in _documents().values() if d.get("access_level") == "user_private")},
        "chunks": {"count": len(engine.ids), "bytes": rag_config.CHUNKS_FILE.stat().st_size, "file": "data/chunks/chunks.jsonl",
                   "index_version": engine.index_version},
        "vectors": {"count": engine.kb.collection.count(), "dims": int(engine.vectors.shape[1]), "model": engine.embed_model,
                    "store": f"Chroma · data/chroma_tax · collection {rag_config.COLLECTION} · HNSW, cosine",
                    "bytes": _dir_bytes(rag_config.CHROMA_DIR)},
        "manifest": {"exists": manifest.exists(), "files": len(caching.load_manifest()),
                     "saved": json.loads(manifest.read_text(encoding="utf-8"))["created"] if manifest.exists() else None},
        "embedding_cache": {"exists": corpus_cache is not None, "vectors": corpus_cache.count() if corpus_cache else 0,
                            "file": "data/cache/embeddings.sqlite",
                            "bytes": caching.EMBED_CACHE_FILE.stat().st_size if corpus_cache else 0},
        "records": {"exists": records is not None, "count": records.count(rag_config.COLLECTION) if records else 0,
                    "file": "data/cache/index_records.sqlite"},
        "app_cache": {"file": str(CACHE_DB), "query_vectors": engine.query_cache.count(), "namespaces": engine.kv.stats()},
        "golden": {"questions": len(runner.all_golden()), "labels": runner.labels_status(engine)},
    }


# ------------------------------------------------------------------ files
@router.get("/files")
def files(q: str = "", folder: str = ""):
    manifest = caching.load_manifest()
    docs, by_path = _documents(), _chunks_by_path()
    rows = []
    for path in caching.source_files(DATA_RAW):
        if folder and not path.startswith(folder + "/"):
            continue
        meta = docs.get(path, {})
        if q and q.lower() not in (path + " " + meta.get("title", "")).lower():
            continue
        rows.append({"path": path, "folder": path.split("/")[0], "title": meta.get("title", ""),
                     "source_type": meta.get("source_type", "paired JSON" if path.endswith(".json") else ""),
                     "access": meta.get("access_level", ""), "act": meta.get("act", ""), "year": meta.get("latest_ay", ""),
                     "bytes": (DATA_RAW / path).stat().st_size, "sha256": manifest.get(path, {}).get("sha256", ""),
                     "chunks": len(by_path.get(path, []))})
    return rows


@router.get("/file")
def file_detail(path: str):
    target = _safe(path)
    engine = get_engine()
    saved = caching.load_manifest().get(path, {}).get("sha256")
    now = caching.sha256_file(target)
    ids = _chunks_by_path().get(path, [])
    text = target.read_text(encoding="utf-8", errors="replace")[:60000] if target.suffix in TEXT_SUFFIXES else None
    return {"path": path, "meta": _documents().get(path, {}), "bytes": target.stat().st_size, "suffix": target.suffix,
            "sha256": now, "manifest_sha256": saved, "status": "not in manifest" if not saved else "unchanged" if saved == now else "changed",
            "text": text, "chunks": [{**engine.describe(cid, 140), "tokens": engine.tokens(engine.chunk(cid)["text"])} for cid in ids]}


@router.get("/raw/{path:path}")
def raw(path: str):
    target = _safe(path)
    return FileResponse(target, media_type=MEDIA.get(target.suffix, "application/octet-stream"),
                        headers={"Content-Disposition": f'inline; filename="{target.name}"'})


# ------------------------------------------------------------------ chunks
@router.get("/chunks")
def chunks(q: str = "", path: str = "", offset: int = 0, limit: int = Query(50, le=200)):
    engine = get_engine()
    ids = _chunks_by_path().get(path, []) if path else engine.ids
    if q:
        needle = q.lower()
        ids = [cid for cid in ids if needle in cid.lower() or needle in engine.chunk(cid)["text"].lower()]
    rows = [{**engine.describe(cid, 160), "tokens": engine.tokens(engine.chunk(cid)["text"]),
             "text_sha256": caching.sha256_text(engine.chunk(cid)["text"])} for cid in ids[offset:offset + limit]]
    return {"total": len(ids), "offset": offset, "rows": rows}


@router.get("/chunk/{cid:path}")
def chunk(cid: str):
    engine = get_engine()
    if cid not in engine.kb.chunks:
        raise HTTPException(404, "no such chunk")
    c = engine.chunk(cid)
    siblings = _chunks_by_path().get(c["metadata"].get("path", ""), [])
    i = siblings.index(cid) if cid in siblings else -1
    return {"id": cid, "text": c["text"], "metadata": c["metadata"], "tokens": engine.tokens(c["text"]),
            "chars": len(c["text"]), "text_sha256": caching.sha256_text(c["text"]), "position": i + 1, "of": len(siblings),
            "prev": siblings[i - 1] if i > 0 else None, "next": siblings[i + 1] if 0 <= i < len(siblings) - 1 else None}


# ------------------------------------------------------------------ embeddings
@router.get("/embedding/{cid:path}")
def embedding(cid: str, q: str = ""):
    engine = get_engine()
    if cid not in engine.kb.chunks:
        raise HTTPException(404, "no such chunk")
    vec = engine.vectors[engine.position[cid]]
    sims = engine.vectors @ vec
    order = [int(i) for i in np.argsort(-sims)[:9] if engine.ids[int(i)] != cid][:8]
    text_hash = caching.sha256_text(engine.chunk(cid)["text"])
    cache = _corpus_cache()
    in_cache = bool(cache and cache.get_many([text_hash]))
    out = {"id": cid, "model": engine.embed_model, "dims": len(vec), "vector": [round(float(x), 4) for x in vec],
           "stats": {"norm": round(float(np.linalg.norm(vec)), 4), "min": round(float(vec.min()), 4),
                     "max": round(float(vec.max()), 4), "mean": round(float(vec.mean()), 5)},
           "storage": [
               {"where": "Chroma (data/chroma_tax)", "key": f"id = {cid}", "format": f"float32 × {len(vec)} = {len(vec) * 4:,} bytes, HNSW graph, cosine"},
               {"where": "Embedding cache (data/cache/embeddings.sqlite)", "key": f"({engine.embed_model}, passage, sha256 {text_hash[:16]}…)",
                "format": "float32 BLOB" + ("" if in_cache else " · NOT cached: run notebook 10 or scripts/reindex.py")},
               {"where": "Notebook 03 cache (data/embeddings)", "key": f"{engine.embed_model.replace('/', '__')}__<texts hash>.npy, row {engine.position[cid]}",
                "format": f"one {len(engine.ids):,} × {len(vec)} matrix for the whole corpus"}],
           "text_sha256": text_hash, "in_cache": in_cache,
           "neighbours": [{**engine.describe(engine.ids[i], 90), "cosine": round(float(sims[i]), 4)} for i in order]}
    if q.strip():
        qv = engine.embed_query(q.strip())
        out["query"] = {"text": q.strip(), "vector": [round(float(x), 4) for x in qv], "cosine": round(float(qv @ vec), 4),
                        "rank": int((engine.vectors @ qv > float(qv @ vec)).sum()) + 1}
    return out


# ------------------------------------------------------------------ hashes
@router.get("/hashes")
def hashes():
    engine = get_engine()
    start = time.perf_counter()
    saved = caching.load_manifest()
    now = caching.build_manifest(DATA_RAW)
    diff = caching.diff_manifest(saved, now)
    ms = (time.perf_counter() - start) * 1000
    chunk_hashes = {cid: caching.sha256_text(engine.chunk(cid)["text"]) for cid in engine.ids}
    records = _records()
    held = records.load(rag_config.COLLECTION) if records else {}
    plan = caching.plan_sync(held, [engine.chunk(cid) for cid in engine.ids]) if records else None
    status = {p: k for k, paths in diff.items() for p in paths}
    return {
        "hash_ms": round(ms), "manifest_saved": json.loads(caching.MANIFEST_FILE.read_text(encoding="utf-8"))["created"]
        if caching.MANIFEST_FILE.exists() else None,
        "diff": {k: len(v) for k, v in diff.items()}, "changes": {k: v[:50] for k, v in diff.items() if k != "unchanged"},
        "files": [{"path": p, "sha256": e["sha256"], "bytes": e["bytes"], "status": status.get(p, "")} for p, e in now.items()],
        "file_duplicates": caching.find_duplicates({p: e["sha256"] for p, e in now.items()}),
        "chunk_duplicates": caching.find_duplicates(chunk_hashes),
        "records": {"exists": records is not None, "count": len(held),
                    "plan": {k: len(v) for k, v in plan.items()} if plan else None,
                    "sample": [{"id": i, "text_sha256": h} for i, h in list(held.items())[:8]]},
        "index_version": engine.index_version, "labels": runner.labels_status(engine),
    }


# ------------------------------------------------------------------ caches
def _entry(ns, e):
    meta = e["meta"]
    label = meta.get("question") or meta.get("prompt") or ""
    return {"key": e["key"][:16], "full_key": e["key"], "label": label, "hits": e["hits"], "bytes": e["bytes"],
            "created": e["created"], "last_hit": e["last_hit"],
            "detail": {k: v for k, v in meta.items() if k not in ("question", "prompt")}}


@router.get("/cache")
def cache_view():
    engine = get_engine()
    stats = engine.kv.stats()
    corpus = _corpus_cache()
    return {"file": str(CACHE_DB),
            "query_vectors": {"entries": engine.query_cache.count(), "key": f"({engine.embed_model}, query, sha256(text))"},
            "corpus_vectors": {"entries": corpus.count() if corpus else 0, "file": "data/cache/embeddings.sqlite",
                               "key": f"({engine.embed_model}, passage, sha256(text))"},
            "namespaces": [{"ns": ns, "label": label, **stats.get(ns, {"entries": 0, "hits": 0, "bytes": 0}),
                            "entries_list": [_entry(ns, e) for e in engine.kv.entries(ns, 60)]}
                           for ns, label in NAMESPACES.items()],
            "index_version": engine.index_version}


@router.delete("/cache")
def clear_cache(ns: str):
    engine = get_engine()
    if ns == "query_vectors":
        with engine.query_cache.lock:
            cur = engine.query_cache.conn.execute("DELETE FROM embeddings WHERE kind = 'query'")
            engine.query_cache.conn.commit()
        return {"cleared": cur.rowcount}
    if ns not in NAMESPACES:
        raise HTTPException(400, f"unknown cache {ns}")
    return {"cleared": engine.kv.clear(ns)}


# ------------------------------------------------------------------ golden set
@router.get("/golden")
def golden():
    engine = get_engine()
    labels = caching.load_labels() or {"labels": {}}
    rows = []
    for q in runner.all_golden():
        ids = sorted(runner.relevant_ids(engine, q)) if q.get("evidence") else []
        rows.append({**q, "relevant": [engine.describe(cid, 120) for cid in ids],
                     "label_note": labels["labels"].get(q["id"], {}).get("note", ""),
                     "label_entry": labels["labels"].get(q["id"])})          # the record as stored in golden_labels.json
    header = {k: v for k, v in labels.items() if k != "labels"}             # rule, index_version, created
    return {"status": runner.labels_status(engine), "questions": rows, "labels_file": header}


# ------------------------------------------------------------------ indexes
def _user(persona: str):
    if persona not in PERSONAS:
        raise HTTPException(400, f"unknown persona {persona}")
    return PERSONAS[persona]["user"]


@router.get("/index/info")
def index_info(example: str = "", persona: str = "root"):
    """How each index stores the data, with a real example; plus the 2-D map of all chunks. Built on first use."""
    return get_lab(get_engine()).info(example or None, _user(persona))


@router.get("/index/search")
def index_search(q: str, k: int = Query(5, ge=1, le=20), nprobe: int = Query(4, ge=1, le=64),
                 ef: int = Query(50, ge=1, le=400), persona: str = "root"):
    """One query through Flat, IVF, HNSW (mirror + Chroma), PQ, TF-IDF and BM25. No access filter is applied to the
    search itself (it shows the raw index); chunks the persona may not see are reported without their content."""
    if not q.strip():
        raise HTTPException(400, "empty query")
    return get_lab(get_engine()).search(q.strip()[:500], k, nprobe, ef, _user(persona))


@router.get("/index/term")
def index_term(t: str, persona: str = "root"):
    return get_lab(get_engine()).term(t, _user(persona))


# ------------------------------------------------------------------ cache keys, explained
@router.get("/cache/explain")
def cache_explain(q: str, persona: str = "asha"):
    """For the "Cached (NB10)" preset: the parts of every cache key for this question and persona, the key, and whether
    an entry exists. Read-only: hit counters are not touched."""
    q = q.strip()[:500]
    if not q:
        raise HTTPException(400, "empty question")
    engine, user = get_engine(), _user(persona)
    cfg = PipelineConfig(**PRESETS["cached"]["config"]).model_dump()
    queries = [{"text": q, "kind": "original"}]

    def stored(ns, key):
        row = engine.kv.query("SELECT hits, created, meta FROM kv WHERE ns=? AND key=?", (ns, key))
        return {"present": bool(row), "hits": row[0][0] if row else 0, "created": row[0][1] if row else None,
                "meta": json.loads(row[0][2]) if row and row[0][2] else None}

    qhash = caching.sha256_text(q)
    in_query_cache = bool(engine.query_cache.get_many([qhash]))
    vec = engine.embed_query(q)
    sem_scope = cache_steps.semantic_scope(engine, user, cfg)
    stored_sem = [(k, v) for k, v, m in engine.kv.items("semantic") if m.get("scope") == sem_scope]
    nearest = None
    if stored_sem:
        scores = np.array([v["vector"] for _, v in stored_sem], dtype=np.float32) @ np.asarray(vec, dtype=np.float32)
        top = int(np.argmax(scores))
        guard_a, guard_b = caching.guard_terms(stored_sem[top][1]["question"]), caching.guard_terms(q)
        nearest = {"question": stored_sem[top][1]["question"], "cosine": round(float(scores[top]), 4),
                   "guard_ok": guard_a == guard_b, "mismatch": sorted(guard_a ^ guard_b),
                   "hit": bool(scores[top] >= cfg["semantic_threshold"] and guard_a == guard_b)}
    rkey = cache_steps.retrieval_key(engine, queries, user, cfg, None)
    per_persona = [{"persona": p, "scope": caching.access_scope(PERSONAS[p]["user"]),
                    "key": cache_steps.retrieval_key(engine, queries, PERSONAS[p]["user"], cfg, None),
                    **stored("retrieval", cache_steps.retrieval_key(engine, queries, PERSONAS[p]["user"], cfg, None))}
                   for p in PERSONAS]
    return {
        "question": q, "persona": persona, "preset": "cached", "index_version": engine.index_version,
        "layers": [
            {"layer": "semantic", "title": "1 · Semantic answer cache", "when": "before anything else",
             "parts": [["access scope", caching.access_scope(user)], ["pipeline + LLM model + index version", sem_scope[:16]],
                       ["the question's vector", f"{len(vec)} numbers"], ["rule", f"cosine ≥ {cfg['semantic_threshold']} and the guard terms match"]],
             "key": f"scope {sem_scope[:16]}", "entries_in_scope": len(stored_sem), "nearest": nearest,
             "present": bool(nearest and nearest["hit"])},
            {"layer": "query_vectors", "title": "2 · Query vector cache", "when": "before dense search",
             "parts": [["model", engine.embed_model], ["kind", "query"], ["sha256(question)", qhash]],
             "key": qhash, "present": in_query_cache},
            {"layer": "retrieval", "title": "3 · Retrieval cache", "when": "before BM25 and vector search",
             "parts": [["queries", [["original", q]]], ["self-query filter", None],
                       ["retrieval settings", {k: cfg[k] for k in cache_steps.RETRIEVAL_FIELDS}],
                       ["access scope", caching.access_scope(user)], ["index version", engine.index_version]],
             "key": rkey, **stored("retrieval", rkey), "per_persona": per_persona},
            {"layer": "llm", "title": "4 · Exact LLM cache", "when": "before Gemini writes the answer",
             "parts": [["model", engine.llm_model], ["kind", "generate"], ["question", q],
                       ["context", "the numbered chunks retrieval returned (so a re-indexed chunk changes the key)"]],
             "key": None, "present": None},
        ],
    }
