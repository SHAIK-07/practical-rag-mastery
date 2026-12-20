"""Hashing and caching: never redo work whose inputs did not change.

- Ingestion: a sha256 manifest of every source file -> unchanged / changed / new / deleted, plus exact duplicates.
- Embeddings: vectors cached by (model, kind, sha256(text)), so a re-index only embeds new or edited chunks.
- Index sync: a record of chunk id -> text hash per collection, so Chroma gets only the adds, updates and deletes.
- Results: a key-value cache (retrieval, LLM calls) and a semantic cache for whole answers.
- Golden labels: the relevant chunk ids of every golden question, tied to the chunk set they were made from.
"""
import hashlib
import json
import re
import sqlite3
import threading
import time
from pathlib import Path

import numpy as np

from . import config

CACHE_DIR = config.ROOT_DIR / "data" / "cache"
MANIFEST_FILE = CACHE_DIR / "manifest.json"
EMBED_CACHE_FILE = CACHE_DIR / "embeddings.sqlite"
RECORDS_FILE = CACHE_DIR / "index_records.sqlite"
LABELS_FILE = config.ROOT_DIR / "data" / "eval" / "golden_labels.json"
INDEX_FILES = {"corpus_index.json", "metadata_index.json"}     # indexes describe the sources, they are not sources


# ------------------------------------------------------------------ hashing
def sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def sha256_file(path, block: int = 1 << 20) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as f:
        for part in iter(lambda: f.read(block), b""):
            digest.update(part)
    return digest.hexdigest()


def stable_key(*parts) -> str:
    """One hash for any JSON-able parts: same inputs, same key, on every machine."""
    return sha256_text(json.dumps(parts, sort_keys=True, default=str, ensure_ascii=False))


def index_version(chunks) -> str:
    """Fingerprint of a chunk set (ids + texts). Changes when any chunk is added, removed or edited."""
    return stable_key([[c["id"], sha256_text(c["text"])] for c in chunks])[:16]


# ------------------------------------------------------------------ ingestion manifest
def source_files(raw_dir: Path) -> list[str]:
    return sorted(p.relative_to(raw_dir).as_posix() for p in raw_dir.rglob("*") if p.is_file() and p.name not in INDEX_FILES)


def build_manifest(raw_dir: Path, paths=None) -> dict:
    paths = source_files(raw_dir) if paths is None else paths
    return {p: {"sha256": sha256_file(raw_dir / p), "bytes": (raw_dir / p).stat().st_size} for p in paths}


def diff_manifest(old: dict, new: dict) -> dict:
    out = {"unchanged": [], "changed": [], "new": [], "deleted": [p for p in old if p not in new]}
    for path, entry in new.items():
        if path not in old:
            out["new"].append(path)
        elif old[path]["sha256"] == entry["sha256"]:
            out["unchanged"].append(path)
        else:
            out["changed"].append(path)
    return out


def find_duplicates(hashes: dict) -> list[list[str]]:
    """{name: sha256} -> groups of names whose content is byte-for-byte identical."""
    groups = {}
    for name, digest in hashes.items():
        groups.setdefault(digest, []).append(name)
    return sorted((sorted(g) for g in groups.values() if len(g) > 1), key=len, reverse=True)


def save_manifest(files: dict, path: Path = MANIFEST_FILE):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"created": time.strftime("%Y-%m-%d %H:%M:%S"), "files": files}, indent=1), encoding="utf-8")


def load_manifest(path: Path = MANIFEST_FILE) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))["files"] if path.exists() else {}


# ------------------------------------------------------------------ sqlite helper
class _Sqlite:
    def __init__(self, path: Path, schema: str):
        Path(path).parent.mkdir(parents=True, exist_ok=True)
        self.path = Path(path)
        self.conn = sqlite3.connect(path, check_same_thread=False)
        self.lock = threading.Lock()
        with self.lock:
            self.conn.executescript(schema)
            self.conn.commit()

    def query(self, sql, args=()):
        with self.lock:
            return self.conn.execute(sql, args).fetchall()

    def write(self, sql, rows):
        with self.lock:
            self.conn.executemany(sql, rows)
            self.conn.commit()


# ------------------------------------------------------------------ embedding cache
class EmbeddingCache(_Sqlite):
    """Vectors keyed by (model, kind, sha256(text)). kind matters: bge embeds queries and passages differently."""

    def __init__(self, path: Path = EMBED_CACHE_FILE, model: str = config.EMBED_MODEL, kind: str = "passage"):
        super().__init__(path, """CREATE TABLE IF NOT EXISTS embeddings (
            model TEXT, kind TEXT, text_hash TEXT, dims INTEGER, vector BLOB, created REAL, hits INTEGER DEFAULT 0,
            PRIMARY KEY (model, kind, text_hash));""")
        self.model, self.kind = model, kind

    def get_many(self, hashes) -> dict:
        found, hashes = {}, list(dict.fromkeys(hashes))
        for start in range(0, len(hashes), 500):
            part = hashes[start:start + 500]
            rows = self.query(f"SELECT text_hash, vector FROM embeddings WHERE model=? AND kind=? AND text_hash IN "
                              f"({','.join('?' * len(part))})", (self.model, self.kind, *part))
            found.update((h, np.frombuffer(v, dtype=np.float32)) for h, v in rows)
        if found:
            self.write("UPDATE embeddings SET hits = hits + 1 WHERE model=? AND kind=? AND text_hash=?",
                       [(self.model, self.kind, h) for h in found])
        return found

    def put_many(self, vectors: dict, replace: bool = True):
        verb = "INSERT OR REPLACE" if replace else "INSERT OR IGNORE"
        now = time.time()
        self.write(f"{verb} INTO embeddings (model, kind, text_hash, dims, vector, created) VALUES (?,?,?,?,?,?)",
                   [(self.model, self.kind, h, len(v), np.asarray(v, dtype=np.float32).tobytes(), now)
                    for h, v in vectors.items()])

    def embed(self, texts, embed_fn):
        """Vectors for texts, embedding only the ones not seen before. Returns (matrix, {"hits", "misses"})."""
        hashes = [sha256_text(t) for t in texts]
        found = self.get_many(hashes)
        missing = {h: t for h, t in zip(hashes, texts) if h not in found}
        if missing:
            new = embed_fn(list(missing.values()))
            fresh = dict(zip(missing, (np.asarray(v, dtype=np.float32) for v in new)))
            self.put_many(fresh)
            found.update(fresh)
        matrix = np.array([found[h] for h in hashes], dtype=np.float32) if hashes else np.zeros((0, 0), np.float32)
        return matrix, {"hits": len(set(hashes)) - len(missing), "misses": len(missing)}

    def seed(self, texts, vectors) -> int:
        """Fill the cache from vectors that already exist (e.g. in Chroma), without embedding anything."""
        before = self.count()
        self.put_many({sha256_text(t): v for t, v in zip(texts, vectors)}, replace=False)
        return self.count() - before

    def count(self) -> int:
        return self.query("SELECT COUNT(*) FROM embeddings WHERE model=? AND kind=?", (self.model, self.kind))[0][0]


# ------------------------------------------------------------------ index records (incremental sync)
class IndexRecords(_Sqlite):
    """What is in each vector collection: chunk id -> text hash and source file (a LangChain-style record manager)."""

    def __init__(self, path: Path = RECORDS_FILE):
        super().__init__(path, """CREATE TABLE IF NOT EXISTS records (
            collection TEXT, id TEXT, text_hash TEXT, source TEXT, updated REAL, PRIMARY KEY (collection, id));""")

    def load(self, collection: str) -> dict:
        return dict(self.query("SELECT id, text_hash FROM records WHERE collection=?", (collection,)))

    def upsert(self, collection: str, rows):
        now = time.time()
        self.write("INSERT OR REPLACE INTO records VALUES (?,?,?,?,?)", [(collection, i, h, s, now) for i, h, s in rows])

    def delete(self, collection: str, ids):
        self.write("DELETE FROM records WHERE collection=? AND id=?", [(collection, i) for i in ids])

    def count(self, collection: str) -> int:
        return self.query("SELECT COUNT(*) FROM records WHERE collection=?", (collection,))[0][0]


def plan_sync(records: dict, chunks) -> dict:
    """Compare what the collection holds (id -> text hash) with the chunks we want it to hold."""
    plan = {"add": [], "update": [], "unchanged": [], "delete": []}
    wanted = set()
    for c in chunks:
        wanted.add(c["id"])
        old = records.get(c["id"])
        plan["add" if old is None else "unchanged" if old == sha256_text(c["text"]) else "update"].append(c["id"])
    plan["delete"] = [i for i in records if i not in wanted]
    return plan


def sync_collection(collection, chunks, records: IndexRecords, cache: EmbeddingCache, embed_fn, clean_metadata,
                    dry_run: bool = False, batch: int = 2000) -> dict:
    """Bring a Chroma collection in line with `chunks`, touching only what changed."""
    plan = plan_sync(records.load(collection.name), chunks)
    report = {k: len(v) for k, v in plan.items()} | {"embedded": 0, "reused_vectors": 0, "dry_run": dry_run}
    if dry_run:
        return report | {"plan": {k: v[:20] for k, v in plan.items() if k != "unchanged"}}
    by_id = {c["id"]: c for c in chunks}
    todo = [by_id[i] for i in plan["add"] + plan["update"]]
    for start in range(0, len(todo), batch):
        part = todo[start:start + batch]
        vectors, stats = cache.embed([c["text"] for c in part], embed_fn)
        report["embedded"] += stats["misses"]
        report["reused_vectors"] += stats["hits"]
        collection.upsert(ids=[c["id"] for c in part], embeddings=vectors.tolist(), documents=[c["text"] for c in part],
                          metadatas=[clean_metadata(c["metadata"]) for c in part])
        records.upsert(collection.name, [(c["id"], sha256_text(c["text"]), c["metadata"].get("path", "")) for c in part])
    if plan["delete"]:
        collection.delete(ids=plan["delete"])
        records.delete(collection.name, plan["delete"])
    return report


def seed_from_collection(collection, records: IndexRecords, cache: EmbeddingCache) -> dict:
    """First run on an index built before records existed: read ids, texts and vectors back from Chroma."""
    got = collection.get(include=["documents", "embeddings", "metadatas"])
    records.upsert(collection.name, [(i, sha256_text(d), (m or {}).get("path", ""))
                                     for i, d, m in zip(got["ids"], got["documents"], got["metadatas"])])
    return {"records": records.count(collection.name), "vectors_added": cache.seed(got["documents"], got["embeddings"])}


# ------------------------------------------------------------------ key-value cache (retrieval, LLM)
class KVCache(_Sqlite):
    """A persistent key-value cache with namespaces, hit counts and an optional time-to-live."""

    def __init__(self, path: Path):
        super().__init__(path, """CREATE TABLE IF NOT EXISTS kv (
            ns TEXT, key TEXT, value TEXT, meta TEXT, created REAL, hits INTEGER DEFAULT 0, last_hit REAL,
            PRIMARY KEY (ns, key));""")

    def get(self, ns: str, key: str, ttl: float = 0):
        rows = self.query("SELECT value, created FROM kv WHERE ns=? AND key=?", (ns, key))
        if not rows or (ttl and time.time() - rows[0][1] > ttl):
            return None
        self.write("UPDATE kv SET hits = hits + 1, last_hit = ? WHERE ns=? AND key=?", [(time.time(), ns, key)])
        return json.loads(rows[0][0])

    def put(self, ns: str, key: str, value, meta=None):
        self.write("INSERT OR REPLACE INTO kv (ns, key, value, meta, created, hits) VALUES (?,?,?,?,?,0)",
                   [(ns, key, json.dumps(value, ensure_ascii=False), json.dumps(meta or {}, ensure_ascii=False), time.time())])

    def items(self, ns: str):
        return [(k, json.loads(v), json.loads(m)) for k, v, m in self.query("SELECT key, value, meta FROM kv WHERE ns=?", (ns,))]

    def entries(self, ns: str, limit: int = 100) -> list[dict]:
        rows = self.query("SELECT key, meta, created, hits, last_hit, LENGTH(value) FROM kv WHERE ns=? "
                          "ORDER BY COALESCE(last_hit, created) DESC LIMIT ?", (ns, limit))
        return [{"key": k, "meta": json.loads(m), "created": c, "hits": h, "last_hit": lh, "bytes": b}
                for k, m, c, h, lh, b in rows]

    def stats(self) -> dict:
        return {ns: {"entries": n, "hits": h or 0, "bytes": b or 0}
                for ns, n, h, b in self.query("SELECT ns, COUNT(*), SUM(hits), SUM(LENGTH(value)) FROM kv GROUP BY ns")}

    def clear(self, ns: str | None = None) -> int:
        with self.lock:
            cur = self.conn.execute("DELETE FROM kv WHERE ns=?", (ns,)) if ns else self.conn.execute("DELETE FROM kv")
            self.conn.commit()
            return cur.rowcount


def access_scope(user) -> dict:
    """What decides which chunks a user may see: the role, and for a taxpayer also the PAN."""
    return {"role": user.role, "pan": user.pan if user.role == "taxpayer" else None}


# ------------------------------------------------------------------ semantic cache
GUARD_WORDS = {"old", "new", "not", "senior", "huf", "nri", "resident"}


def guard_terms(text: str) -> set:
    """Terms that must match exactly for two questions to share an answer: codes and numbers (80c, 2026, itr)
    plus a few words that flip the meaning (old/new regime)."""
    tokens = re.findall(r"[a-z0-9]+(?:\([a-z0-9]+\))*", text.lower())
    return {t for t in tokens if any(ch.isdigit() for ch in t) or t in GUARD_WORDS}


class SemanticCache:
    """Answers stored with the question's embedding. A new question reuses one when cosine >= threshold
    AND the guard terms match. Entries are separated by scope (access + pipeline + index version)."""

    def __init__(self, kv: KVCache, ns: str = "semantic"):
        self.kv, self.ns = kv, ns

    def lookup(self, question: str, vector, scope: str, threshold: float = 0.95) -> dict:
        best = {"hit": False, "score": None, "question": None, "guard_ok": None, "value": None, "key": None}
        candidates = [(k, v) for k, v, m in self.kv.items(self.ns) if m.get("scope") == scope]
        if not candidates:
            return best
        matrix = np.array([v["vector"] for _, v in candidates], dtype=np.float32)
        scores = matrix @ np.asarray(vector, dtype=np.float32)
        top = int(np.argmax(scores))
        key, entry = candidates[top]
        guard_ok = guard_terms(entry["question"]) == guard_terms(question)
        best.update(score=round(float(scores[top]), 4), question=entry["question"], guard_ok=guard_ok, key=key,
                    missing=sorted(guard_terms(entry["question"]) ^ guard_terms(question)))
        if scores[top] >= threshold and guard_ok:
            self.kv.get(self.ns, key)                      # counts the hit
            best.update(hit=True, value=entry["value"])
        return best

    def put(self, question: str, vector, scope: str, value):
        key = stable_key(question, scope)
        self.kv.put(self.ns, key, {"question": question, "vector": [round(float(x), 6) for x in vector], "value": value},
                    {"scope": scope, "question": question[:200]})
        return key


# ------------------------------------------------------------------ golden labels
def normalize(text: str) -> str:
    return re.sub(r"\s+", " ", text.replace("\u00ad", "")).lower()


def label_golden(golden: list, chunks: list) -> dict:
    """Relevant chunk ids per golden question: every chunk whose text contains the question's evidence quote."""
    normalized = [(c["id"], normalize(c["text"])) for c in chunks]
    labels = {}
    for q in golden:
        evidence = normalize(q.get("evidence") or "")
        relevant = [cid for cid, text in normalized if evidence and evidence in text]
        labels[q["id"]] = {"relevant_chunk_ids": relevant, "evidence_path": q.get("evidence_path"),
                           "note": "" if evidence else "no evidence: the expected answer is a refusal"}
    return {"rule": "a chunk is relevant if its text contains the golden evidence quote (whitespace and case ignored)",
            "index_version": index_version(chunks), "created": time.strftime("%Y-%m-%d %H:%M:%S"), "labels": labels}


def load_labels(path: Path = LABELS_FILE) -> dict | None:
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else None
