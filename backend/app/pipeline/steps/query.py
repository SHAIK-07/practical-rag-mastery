"""Query transformations (notebook 04). Each returns extra queries; the trace shows what the LLM wrote."""
from typing import Literal, Optional

from pydantic import BaseModel, Field

from .. import llm as L

REWRITE_PROMPT = """Rewrite the user's last message as one standalone search question about Indian income tax.
Resolve pronouns and references using the conversation. Return only the question.

Conversation:
{history}

Last message: {question}"""


class Queries(BaseModel):
    queries: list[str] = Field(description="alternative search queries")


class SearchPlan(BaseModel):
    query: str = Field(description="the question rewritten for search, without the filter words")
    act: Optional[Literal["ITA_1961", "ITA_2025"]] = Field(None, description="only if the user names a specific Act")
    source_type: Optional[Literal["law", "official_web", "official_pdf"]] = Field(
        None, description="law = the text of the Act; official_web = e-Filing help pages; official_pdf = CBDT notes and FAQs")


def rewrite_followup(engine, tracer, question, history):
    lines = "\n".join(f"{role}: {text[:400]}" for role, text in history[-6:])
    return L.text(engine, tracer, REWRITE_PROMPT.format(history=lines, question=question))


def multi_query(engine, tracer, question, n):
    prompt = (f"Write {n} different search queries for an Indian income tax knowledge base that would find "
              f"the answer to this question. Use official terms (section numbers, form names) where you can.\n\n{question}")
    return L.structured(engine, tracer, Queries, prompt).queries[:n]


def hyde(engine, tracer, question):
    return L.text(engine, tracer, "Write a short paragraph, in the style of an official Indian income tax FAQ, "
                                  f"answering: {question}")


def step_back(engine, tracer, question):
    return L.text(engine, tracer, "Write one broader, more general question about the underlying Indian income tax rule "
                                  f"behind this question. Return only the question.\n\n{question}")


def decompose(engine, tracer, question):
    prompt = ("Break this Indian income tax question into 2-4 simple sub-questions that can each be answered "
              f"from one document. If it is already simple, return just the question.\n\n{question}")
    return L.structured(engine, tracer, Queries, prompt).queries[:4]


def plan_search(engine, tracer, question):
    return L.structured(engine, tracer, SearchPlan,
                        "Extract a search plan for an Indian income tax knowledge base. "
                        "The Income-tax Act, 2025 is ITA_2025, the Income-tax Act, 1961 is ITA_1961.\n\nQuestion: " + question)


def guard(question, plan):
    """Keep a filter only when the user's own words name it (notebook 04's fix for invented filters)."""
    q = question.lower()
    act = plan.act if plan.act and plan.act[-4:] in q and " act" in q else None
    source = "law" if plan.source_type == "law" and " act" in q else None
    return plan.model_copy(update={"act": act, "source_type": source})


def to_where(plan):
    conditions = [{key: value} for key, value in [("act", plan.act), ("source_type", plan.source_type)] if value]
    return None if not conditions else conditions[0] if len(conditions) == 1 else {"$and": conditions}


def transform(engine, tracer, question, history, cfg):
    """Runs every enabled transformation. Returns (queries, where, question_used)."""
    queries, where, used = [], None, question
    if cfg["rewrite_followup"]:
        if history:
            with tracer.timed() as t:
                used = rewrite_followup(engine, tracer, question, history)
            tracer.add("rewrite", "Follow-up rewrite", "Query", f"→ {used}",
                       {"original": question, "standalone": used, "history_turns": len(history) // 2}, t["ms"],
                       llm_calls=t["llm_calls"])
        else:
            tracer.add("rewrite", "Follow-up rewrite", "Query", "first message: nothing to rewrite", status="skipped")
    queries.append({"text": used, "kind": "original" if used == question else "rewrite"})

    if cfg["multi_query"]:
        with tracer.timed() as t:
            extra = multi_query(engine, tracer, used, cfg["multi_query_n"])
        queries += [{"text": q, "kind": "multi"} for q in extra]
        tracer.add("multi_query", "Multi-query", "Query", f"{len(extra)} rephrasings", {"queries": extra}, t["ms"],
                   llm_calls=t["llm_calls"])
    if cfg["hyde"]:
        with tracer.timed() as t:
            fake = hyde(engine, tracer, used)
        queries.append({"text": fake, "kind": "hyde"})
        tracer.add("hyde", "HyDE", "Query", "fake answer written (used for dense search only, never shown)",
                   {"hypothetical_answer": fake}, t["ms"], llm_calls=t["llm_calls"])
    if cfg["step_back"]:
        with tracer.timed() as t:
            broad = step_back(engine, tracer, used)
        queries.append({"text": broad, "kind": "step_back"})
        tracer.add("step_back", "Step-back", "Query", f"→ {broad}", {"broader_question": broad}, t["ms"],
                   llm_calls=t["llm_calls"])
    if cfg["decompose"]:
        with tracer.timed() as t:
            parts = decompose(engine, tracer, used)
        if len(parts) > 1:
            queries += [{"text": p, "kind": "sub"} for p in parts]
        tracer.add("decompose", "Decomposition", "Query", f"{len(parts)} sub-question(s)", {"sub_questions": parts},
                   t["ms"], llm_calls=t["llm_calls"])
    if cfg["self_query"]:
        with tracer.timed() as t:
            plan = plan_search(engine, tracer, used)
            raw_where = to_where(plan)
            if cfg["self_query_guard"]:
                plan = guard(used, plan)
            where = to_where(plan)
        tracer.add("self_query", "Self-query filter", "Query",
                   f"filter: {where or 'none'}" + (" (guard removed an invented filter)" if raw_where != where else ""),
                   {"llm_filter": raw_where, "after_guard": where, "guard_on": cfg["self_query_guard"],
                    "search_text": plan.query}, t["ms"], llm_calls=t["llm_calls"])
    return queries, where, used
