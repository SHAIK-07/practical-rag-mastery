"""Grounded generation (notebooks 06 and 09): numbered context, streamed tokens, citation check."""
import re
import time

from langchain_core.output_parsers import StrOutputParser
from tax_rag.caching import stable_key
from tax_rag.generation import PROMPT          # the grounded prompt written by notebook 09


def context_text(engine, blocks):
    return "\n\n".join(f"[{n}] {engine.meta(b['id']).get('title', '')}\n{b['text']}" for n, b in enumerate(blocks, 1))


def citations(engine, blocks):
    out = []
    for n, b in enumerate(blocks, 1):
        meta = engine.meta(b["id"])
        out.append({"n": n, "id": b["id"], "title": meta.get("title", ""), "path": meta.get("path", ""),
                    "url": meta.get("source_url", ""), "page": meta.get("page", ""), "access": meta.get("access_level"),
                    "year": meta.get("latest_ay") or "", "note": b.get("note", "")})
    return out


def check_citations(answer, n_blocks):
    used = sorted({int(x) for group in re.findall(r"\[([\d,\s]+)\]", answer) for x in re.findall(r"\d+", group)})
    return {"used": used, "invalid": [n for n in used if n < 1 or n > n_blocks], "sent": n_blocks}


def generate(engine, tracer, question, blocks):
    cites = citations(engine, blocks)
    tracer.send({"type": "citations", "citations": cites})
    context = context_text(engine, blocks)
    prompt_tokens = engine.tokens(context) + engine.tokens(question) + 120
    tracer.send({"type": "answer_reset"})
    key = stable_key(engine.llm_model, "generate", question, context) if tracer.llm_cache else None
    stored = engine.kv.get("llm", key) if key else None
    if stored is not None:                     # exact LLM cache (notebook 10): same question + same context
        start = time.perf_counter()
        for n in range(0, len(stored), 40):    # still streamed, so the UI behaves the same
            tracer.send({"type": "token", "text": stored[n:n + 40]})
        check = check_citations(stored, len(blocks))
        tracer.add("generate", "Grounded generation", "Generate",
                   f"from the exact LLM cache: same question + same {len(blocks)} chunks → stored answer, 0 LLM calls; "
                   f"cites {check['used'] or 'nothing'}",
                   {"model": engine.llm_model, "llm_cache": "hit", "key": key[:16], "prompt_tokens": prompt_tokens,
                    "answer_tokens": engine.tokens(stored), "citation_check": check,
                    "refused": stored.startswith("I don't have enough information")},
                   (time.perf_counter() - start) * 1000)
        return stored, cites
    parts, first_token_ms = [], None
    start = time.perf_counter()
    tracer.count_llm_call()
    for token in (PROMPT | engine.llm | StrOutputParser()).stream({"context": context, "question": question}):
        if first_token_ms is None:
            first_token_ms = (time.perf_counter() - start) * 1000
        parts.append(token)
        tracer.send({"type": "token", "text": token})
    answer = "".join(parts).strip()
    ms = (time.perf_counter() - start) * 1000
    check = check_citations(answer, len(blocks))
    if key:
        engine.kv.put("llm", key, answer, {"call": "generate", "model": engine.llm_model, "prompt": question[:200]})
    tracer.add("generate", "Grounded generation", "Generate",
               ("LLM cache miss, answer stored · " if key else "") +
               f"{engine.llm_model}: {prompt_tokens:,} prompt tokens → {engine.tokens(answer)} answer tokens; "
               f"cites {check['used'] or 'nothing'}" + (f"; INVALID {check['invalid']}" if check["invalid"] else ""),
               {"model": engine.llm_model, "llm_cache": "miss" if key else "off", "prompt_tokens": prompt_tokens,
                "answer_tokens": engine.tokens(answer),
                "first_token_ms": round(first_token_ms or 0, 1), "citation_check": check,
                "refused": answer.startswith("I don't have enough information")},
               ms, llm_calls=1)
    return answer, cites
