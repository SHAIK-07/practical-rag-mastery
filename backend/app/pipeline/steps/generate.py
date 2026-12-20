"""Grounded generation (notebooks 06 and 09): numbered context, streamed tokens, citation check."""
import re
import time

from langchain_core.messages import AIMessage, HumanMessage
from langchain_core.output_parsers import StrOutputParser
from langchain_core.prompts import ChatPromptTemplate, MessagesPlaceholder
from tax_rag.caching import stable_key
from tax_rag.generation import PROMPT          # the grounded prompt written by notebook 09

HISTORY_TURNS, HISTORY_CHARS = 6, 600          # messages kept from the conversation, and characters per message

# Notebook 09's rules, plus the conversation: without it "my name is Asha" is refused and "what is my name?" can't
# be answered. Tax facts still come only from the numbered context.
CONVERSATION_RULE = """
5. The conversation so far is only there to understand the user (their name, what they asked before). Greetings, \
thanks and questions about the conversation itself are not tax questions: answer them briefly and naturally from the \
conversation, with no citations and without the refusal sentence. Never take a tax fact from the conversation."""
GROUNDED_CHAT = ChatPromptTemplate.from_messages([
    ("system", PROMPT.messages[0].prompt.template + CONVERSATION_RULE),
    MessagesPlaceholder("history"),
    PROMPT.messages[1],
])

# The router's `chat` route (greetings, small talk): no retrieval, no context, one LLM call.
SMALL_TALK = ChatPromptTemplate.from_messages([
    ("system", "You are TaxLens, an assistant for Indian income tax questions built on official documents. The user's "
               "message is small talk or about this conversation. Reply briefly and naturally, using the conversation "
               "when it helps (for example the name the user gave). Do not state any tax rule, rate or amount; if they "
               "want one, invite them to ask it."),
    MessagesPlaceholder("history"),
    ("human", "{question}"),
])


def history_messages(history):
    """(role, text) pairs from the graph state -> chat messages, last few only, each cut short."""
    return [(HumanMessage if role == "user" else AIMessage)(text[:HISTORY_CHARS]) for role, text in history[-HISTORY_TURNS:]]


def history_text(history):
    return "\n".join(f"{role}: {text[:HISTORY_CHARS]}" for role, text in history[-HISTORY_TURNS:])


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


def _stream(engine, tracer, chain, inputs):
    """Streams the reply to the UI token by token; returns (text, ms to first token, total ms)."""
    parts, first_token_ms = [], None
    start = time.perf_counter()
    tracer.count_llm_call()
    for token in (chain | engine.llm | StrOutputParser()).stream(inputs):
        if first_token_ms is None:
            first_token_ms = (time.perf_counter() - start) * 1000
        parts.append(token)
        tracer.send({"type": "token", "text": token})
    return "".join(parts).strip(), first_token_ms, (time.perf_counter() - start) * 1000


def small_talk(engine, tracer, question, history=()):
    tracer.send({"type": "answer_reset"})
    answer, first_token_ms, ms = _stream(engine, tracer, SMALL_TALK,
                                         {"question": question, "history": history_messages(history)})
    tracer.add("generate", "Conversational reply", "Generate",
               f"{engine.llm_model}: small talk answered from the conversation ({len(history[-HISTORY_TURNS:])} "
               "earlier messages), no retrieval, no citations",
               {"model": engine.llm_model, "history_messages": len(history[-HISTORY_TURNS:]),
                "answer_tokens": engine.tokens(answer), "first_token_ms": round(first_token_ms or 0, 1)},
               ms, llm_calls=1)
    return answer


def generate(engine, tracer, question, blocks, history=()):
    cites = citations(engine, blocks)
    tracer.send({"type": "citations", "citations": cites})
    context = context_text(engine, blocks)
    past = history_text(history)
    prompt_tokens = engine.tokens(context) + engine.tokens(question) + engine.tokens(past) + 200
    tracer.send({"type": "answer_reset"})
    key = stable_key(engine.llm_model, "generate", question, context, past) if tracer.llm_cache else None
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
    answer, first_token_ms, ms = _stream(engine, tracer, GROUNDED_CHAT, {"context": context, "question": question,
                                                                        "history": history_messages(history)})
    check = check_citations(answer, len(blocks))
    if key:
        engine.kv.put("llm", key, answer, {"call": "generate", "model": engine.llm_model, "prompt": question[:200]})
    tracer.add("generate", "Grounded generation", "Generate",
               ("LLM cache miss, answer stored · " if key else "") +
               f"{engine.llm_model}: {prompt_tokens:,} prompt tokens → {engine.tokens(answer)} answer tokens; "
               f"cites {check['used'] or 'nothing'}" + (f"; INVALID {check['invalid']}" if check["invalid"] else ""),
               {"model": engine.llm_model, "llm_cache": "miss" if key else "off", "prompt_tokens": prompt_tokens,
                "history_messages": len(history[-HISTORY_TURNS:]),
                "answer_tokens": engine.tokens(answer),
                "first_token_ms": round(first_token_ms or 0, 1), "citation_check": check,
                "refused": answer.startswith("I don't have enough information")},
               ms, llm_calls=1)
    return answer, cites
