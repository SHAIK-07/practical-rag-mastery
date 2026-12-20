import json
import re

import chromadb
import numpy as np
from fastembed import TextEmbedding
from flashrank import Ranker
from rank_bm25 import BM25Okapi

from . import config


def tokenize(text: str) -> list[str]:
    return re.findall(r"[a-z0-9]+(?:\([a-z0-9]+\))*", text.lower())


class KnowledgeBase:
    def __init__(self):
        lines = config.CHUNKS_FILE.read_text(encoding="utf-8").splitlines()
        self.chunks = {c["id"]: c for c in map(json.loads, lines)}
        self.ids = list(self.chunks)
        self.collection = chromadb.PersistentClient(path=str(config.CHROMA_DIR)).get_collection(config.COLLECTION)
        stored_model = (self.collection.metadata or {}).get("embed_model")
        if stored_model != config.EMBED_MODEL:
            raise ValueError(f"Index was built with {stored_model}, config says {config.EMBED_MODEL}: re-run notebook 03")
        self.embedder = TextEmbedding(config.EMBED_MODEL)
        self.bm25 = BM25Okapi([tokenize(self.chunks[i]["text"]) for i in self.ids])
        self.ranker = Ranker(model_name=config.RERANK_MODEL, cache_dir=str(config.MODELS_DIR))

    def embed_query(self, text: str) -> list[float]:
        return np.asarray(next(self.embedder.query_embed([text]))).tolist()
