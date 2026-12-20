"""Agentic steps: router + tax calculator (notebook 07), CRAG grader and Self-RAG checks (notebook 08)."""
from typing import Literal, Optional

from pydantic import BaseModel, Field

from ... import ROOT_DIR
from .. import llm as L
from .generate import history_text

# ------------------------------------------------------------------ router (notebook 07)
ROUTER_PROMPT = """You route questions for an Indian income tax assistant.
- knowledge_base: rules, limits, forms, deadlines, procedures, the Income-tax Act
- calculator: the user wants their tax amount computed AND gives their income
- clarify: the user wants a personal tax amount or advice but leaves out needed facts (like their income)
- chat: greetings, thanks, small talk, or a question about this conversation itself (like the name they gave earlier)
- out_of_scope: anything else that is not about Indian income tax
{history}
Question: {question}"""


class Route(BaseModel):
    route: Literal["knowledge_base", "calculator", "clarify", "chat", "out_of_scope"]
    reason: str = Field(description="one short sentence")


def route(engine, tracer, question, history=()):
    past = f"\nConversation so far:\n{history_text(history)}\n" if history else ""
    with tracer.timed() as t:
        decision = L.structured(engine, tracer, Route, ROUTER_PROMPT.format(question=question, history=past))
    tracer.add("router", "Router", "Agentic", f"→ {decision.route}: {decision.reason}",
               {"route": decision.route, "reason": decision.reason}, t["ms"], llm_calls=t["llm_calls"])
    return decision.route


# ------------------------------------------------------------------ tax calculator (notebook 07)
INF = float("inf")
SLAB_PAGE = ROOT_DIR / "data" / "raw" / "efiling_help" / "individual__return-applicable-1.md"
TAX_RULES = {
    "new": {"slabs": [(400_000, 0.00), (800_000, 0.05), (1_200_000, 0.10), (1_600_000, 0.15),
                      (2_000_000, 0.20), (2_400_000, 0.25), (INF, 0.30)],
            "rebate_max": 60_000, "rebate_income_limit": 1_200_000, "standard_deduction": 75_000},
    "old": {"slabs": [(250_000, 0.00), (500_000, 0.05), (1_000_000, 0.20), (INF, 0.30)],
            "rebate_max": 12_500, "rebate_income_limit": 500_000, "standard_deduction": 50_000},
    "cess": 0.04,
    "sources": {"slabs, 87A rebate, cess": "data/raw/efiling_help/individual__return-applicable-1.md",
                "standard deduction": "data/raw/law/income_tax_act_2025.pdf, section 19 (Table)"},
}
MUST_APPEAR = ["Up to ₹ 4,00,000 | Nil", "₹ 60,000 | Taxable income shall not exceed 12,00,000",
               "₹ 12,500 | Taxable income shall not exceed 5,00,000", "Health & Education cess @ 4%"]


def verify_rules_against_source():
    page = SLAB_PAGE.read_text(encoding="utf-8") if SLAB_PAGE.exists() else ""
    return {phrase: phrase in page for phrase in MUST_APPEAR}


def slab_tax(taxable, slabs):
    tax, lower = 0.0, 0
    for upper, rate in slabs:
        if taxable > lower:
            tax += (min(taxable, upper) - lower) * rate
        lower = upper
    return tax


def compute_tax(salary, other_income=0, deductions=0, regime="new"):
    rules = TAX_RULES[regime]
    standard = min(rules["standard_deduction"], salary)
    allowed_deductions = deductions if regime == "old" else 0
    taxable = max(0, salary - standard + other_income - allowed_deductions)
    tax = slab_tax(taxable, rules["slabs"])
    rebate = min(tax, rules["rebate_max"]) if taxable <= rules["rebate_income_limit"] else 0
    cess = (tax - rebate) * TAX_RULES["cess"]
    return {"regime": regime, "taxable_income": round(taxable), "slab_tax": round(tax), "rebate_87A": round(rebate),
            "cess": round(cess), "total_tax": round(tax - rebate + cess),
            "note": "Taxable income above Rs. 50 lakh needs surcharge, which this calculator does not model." if taxable > 5_000_000 else ""}


class TaxInput(BaseModel):
    salary: Optional[float] = Field(None, description="gross annual salary in rupees (14 lakh = 1400000)")
    other_income: float = 0
    deductions: float = Field(0, description="total old-regime deductions in rupees")
    regime: Literal["new", "old", "both"] = "both"


class Income(BaseModel):
    salary: Optional[float] = Field(None, description="annual salary in rupees (14 lakh = 1400000)")


def extract_tax_inputs(engine, tracer, question):
    with tracer.timed() as t:
        params = L.structured(engine, tracer, TaxInput, "Extract the tax inputs from: " + question)
    tracer.add("tax_inputs", "Extract tax inputs", "Agentic",
               f"salary={params.salary}, other={params.other_income}, deductions={params.deductions}, regime={params.regime}",
               params.model_dump(), t["ms"], llm_calls=t["llm_calls"])
    return params.model_dump()


def salary_from_reply(engine, tracer, reply):
    with tracer.timed() as t:
        salary = L.structured(engine, tracer, Income, "Extract the annual salary from: " + reply).salary
    tracer.add("tax_inputs", "Read your reply", "Agentic", f"'{reply}' → salary {salary}", {"reply": reply, "salary": salary},
               t["ms"], llm_calls=t["llm_calls"])
    return salary


def inr(amount):
    """Indian digit grouping: 117000 -> 1,17,000."""
    digits = str(int(round(amount)))
    if len(digits) <= 3:
        return digits
    head, tail = digits[:-3], digits[-3:]
    groups = []
    while len(head) > 2:
        groups.insert(0, head[-2:])
        head = head[:-2]
    return ",".join(([head] if head else []) + groups) + "," + tail


def tax_answer(tracer, inputs):
    regimes = ["new", "old"] if inputs.get("regime", "both") == "both" else [inputs["regime"]]
    results = {r: compute_tax(inputs["salary"], inputs.get("other_income", 0), inputs.get("deductions", 0), r)
               for r in regimes}
    checks = verify_rules_against_source()
    lines = [f"**{r} regime:** taxable ₹{inr(v['taxable_income'])} → tax **₹{inr(v['total_tax'])}** "
             f"(slab {inr(v['slab_tax'])} − rebate {inr(v['rebate_87A'])} + cess {inr(v['cess'])})" for r, v in results.items()]
    if len(results) == 2:
        better = min(results, key=lambda r: results[r]["total_tax"])
        diff = abs(results["new"]["total_tax"] - results["old"]["total_tax"])
        lines.append(f"\nThe **{better} regime** is lower by ₹{inr(diff)}.")
    lines.append("\n_Computed in Python, not by the LLM. Rules: " + "; ".join(TAX_RULES["sources"].values()) + "_")
    tracer.add("calculator", "Tax calculator", "Agentic",
               " · ".join(f"{r}: ₹{inr(v['total_tax'])}" for r, v in results.items())
               + (" · rules verified against source" if all(checks.values()) else " · RULE CHECK FAILED"),
               {"inputs": inputs, "results": results, "rules_verified": checks, "sources": TAX_RULES["sources"]})
    return "\n".join(lines)


# ------------------------------------------------------------------ CRAG + Self-RAG (notebook 08)
class RelevantChunks(BaseModel):
    relevant: list[int] = Field(description="numbers of the chunks that help answer the question")


class YesNo(BaseModel):
    yes: bool
    reason: str = Field(description="one short sentence")


def grade(engine, tracer, question, ids):
    with tracer.timed() as t:
        listing = "\n\n".join(f"[{n}] {engine.chunk(i)['text'][:700]}" for n, i in enumerate(ids, 1))
        verdict = L.structured(engine, tracer, RelevantChunks,
                               f"Question: {question}\n\nChunks:\n{listing}\n\n"
                               "Which chunks contain information that helps answer the question?")
        keep = [ids[n - 1] for n in verdict.relevant if 1 <= n <= len(ids)]
    tracer.add("crag_grade", "CRAG grader", "Corrective", f"{len(keep)}/{len(ids)} chunks relevant",
               {"relevant": [engine.describe(i, 60) for i in keep],
                "irrelevant": [engine.describe(i, 60) for i in ids if i not in keep]}, t["ms"], llm_calls=t["llm_calls"])
    return keep


def rewrite_for_search(engine, tracer, question, last_query):
    with tracer.timed() as t:
        new = L.text(engine, tracer, f"The search '{last_query}' found nothing useful for the question '{question}'. "
                                     "Write a better search query for official Indian income tax documents, using official "
                                     "terms (section numbers, form names). Return only the query.")
    tracer.add("crag_rewrite", "CRAG rewrite", "Corrective", f"→ {new}", {"old": last_query, "new": new}, t["ms"],
               llm_calls=t["llm_calls"])
    return new


def self_check(engine, tracer, question, answer, blocks):
    with tracer.timed() as t:
        context = "\n\n".join(b["text"] for b in blocks)
        grounded = L.structured(engine, tracer, YesNo, f"Context:\n{context}\n\nAnswer:\n{answer}\n\n"
                                "Is every factual statement in the answer supported by the context?")
        useful = L.structured(engine, tracer, YesNo, f"Question: {question}\nAnswer: {answer}\n\n"
                              "Does the answer actually resolve the question (a correct refusal counts as yes)?")
    tracer.add("self_rag", "Self-RAG check", "Generate",
               f"grounded: {'yes' if grounded.yes else 'NO'} · answers the question: {'yes' if useful.yes else 'NO'}",
               {"grounded": grounded.model_dump(), "useful": useful.model_dump()}, t["ms"], llm_calls=t["llm_calls"])
    return grounded.yes, useful.yes
