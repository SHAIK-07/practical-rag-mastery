"""Retrieval (notebooks 03 and 09): sparse, dense, personal lane, fusion, filters, MMR — with scores for the trace."""
from collections import Counter

import numpy as np
from tax_rag.knowledge_base import tokenize
from tax_rag.rbac import can_see, chroma_filter

from ...settings import STALE_YEARS
from . import cache

TABLE_ROWS = 10


# ------------------------------------------------------------------ filters
def is_fresh(meta):
    return (meta.get("latest_ay") or "") not in STALE_YEARS


def matches_where(meta, where):
    if not where:
        return True
    if "$and" in where:
        return all(matches_where(meta, w) for w in where["$and"])
    return all(meta.get(key) == value for key, value in where.items())


def why_blocked(meta, user, cfg, where):
    if cfg["access_control"] and not can_see(user, meta):
        return f"access: {meta.get('access_level')}"
    if cfg["fresh_filter"] and not is_fresh(meta):
        return "stale page"
    if where and not matches_where(meta, where):
        return "self-query filter"
    return None


def combine_where(*clauses):
    parts = []
    for clause in clauses:
        if not clause:
            continue
        parts += clause["$and"] if "$and" in clause else [clause]
    return None if not parts else parts[0] if len(parts) == 1 else {"$and": parts}


def chroma_where(user, cfg, where):
    return combine_where(chroma_filter(user) if cfg["access_control"] else None,
                         {"latest_ay": {"$nin": STALE_YEARS}} if cfg["fresh_filter"] else None, where)


def _rows(engine, scored, label="score"):
    return [{**engine.describe(cid), label: round(float(s), 4)} for cid, s in scored[:TABLE_ROWS]]


# ------------------------------------------------------------------ retrievers
def sparse_search(engine, tracer, query, user, cfg, where, label):
    with tracer.timed() as t:
        tokens = tokenize(query)
        scores = engine.kb.bm25.get_scores(tokens)
        order = np.argsort(-scores)
        results, removed = [], Counter()
        for i in order:
            if scores[i] <= 0 or len(results) >= cfg["pool"]:
                break
            cid = engine.ids[i]
            reason = why_blocked(engine.meta(cid), user, cfg, where)
            if reason:
                removed[reason] += 1
            else:
                results.append((cid, float(scores[i])))
    tracer.add("sparse", f"Sparse · BM25 ({label})", "Retrieve",
               f"{int((scores > 0).sum())} chunks share a token; kept top {len(results)}"
               + (f"; filters removed {sum(removed.values())}" if removed else ""),
               {"query": query, "tokens": tokens, "matched": int((scores > 0).sum()),
                "removed": dict(removed), "top": _rows(engine, results, "bm25")}, t["ms"])
    return [cid for cid, _ in results]


def dense_search(engine, tracer, query, user, cfg, where, label):
    with tracer.timed() as t:
        vec, cached = engine.embed_query_cached(query, cfg["embed_cache"])
    tracer.add("embedding", f"Embed query ({label})", "Retrieve",
               f"{engine.embed_model} → {len(vec)} numbers" + {"hit": " · embedding cache HIT, model not run",
                                                              "miss": " · embedding cache miss, stored"}.get(cached, ""),
               {"query": query[:300], "model": engine.embed_model, "dims": len(vec), "embedding_cache": cached,
                "first_values": [round(float(v), 4) for v in vec[:8]], "norm": round(float(np.linalg.norm(vec)), 3)},
               t["ms"])
    with tracer.timed() as t:
        filt = chroma_where(user, cfg, where)
        got = engine.kb.collection.query(query_embeddings=[vec.tolist()], n_results=cfg["pool"], where=filt,
                                         include=["distances"])
        results = [(cid, 1 - d) for cid, d in zip(got["ids"][0], got["distances"][0])]
        removed = Counter()
        if filt:                                   # what would have come back without the filters?
            raw = engine.kb.collection.query(query_embeddings=[vec.tolist()], n_results=cfg["pool"], include=[])
            for cid in raw["ids"][0]:
                reason = why_blocked(engine.meta(cid), user, cfg, where)
                if reason:
                    removed[reason] += 1
    tracer.add("dense", f"Dense · HNSW cosine ({label})", "Retrieve",
               f"top {len(results)} by cosine" + (f"; without filters {sum(removed.values())} of the top "
                                                  f"{cfg['pool']} would have been blocked" if removed else ""),
               {"query": query[:300], "where": filt, "removed_from_unfiltered_top": dict(removed),
                "top": _rows(engine, results, "cosine")}, t["ms"])
    return [cid for cid, _ in results], vec


def personal_search(engine, tracer, query_vec, user, cfg):
    if user.role != "taxpayer" or not user.pan:
        tracer.add("personal", "Personal lane", "Retrieve", f"skipped: {user.role} has no own documents",
                   status="skipped")
        return []
    with tracer.timed() as t:
        where = {"$and": [{"access_level": "user_private"}, {"owner_id": user.pan}]}
        got = engine.kb.collection.query(query_embeddings=[query_vec.tolist()], n_results=5, where=where,
                                         include=["distances"])
        results = [(cid, 1 - d) for cid, d in zip(got["ids"][0], got["distances"][0])]
    tracer.add("personal", "Personal lane", "Retrieve", f"{len(results)} chunks from {user.pan}'s own documents",
               {"where": where, "top": _rows(engine, results, "cosine")}, t["ms"])
    return [cid for cid, _ in results]


def weighted_search(engine, tracer, query, query_vec, user, cfg, where, label):
    """Notebook 03 weighted fusion: min-max scale both score lists over the whole corpus, then mix."""
    with tracer.timed() as t:
        bm25 = engine.kb.bm25.get_scores(tokenize(query))
        dense = engine.vectors @ query_vec
        scale = lambda s: (s - s.min()) / (s.max() - s.min() + 1e-9)
        a = cfg["alpha"]
        dense_s, bm25_s = scale(dense), scale(bm25)
        mixed = a * dense_s + (1 - a) * bm25_s
        results, removed = [], Counter()
        for i in np.argsort(-mixed):
            if len(results) >= cfg["pool"]:
                break
            cid = engine.ids[i]
            reason = why_blocked(engine.meta(cid), user, cfg, where)
            if reason:
                removed[reason] += 1
                continue
            results.append((cid, float(mixed[i]), float(dense_s[i]), float(bm25_s[i])))
    tracer.add("weighted", f"Weighted fusion ({label})", "Retrieve",
               f"alpha={a}: {a:.0%} dense + {1 - a:.0%} BM25 (both scaled 0-1)",
               {"alpha": a, "removed": dict(removed),
                "top": [{**engine.describe(c), "mixed": round(m, 4), "dense_scaled": round(d, 3), "bm25_scaled": round(b, 3)}
                        for c, m, d, b in results[:TABLE_ROWS]]}, t["ms"])
    return [r[0] for r in results]


# ------------------------------------------------------------------ fusion + MMR
def rrf(rankings, k=60):
    scores = {}
    for ranking in rankings.values():
        for rank, cid in enumerate(ranking, 1):
            scores[cid] = scores.get(cid, 0) + 1 / (k + rank)
    order = sorted(scores, key=scores.get, reverse=True)
    return order, scores


def fuse(engine, tracer, rankings, cfg):
    with tracer.timed() as t:
        order, scores = rrf(rankings)
        order = order[:cfg["pool"]]
    if len(rankings) == 1:
        tracer.add("fusion", "Fusion", "Retrieve", "one ranking: nothing to fuse", {"lists": list(rankings)},
                   t["ms"], status="skipped")
        return order, scores
    table = []
    for cid in order[:15]:
        ranks = {name: (ranking.index(cid) + 1 if cid in ranking else None) for name, ranking in rankings.items()}
        table.append({**engine.describe(cid, 70), "rrf": round(scores[cid], 5), "ranks": ranks})
    tracer.add("fusion", "Reciprocal Rank Fusion", "Retrieve",
               f"{len(rankings)} rankings → {len(scores)} unique chunks; score = Σ 1/(60 + rank)",
               {"lists": list(rankings), "table": table}, t["ms"])
    return order, scores


def mmr(engine, tracer, query_vec, candidates, cfg):
    with tracer.timed() as t:
        lam, k = cfg["mmr_lambda"], min(len(candidates), max(cfg["top_k"] * 2, cfg["top_k"]))
        cand = engine.vectors_for(candidates)
        relevance = cand @ query_vec
        picked = []
        while len(picked) < k:
            redundancy = (cand @ cand[picked].T).max(axis=1) if picked else np.zeros(len(candidates))
            score = lam * relevance - (1 - lam) * redundancy
            score[picked] = -np.inf
            picked.append(int(np.argmax(score)))
        chosen = [candidates[p] for p in picked]
        dropped = [c for c in candidates[:k] if c not in chosen]
    tracer.add("mmr", "MMR diversity", "Retrieve",
               f"lambda={lam}: kept {len(chosen)} diverse chunks, pushed out {len(dropped)} near-copies from the top {k}",
               {"lambda": lam, "picked": [engine.describe(c, 70) for c in chosen],
                "pushed_out": [engine.describe(c, 70) for c in dropped]}, t["ms"])
    return chosen + [c for c in candidates if c not in chosen]


def retrieve(engine, tracer, queries, user, cfg, where):
    """Runs every enabled retriever for every query, then fuses. Returns (candidate ids, fused scores, main query vector)."""
    if not (cfg["sparse"] or cfg["dense"] or cfg["personal_lane"]):
        tracer.add("retrieve", "Retrieval", "Retrieve", "no retriever enabled: turn on sparse or dense", status="error")
        return [], {}, None
    key = None
    if cfg["retrieval_cache"]:
        key, hit = cache.retrieval_lookup(engine, tracer, queries, user, cfg, where)
        if hit:
            return hit[0], hit[1], None
    rankings, main_vec = {}, None
    for n, q in enumerate(queries):
        label = q["kind"] if q["kind"] != "original" else "question"
        label = f"{label} {n}" if q["kind"] in ("multi", "sub") else label
        if cfg["fusion"] == "weighted" and cfg["sparse"] and cfg["dense"] and q["kind"] != "hyde":
            vec, _ = engine.embed_query_cached(q["text"], cfg["embed_cache"])
            main_vec = vec if main_vec is None else main_vec
            rankings[f"weighted · {label}"] = weighted_search(engine, tracer, q["text"], vec, user, cfg, where, label)
            continue
        if cfg["sparse"] and q["kind"] != "hyde":
            rankings[f"BM25 · {label}"] = sparse_search(engine, tracer, q["text"], user, cfg, where, label)
        if cfg["dense"]:
            ids, vec = dense_search(engine, tracer, q["text"], user, cfg, where, label)
            rankings[f"dense · {label}"] = ids
            main_vec = vec if main_vec is None and q["kind"] != "hyde" else main_vec
    if main_vec is None:
        main_vec, _ = engine.embed_query_cached(queries[0]["text"], cfg["embed_cache"])
    if cfg["personal_lane"]:
        own = personal_search(engine, tracer, main_vec, user, cfg)
        if own:
            rankings["personal lane"] = own
    candidates, scores = fuse(engine, tracer, rankings, cfg)
    if cfg["mmr"] and candidates:
        candidates = mmr(engine, tracer, main_vec, candidates, cfg)
    if key:
        cache.retrieval_store(engine, key, user, queries, candidates, scores)
    return candidates, scores, main_vec
