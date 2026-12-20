"""The LangGraph pipeline. One graph serves every configuration: each node checks `state["config"]`.

START → start_turn → cache_lookup ─┬─ semantic cache hit → finalize
                                   └─ router ─┬─ knowledge_base → transform → retrieve → postprocess ─┬─ crag? → grade ─┬─ context
                             │                                                       │                 ├─ rewrite → retrieve (loop)
                             │                                                       └─ context        └─ give_up
                             ├─ calculator / clarify → extract_tax → ask_salary (interrupt) → compute_tax
                             ├─ chat (greetings, "what is my name?") → small_talk: answered from the history
                             └─ out_of_scope
context → generate ─┬─ self_rag? → self_check ─┬─ not grounded → generate (once more)
                    └─ finalize                 └─ finalize → END
"""
import time

from langchain_core.messages import AIMessage, HumanMessage
from langgraph.graph import END, START, StateGraph
from langgraph.types import interrupt

from .. import store
from ..engine import get_engine
from ..personas import user_for
from .config import PipelineConfig, estimate_llm_calls
from .state import RagState
from .steps import agentic, cache, context, generate, query, rerank, retrieve
from .trace import Tracer

NOT_FOUND = "I don't have enough information in the official documents to answer this."
OUT_OF_SCOPE = "I can only answer questions about Indian income tax from official documents."
MAX_SEARCHES, MAX_GENERATIONS = 2, 2


def _cfg(state):
    return PipelineConfig(**(state.get("config") or {})).model_dump()


def _tracer(state, node):
    return Tracer(turn=state.get("turn", 0), node=node, llm_cache=_cfg(state)["llm_cache"])


def _stream_text(tracer, text):
    """Answers that don't come from the LLM still reach the UI as a stream."""
    tracer.send({"type": "answer_reset"})
    tracer.send({"type": "token", "text": text})


def _history(state):
    pairs = []
    for m in state.get("messages", [])[:-1]:                # everything before this turn's question
        pairs.append(("user" if m.type == "human" else "assistant", m.content if isinstance(m.content, str) else str(m.content)))
    return pairs


def _search_question(state):
    q = (state.get("queries") or [{}])[0]
    return q.get("text") if q.get("kind") in ("original", "rewrite") else state["question"]


# ------------------------------------------------------------------ nodes
def start_turn(state):
    cfg = _cfg(state)
    turn = state.get("turn", 0) + 1
    tracer = Tracer(turn=turn, node="start_turn")
    enabled = [k for k, v in cfg.items() if v is True]
    has_history = bool(state.get("messages"))
    tracer.add("question", "Question received", "Agentic",
               f"persona {state.get('persona')} · {len(enabled)} strategies on · ~{estimate_llm_calls(cfg, has_history)} LLM call(s)",
               {"question": state["question"], "persona": state.get("persona"), "enabled": enabled,
                "estimated_llm_calls": estimate_llm_calls(cfg, has_history), "llm_calls_today": store.llm_calls_today()})
    return {"turn": turn, "started": time.time(), "messages": [HumanMessage(state["question"])], "route": None,
            "queries": [], "where": None, "candidates": [], "fused_scores": {}, "ranked": [], "blocks": [],
            "citations": [], "answer": "", "attempts": 0, "generations": 0, "grounded": None, "tax_inputs": None,
            "cache_hit": None, "retrieved": [], "steps": tracer.steps}


def cache_lookup(state):
    cfg = _cfg(state)
    if not cfg["semantic_cache"]:
        return {}
    tracer = _tracer(state, "cache_lookup")
    found = cache.semantic_lookup(get_engine(), tracer, state["question"], user_for(state.get("persona")), cfg)
    if not found:
        return {"steps": tracer.steps}
    tracer.send({"type": "citations", "citations": found["citations"]})
    _stream_text(tracer, found["answer"])
    return {"answer": found["answer"], "citations": found["citations"], "route": "cache",
            "cache_hit": {"asked_by": found.get("asked_by")}, "steps": tracer.steps}


def router_node(state):
    if not _cfg(state)["router"]:
        return {"route": "knowledge_base"}
    tracer = _tracer(state, "router")
    return {"route": agentic.route(get_engine(), tracer, state["question"], _history(state)), "steps": tracer.steps}


def extract_tax(state):
    tracer = _tracer(state, "extract_tax")
    return {"tax_inputs": agentic.extract_tax_inputs(get_engine(), tracer, state["question"]), "steps": tracer.steps}


def ask_salary(state):
    inputs = dict(state.get("tax_inputs") or {})
    if inputs.get("salary"):
        return {}
    reply = interrupt({"question": "What is your gross annual salary? (Also mention other income, deductions "
                                   "and the regime if you know them.)"})
    tracer = _tracer(state, "ask_salary")
    tracer.add("interrupt", "Paused for your answer", "Agentic", "graph paused with interrupt(), resumed with your reply",
               {"asked": "What is your gross annual salary?", "reply": reply})
    inputs["salary"] = agentic.salary_from_reply(get_engine(), tracer, reply)
    return {"tax_inputs": inputs, "steps": tracer.steps}


def compute_tax(state):
    tracer = _tracer(state, "compute_tax")
    inputs = state.get("tax_inputs") or {}
    if not inputs.get("salary"):
        answer = "I still need your annual salary to calculate the tax."
    else:
        answer = agentic.tax_answer(tracer, inputs)
    _stream_text(tracer, answer)
    return {"answer": answer, "steps": tracer.steps}


def small_talk(state):
    tracer = _tracer(state, "small_talk")
    answer = generate.small_talk(get_engine(), tracer, state["question"], _history(state))
    return {"answer": answer, "citations": [], "steps": tracer.steps}


def out_of_scope(state):
    tracer = _tracer(state, "out_of_scope")
    tracer.add("refuse", "Out of scope", "Agentic", "router: not about Indian income tax, no retrieval done")
    _stream_text(tracer, OUT_OF_SCOPE)
    return {"answer": OUT_OF_SCOPE, "steps": tracer.steps}


def transform(state):
    tracer = _tracer(state, "transform")
    queries, where, _ = query.transform(get_engine(), tracer, state["question"], _history(state), _cfg(state))
    return {"queries": queries, "where": where, "steps": tracer.steps}


def retrieve_node(state):
    tracer = _tracer(state, "retrieve")
    cfg = _cfg(state)
    candidates, scores, _ = retrieve.retrieve(get_engine(), tracer, state["queries"], user_for(state.get("persona")),
                                              cfg, state.get("where"))
    return {"candidates": candidates, "fused_scores": {k: float(v) for k, v in scores.items()},
            "attempts": state.get("attempts", 0) + 1, "steps": tracer.steps}


def postprocess(state):
    tracer = _tracer(state, "postprocess")
    ranked = rerank.select(get_engine(), tracer, _search_question(state), state.get("candidates", []),
                           state.get("fused_scores", {}), _cfg(state))
    return {"ranked": ranked, "retrieved": [cid for cid, _ in ranked], "steps": tracer.steps}


def grade_node(state):
    tracer = _tracer(state, "grade")
    ids = [cid for cid, _ in state.get("ranked", [])]
    keep = agentic.grade(get_engine(), tracer, state["question"], ids) if ids else []
    return {"ranked": [r for r in state.get("ranked", []) if r[0] in keep], "steps": tracer.steps}


def crag_rewrite(state):
    tracer = _tracer(state, "crag_rewrite")
    new = agentic.rewrite_for_search(get_engine(), tracer, state["question"], _search_question(state))
    return {"queries": [{"text": new, "kind": "rewrite"}], "steps": tracer.steps}


def give_up(state):
    tracer = _tracer(state, "give_up")
    tracer.add("give_up", "Give up", "Corrective", f"no relevant chunks after {state.get('attempts')} searches")
    _stream_text(tracer, NOT_FOUND)
    return {"answer": NOT_FOUND, "steps": tracer.steps}


def context_node(state):
    tracer = _tracer(state, "context")
    engine = get_engine()
    blocks = context.build(engine, tracer, engine.embed_query_cached(_search_question(state), _cfg(state)["embed_cache"])[0],
                           [cid for cid, _ in state.get("ranked", [])], _cfg(state))
    return {"blocks": blocks, "steps": tracer.steps}


def generate_node(state):
    tracer = _tracer(state, "generate")
    blocks = state.get("blocks", [])
    if not _cfg(state)["generate"]:
        engine = get_engine()
        lines = ["**Retrieval only** (no LLM): the chunks that would be sent to the model.\n"]
        for n, b in enumerate(blocks, 1):
            d = engine.describe(b["id"], 160)
            where = f" · S{d['section']}" if d["section"] else ""
            lines.append(f"{n}. **{d['title'] or d['file']}**{where} · {d['year'] or 'no year'} · {d['access']}  \n   {d['snippet']}…")
        answer = "\n".join(lines) if blocks else NOT_FOUND
        tracer.add("generate", "LLM answer", "Generate", f"off: retrieval only, {len(blocks)} chunks listed, 0 LLM calls",
                   status="skipped")
        _stream_text(tracer, answer)
        cites = generate.citations(engine, blocks)
        tracer.send({"type": "citations", "citations": cites})
        return {"answer": answer, "citations": cites, "generations": state.get("generations", 0) + 1, "steps": tracer.steps}
    if not blocks:
        tracer.add("generate", "Grounded generation", "Generate", "no context: refusing without calling the LLM")
        _stream_text(tracer, NOT_FOUND)
        return {"answer": NOT_FOUND, "citations": [], "generations": state.get("generations", 0) + 1, "steps": tracer.steps}
    answer, cites = generate.generate(get_engine(), tracer, _search_question(state), blocks, _history(state))
    return {"answer": answer, "citations": cites, "generations": state.get("generations", 0) + 1, "steps": tracer.steps}


def self_check_node(state):
    tracer = _tracer(state, "self_check")
    grounded, _ = agentic.self_check(get_engine(), tracer, state["question"], state["answer"], state.get("blocks", []))
    return {"grounded": grounded, "steps": tracer.steps}


def _cacheable(state, cfg):
    answer = state.get("answer") or ""
    cites_something = bool(generate.check_citations(answer, len(state.get("citations") or []))["used"])
    return (cfg["semantic_cache"] and cfg["generate"] and not state.get("cache_hit") and state.get("citations")
            and (state.get("route") or "knowledge_base") == "knowledge_base" and answer and answer != NOT_FOUND
            and not answer.startswith("I don't have enough information")
            and cites_something)               # a reply from the conversation ("Hi Asha!") belongs to this chat only


def finalize(state):
    tracer = _tracer(state, "finalize")
    cfg = _cfg(state)
    if _cacheable(state, cfg):
        cache.semantic_store(get_engine(), tracer, state["question"], user_for(state.get("persona")), cfg,
                             state["answer"], state["citations"])
    turn = state.get("turn", 0)
    this_turn = [s for s in state.get("steps", []) + tracer.steps if s.get("turn") == turn]
    llm_calls = sum(s.get("llm_calls", 0) for s in this_turn)
    ms = (time.time() - state.get("started", time.time())) * 1000
    summary = {"turn": turn, "question": state["question"], "answer": state.get("answer", ""),
               "citations": state.get("citations", []), "route": state.get("route"), "llm_calls": llm_calls,
               "ms": round(ms), "persona": state.get("persona"), "config": state.get("config")}
    tracer.send({"type": "done", "turn": summary, "llm_calls_today": store.llm_calls_today()})
    return {"messages": [AIMessage(state.get("answer", ""))], "turns": [summary], "steps": tracer.steps}


# ------------------------------------------------------------------ edges
def after_cache(state):
    return "finalize" if state.get("cache_hit") else "router"


def after_router(state):
    return {"knowledge_base": "transform", "calculator": "extract_tax", "clarify": "extract_tax",
            "chat": "small_talk", "out_of_scope": "out_of_scope"}.get(state.get("route") or "knowledge_base", "transform")


def after_postprocess(state):
    return "grade" if _cfg(state)["crag"] else "context"


def after_grade(state):
    if state.get("ranked"):
        return "context"
    return "crag_rewrite" if state.get("attempts", 0) < MAX_SEARCHES else "give_up"


def after_generate(state):
    cfg = _cfg(state)
    return "self_check" if cfg["self_rag"] and cfg["generate"] and state.get("blocks") else "finalize"


def after_self_check(state):
    if state.get("grounded") is False and state.get("generations", 0) < MAX_GENERATIONS:
        return "generate"
    return "finalize"


def build_graph(checkpointer=None):
    # Pyrefly rejects every TypedDict here (even a one-field one): it does not match TypedDicts to LangGraph's
    # TypedDictLike protocols. A false alarm; LangGraph documents StateGraph(SomeTypedDict) exactly like this.
    g = StateGraph(RagState)  # pyrefly: ignore[bad-specialization]
    for name, fn in [("start_turn", start_turn), ("cache_lookup", cache_lookup), ("router", router_node), ("extract_tax", extract_tax),
                     ("ask_salary", ask_salary), ("compute_tax", compute_tax), ("small_talk", small_talk), ("out_of_scope", out_of_scope),
                     ("transform", transform), ("retrieve", retrieve_node), ("postprocess", postprocess),
                     ("grade", grade_node), ("crag_rewrite", crag_rewrite), ("give_up", give_up),
                     ("context", context_node), ("generate", generate_node), ("self_check", self_check_node),
                     ("finalize", finalize)]:
        g.add_node(name, fn)
    g.add_edge(START, "start_turn")
    g.add_edge("start_turn", "cache_lookup")
    g.add_conditional_edges("cache_lookup", after_cache, ["router", "finalize"])
    g.add_conditional_edges("router", after_router, ["transform", "extract_tax", "small_talk", "out_of_scope"])
    g.add_edge("small_talk", "finalize")
    g.add_edge("extract_tax", "ask_salary")
    g.add_edge("ask_salary", "compute_tax")
    g.add_edge("compute_tax", "finalize")
    g.add_edge("out_of_scope", "finalize")
    g.add_edge("transform", "retrieve")
    g.add_edge("retrieve", "postprocess")
    g.add_conditional_edges("postprocess", after_postprocess, ["grade", "context"])
    g.add_conditional_edges("grade", after_grade, ["context", "crag_rewrite", "give_up"])
    g.add_edge("crag_rewrite", "retrieve")
    g.add_edge("give_up", "finalize")
    g.add_edge("context", "generate")
    g.add_conditional_edges("generate", after_generate, ["self_check", "finalize"])
    g.add_conditional_edges("self_check", after_self_check, ["generate", "finalize"])
    g.add_edge("finalize", END)
    return g.compile(checkpointer=checkpointer)
