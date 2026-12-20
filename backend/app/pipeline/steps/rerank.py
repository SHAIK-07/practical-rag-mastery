"""Post-retrieval ranking (notebook 05): cross-encoder rerank with optional stale-page demotion."""
from flashrank import RerankRequest

from .retrieve import is_fresh


def select(engine, tracer, query, candidates, fused_scores, cfg):
    """Returns [[id, score], ...] of length top_k, and traces before -> after."""
    k = cfg["top_k"]
    if not candidates:
        return []
    if not cfg["rerank"]:
        ranked = [[cid, round(fused_scores.get(cid, 0.0), 5)] for cid in candidates[:k]]
        lanes = [name for key, name in (("sparse", "BM25"), ("dense", "dense"), ("personal_lane", "personal")) if cfg.get(key)]
        rewrites = any(cfg.get(key) for key in ("multi_query", "hyde", "step_back", "decompose"))
        source = "fused list" if len(lanes) > 1 or rewrites else f"{lanes[0] if lanes else 'retrieved'} results"
        tracer.add("select", "Take top-k", "Post-process",
                   f"rerank is off: kept the first {len(ranked)} of the {source}, in the order retrieval gave them",
                   {"top": [{**engine.describe(c, 70), "fused": s} for c, s in ranked]})
        return ranked
    with tracer.timed() as t:
        passages = [{"id": cid, "text": engine.chunk(cid)["text"]} for cid in candidates]
        results = engine.kb.ranker.rerank(RerankRequest(query=query, passages=passages))
        before = {cid: n for n, cid in enumerate(candidates, 1)}
        penalty = cfg["freshness_penalty"]
        rows = []
        for r in results:
            stale = not is_fresh(engine.meta(r["id"]))
            final = float(r["score"]) - (penalty if stale and penalty else 0)
            rows.append({"id": r["id"], "cross": float(r["score"]), "final": final, "stale": stale})
        rows.sort(key=lambda row: -row["final"])
    table = [{**engine.describe(row["id"], 70), "was": before[row["id"]], "now": n,
              "cross_encoder": round(row["cross"], 4), "after_penalty": round(row["final"], 4), "stale": row["stale"]}
             for n, row in enumerate(rows, 1)]
    moved_up = sum(1 for row in table[:k] if row["now"] < row["was"])
    demoted = sum(1 for row in table if row["stale"]) if penalty else 0
    tracer.add("rerank", "Cross-encoder rerank", "Post-process",
               f"{engine.rerank_model}: re-scored {len(rows)}, kept {k}; {moved_up} of the kept moved up"
               + (f"; {demoted} stale pages demoted by {penalty}" if demoted else ""),
               {"model": engine.rerank_model, "kept": k, "table": table}, t["ms"])
    return [[row["id"], round(row["final"], 4)] for row in rows[:k]]
