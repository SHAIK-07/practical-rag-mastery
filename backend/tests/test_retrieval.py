"""Real data, no LLM: access control never leaks, and the runner reproduces the notebooks' retrieval numbers."""
import json

from tax_rag.rbac import can_see

from backend.app.personas import PERSONAS, user_for
from backend.app.pipeline import runner
from backend.app.pipeline.config import PRESETS
from backend.app.pipeline.steps import retrieve
from backend.app.pipeline.trace import Tracer
from backend.app.settings import GOLDEN_FILE


def test_no_leaks_for_any_persona(engine):
    """Notebook 09's leak test: every golden question x every persona, with the personal lane on."""
    cfg = {**PRESETS["production"]["config"], "mmr": True}
    questions = json.loads(GOLDEN_FILE.read_text(encoding="utf-8"))
    leaks = []
    for persona in PERSONAS:
        user = user_for(persona)
        for q in questions:
            ids, _, _ = retrieve.retrieve(engine, Tracer(), [{"text": q["question"], "kind": "original"}], user, cfg, None)
            leaks += [(persona, q["id"], cid) for cid in ids if not can_see(user, engine.meta(cid))]
    assert leaks == []


def test_access_trace_counts_blocked_chunks(engine):
    """Asha asking the CA-only question (G11): dense search shows how many chunks the filter removed."""
    tracer = Tracer()
    g11 = next(q for q in json.loads(GOLDEN_FILE.read_text(encoding="utf-8")) if q["id"] == "G11")
    retrieve.retrieve(engine, tracer, [{"text": g11["question"], "kind": "original"}], user_for("asha"),
                      PRESETS["hybrid"]["config"], None)
    dense = next(s for s in tracer.steps if s["kind"] == "dense")
    assert "removed" in json.dumps(dense["data"])


def _summary(preset, k):
    events = list(runner.run({**PRESETS[preset]["config"], "top_k": k}, persona="root", name=f"test {preset}"))
    return events[-1]["run"]["summary"]


def test_hybrid_parity_with_notebook_03(engine):
    s = _summary("hybrid", 8)
    print("hybrid @8", s)
    assert s["questions"] == 12
    assert s["evidence@k"] == 10                     # notebook 03: hybrid (RRF) 10/12


def test_rerank_raises_mrr_like_notebook_06(engine):
    hybrid, reranked = _summary("hybrid", 6), _summary("hybrid_rerank", 6)
    print("hybrid @6", hybrid, "\nrerank @6", reranked)
    assert (hybrid["MRR"], hybrid["NDCG@k"]) == (0.449, 0.459)          # notebook 06 scorecard
    assert (reranked["MRR"], reranked["NDCG@k"]) == (0.61, 0.594)
