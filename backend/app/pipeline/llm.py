"""Every LLM call goes through here, so each one is counted (per step and per day) and can be served from the
exact LLM cache (notebook 10): key = model + kind of call + full prompt."""
from langchain_core.output_parsers import StrOutputParser
from tax_rag.caching import stable_key


def _cached(engine, tracer, kind, prompt):
    if not tracer.llm_cache:
        return None, None
    key = stable_key(engine.llm_model, kind, str(prompt))
    return key, engine.kv.get("llm", key)


def _note(tracer, kind, key, hit, prompt):
    summary = "HIT: stored reply reused, 0 LLM calls" if hit else "miss: called the LLM, reply stored"
    tracer.add("cache", f"LLM cache · {kind}", "Cache", summary,
               {"status": "hit" if hit else "miss", "key": key[:16], "call": kind, "prompt": str(prompt)[:300]})


def structured(engine, tracer, schema, prompt):
    key, hit = _cached(engine, tracer, schema.__name__, prompt)
    if hit is not None:
        _note(tracer, schema.__name__, key, True, prompt)
        return schema.model_validate(hit)
    tracer.count_llm_call()
    out = engine.llm.with_structured_output(schema).invoke(prompt)
    if key:
        engine.kv.put("llm", key, out.model_dump(), {"call": schema.__name__, "model": engine.llm_model, "prompt": str(prompt)[:200]})
        _note(tracer, schema.__name__, key, False, prompt)
    return out


def text(engine, tracer, prompt):
    key, hit = _cached(engine, tracer, "text", prompt)
    if hit is not None:
        _note(tracer, "text", key, True, prompt)
        return hit
    tracer.count_llm_call()
    out = (engine.llm | StrOutputParser()).invoke(prompt).strip()
    if key:
        engine.kv.put("llm", key, out, {"call": "text", "model": engine.llm_model, "prompt": str(prompt)[:200]})
        _note(tracer, "text", key, False, prompt)
    return out
