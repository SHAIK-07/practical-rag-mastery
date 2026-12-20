"""Caches in the pipeline (notebook 10): retrieval results and whole answers, with keys that hold everything a hit
depends on: the queries, the settings, the index version and (unless switched off for the demo) the access scope."""
from tax_rag.caching import access_scope, stable_key
from tax_rag.rbac import can_see

CACHE_FIELDS = {"semantic_cache", "semantic_threshold", "embed_cache", "retrieval_cache", "llm_cache", "cache_scope"}
RETRIEVAL_FIELDS = ("sparse", "dense", "personal_lane", "fusion", "alpha", "pool", "access_control", "fresh_filter",
                    "mmr", "mmr_lambda", "top_k")


def scope(user, cfg):
    return access_scope(user) if cfg["cache_scope"] else None


def leaks(engine, user, ids):
    """Chunks in a cached result that this user may not see: what a key without the access scope serves."""
    return [cid for cid in ids if cid in engine.kb.chunks and not can_see(user, engine.meta(cid))]


def _leak_note(engine, user, ids):
    bad = leaks(engine, user, ids)
    return bad, (f" · ⚠ LEAK: {len(bad)} chunk(s) {user.user_id} may not see" if bad else "")


# ------------------------------------------------------------------ retrieval cache
def retrieval_key(engine, queries, user, cfg, where):
    settings = {k: cfg[k] for k in RETRIEVAL_FIELDS}
    return stable_key("retrieval", [[q["kind"], q["text"]] for q in queries], where, settings, scope(user, cfg),
                      engine.index_version)


def retrieval_lookup(engine, tracer, queries, user, cfg, where):
    """Returns (key, (candidates, scores) or None) and records a Cache step either way."""
    key = retrieval_key(engine, queries, user, cfg, where)
    with tracer.timed() as t:
        hit = engine.kv.get("retrieval", key)
    data = {"status": "hit" if hit else "miss", "key": key[:16], "scope": scope(user, cfg),
            "index_version": engine.index_version, "queries": [q["text"][:160] for q in queries]}
    if not hit:
        tracer.add("cache", "Retrieval cache", "Cache", "miss: searching now; the result will be stored under this key",
                   data, t["ms"])
        return key, None
    bad, note = _leak_note(engine, user, hit["candidates"])
    tracer.add("cache", "Retrieval cache", "Cache",
               f"HIT: reused {len(hit['candidates'])} candidates stored when {hit['asked_by']} asked; "
               f"BM25 and vector search skipped{note}",
               {**data, "stored_by": hit["asked_by"], "leaked": [engine.describe(c, 70) for c in bad],
                "top": [{**engine.describe(c), "score": round(hit["scores"].get(c, 0), 5)} for c in hit["candidates"][:10]]},
               t["ms"], status="error" if bad else "done")
    return key, (hit["candidates"], hit["scores"])


def retrieval_store(engine, key, user, queries, candidates, scores):
    engine.kv.put("retrieval", key, {"candidates": candidates, "scores": {c: float(scores.get(c, 0)) for c in candidates},
                                     "asked_by": user.user_id},
                  {"question": queries[0]["text"][:160], "asked_by": user.user_id, "candidates": len(candidates),
                   "index_version": engine.index_version})


# ------------------------------------------------------------------ semantic answer cache
def semantic_scope(engine, user, cfg):
    """Answers are shared only between askers with the same access, the same pipeline and the same index."""
    pipeline = {k: v for k, v in cfg.items() if k not in CACHE_FIELDS}
    return stable_key(scope(user, cfg), pipeline, engine.llm_model, engine.index_version)


def semantic_lookup(engine, tracer, question, user, cfg):
    with tracer.timed() as t:
        vec, emb = engine.embed_query_cached(question, cfg["embed_cache"])
        found = engine.semantic.lookup(question, vec, semantic_scope(engine, user, cfg), cfg["semantic_threshold"])
    data = {"threshold": cfg["semantic_threshold"], "nearest": found["question"], "cosine": found["score"],
            "guard_ok": found["guard_ok"], "guard_mismatch": found.get("missing", []), "scope": scope(user, cfg),
            "embedding_cache": emb, "status": "hit" if found["hit"] else "miss"}
    if found["hit"]:
        value = found["value"]
        bad, note = _leak_note(engine, user, [c["id"] for c in value.get("citations", [])])
        tracer.add("cache", "Semantic cache", "Cache",
                   f"HIT: cosine {found['score']:.3f} ≥ {cfg['semantic_threshold']} with \"{found['question'][:70]}\" "
                   f"(asked by {value.get('asked_by')}); stored answer reused, 0 LLM calls{note}",
                   {**data, "stored_by": value.get("asked_by"), "leaked": [engine.describe(c, 70) for c in bad]},
                   t["ms"], status="error" if bad else "done")
        return value
    if found["score"] is None:
        why = "cache is empty for this access scope and pipeline"
    elif not found["guard_ok"]:
        why = f"nearest {found['score']:.3f}, but its terms differ ({', '.join(found['missing'])})"
    else:
        why = f"nearest {found['score']:.3f} < threshold {cfg['semantic_threshold']}"
    tracer.add("cache", "Semantic cache", "Cache", f"miss: {why}; running the pipeline", data, t["ms"])
    return None


def semantic_store(engine, tracer, question, user, cfg, answer, citations):
    vec, _ = engine.embed_query_cached(question, cfg["embed_cache"])
    key = engine.semantic.put(question, vec, semantic_scope(engine, user, cfg),
                              {"answer": answer, "citations": citations, "asked_by": user.user_id})
    tracer.add("cache", "Semantic cache · stored", "Cache",
               f"answer stored for the next similar question (scope {'on' if cfg['cache_scope'] else 'OFF'})",
               {"key": key[:16], "question": question, "scope": scope(user, cfg)})
