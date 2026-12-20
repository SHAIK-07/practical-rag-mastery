"""Experiments: run the golden questions through the retrieval half of a pipeline and score it.

Same metrics as notebooks 03 and 06 (no LLM judge, so it is cheap):
  source@k   a top-k chunk comes from the golden evidence file        (NB03)
  evidence@k the golden evidence sentence is inside the top-k chunks   (NB03)
  hit@k / precision@k / recall@k / MRR / NDCG@k, where a chunk is relevant if it contains the evidence (NB06)
Relevant chunk ids come from data/eval/golden_labels.json (notebook 10) when it was made from the loaded chunk set;
otherwise they are computed again with the same rule.
Query transformations that call the LLM still run (and are counted), so the UI shows the cost first.
"""
import json
import re
import time

import numpy as np
from tax_rag import caching

from .. import store
from ..engine import get_engine
from ..personas import user_for
from ..settings import GOLDEN_FILE
from .config import PipelineConfig
from .steps import query, rerank, retrieve
from .trace import Tracer

RANK_DEPTH = 20                 # MRR is read from the first 20, as in notebook 06
_relevant_cache: dict = {}
normalize = caching.normalize


def all_golden():
    return json.loads(GOLDEN_FILE.read_text(encoding="utf-8"))


def golden_questions():
    return [q for q in all_golden() if q.get("evidence")]


def golden_for(text):
    """The golden question with exactly this text (case and spaces ignored), if any."""
    key = normalize(text or "").strip()
    return next((q for q in all_golden() if normalize(q["question"]).strip() == key), None)


def labels_status(engine):
    labels = caching.load_labels()
    fresh = bool(labels) and labels.get("index_version") == engine.index_version
    return {"file": str(caching.LABELS_FILE.relative_to(caching.config.ROOT_DIR)).replace("\\", "/"),
            "exists": bool(labels), "fresh": fresh, "labels_version": labels and labels.get("index_version"),
            "index_version": engine.index_version, "rule": labels["rule"] if labels else None,
            "source": "golden_labels.json" if fresh else "computed (evidence match)"}


def relevant_ids(engine, question):
    if question["id"] not in _relevant_cache:
        labels = caching.load_labels()
        if labels and labels.get("index_version") == engine.index_version and question["id"] in labels["labels"]:
            ids = set(labels["labels"][question["id"]]["relevant_chunk_ids"])
        else:                                   # labels missing or made from another chunk set: same rule, live
            evidence = normalize(question.get("evidence") or "")
            ids = {cid for cid in engine.ids if evidence and evidence in normalize(engine.chunk(cid)["text"])}
        _relevant_cache[question["id"]] = ids
    return _relevant_cache[question["id"]]


def ranked_list(engine, question, cfg, persona):
    """The full ranking this pipeline produces for one question (rerank re-orders the whole pool)."""
    tracer = Tracer(llm_cache=cfg["llm_cache"])
    queries, where, used = query.transform(engine, tracer, question, [], cfg)
    candidates, scores, _ = retrieve.retrieve(engine, tracer, queries, user_for(persona), cfg, where)
    ordered = rerank.select(engine, tracer, used, candidates, scores, {**cfg, "top_k": len(candidates)})
    llm_calls = sum(s.get("llm_calls", 0) for s in tracer.steps)
    return [cid for cid, _ in ordered], llm_calls


def score(engine, ranked, question, k, depth=RANK_DEPTH):
    top = ranked[:k]
    rel = relevant_ids(engine, question)
    paths = {engine.meta(cid).get("path") for cid in top}
    context = normalize(" ".join(engine.chunk(cid)["text"] for cid in top))
    first = next((n for n, cid in enumerate(ranked[:depth], 1) if cid in rel), None)
    dcg = sum(1 / np.log2(n + 1) for n, cid in enumerate(top, 1) if cid in rel)
    ideal = sum(1 / np.log2(n + 1) for n in range(1, min(len(rel), k) + 1))
    found = sum(cid in rel for cid in top)
    return {"source": question["evidence_path"] in paths,
            "evidence": normalize(question["evidence"]) in context,
            "hit": found > 0,
            "precision": found / k,
            "recall": found / len(rel) if rel else 0.0,
            "mrr": 1 / first if first else 0.0,
            "ndcg": float(dcg / ideal) if ideal else 0.0,
            "first_relevant_rank": first,
            "relevant_in_corpus": len(rel)}


def question_metrics(engine, question, ranked, k, depth=RANK_DEPTH, answer=None, citation_check=None):
    """Everything the metrics map draws: the ranked top-k vs the labelled relevant chunks, and each metric's inputs."""
    if not question.get("evidence"):
        return {"id": question["id"], "question": question["question"], "unanswerable": True, "k": k,
                "reference_answer": question.get("answer", ""), "answer": answer,
                "refused": bool(answer) and answer.startswith("I don't have enough information")}
    rel = relevant_ids(engine, question)
    s = score(engine, ranked, question, k, depth)
    rows = [{**engine.describe(cid, 90), "rank": n, "relevant": cid in rel, "gain": round(1 / np.log2(n + 1), 4),
             "from_evidence_file": engine.meta(cid).get("path") == question["evidence_path"]}
            for n, cid in enumerate(ranked[:k], 1)]
    position = {cid: n for n, cid in enumerate(ranked[:depth], 1)}
    relevant = sorted(({**engine.describe(cid, 90), "found_at": position.get(cid)} for cid in rel),
                      key=lambda r: (r["found_at"] is None, r["found_at"] or 0))
    ideal = [round(1 / np.log2(n + 1), 4) for n in range(1, min(len(rel), k) + 1)]
    return {"id": question["id"], "question": question["question"], "eval_type": question["eval_type"], "k": k,
            "depth": depth, "ranked": rows, "relevant": relevant, "ideal_gains": ideal,
            "evidence": question["evidence"], "evidence_path": question["evidence_path"],
            "reference_answer": question.get("answer", ""), "answer": answer, "citation_check": citation_check,
            "metrics": {key: s[key] for key in ("hit", "precision", "recall", "mrr", "ndcg", "evidence", "source",
                                               "first_relevant_rank", "relevant_in_corpus")},
            "labels": labels_status(engine)}


def summarize(rows, k):
    n = len(rows) or 1
    return {"questions": len(rows), "k": k,
            "source@k": sum(r["source"] for r in rows), "evidence@k": sum(r["evidence"] for r in rows),
            "hit@k": round(sum(r["hit"] for r in rows) / n, 3),
            "precision@k": round(sum(r["precision"] for r in rows) / n, 3),
            "recall@k": round(sum(r["recall"] for r in rows) / n, 3),
            "MRR": round(sum(r["mrr"] for r in rows) / n, 3),
            "NDCG@k": round(sum(r["ndcg"] for r in rows) / n, 3),
            "llm_calls": sum(r["llm_calls"] for r in rows),
            "seconds": round(sum(r["ms"] for r in rows) / 1000, 1)}


def run(config, persona="root", name="", ids=None, group_id=None, pipeline_id=None, pipeline_name=None):
    """Generator of events: one 'row' per question, then 'done' with the saved run."""
    engine = get_engine()
    cfg = PipelineConfig(**(config or {})).model_dump()
    k = cfg["top_k"]
    questions = [q for q in golden_questions() if not ids or q["id"] in ids]
    rows = []
    yield {"type": "start", "questions": len(questions), "k": k}
    for q in questions:
        start = time.perf_counter()
        try:
            ranked, calls = ranked_list(engine, q["question"], cfg, persona)
            row = {"id": q["id"], "question": q["question"], "eval_type": q["eval_type"],
                   **score(engine, ranked, q, k), "llm_calls": calls,
                   "top": [engine.describe(cid, 60) for cid in ranked[:k]], "error": None,
                   "map": question_metrics(engine, q, ranked, k)}
        except Exception as exc:                               # e.g. Gemini quota during a query rewrite
            row = {"id": q["id"], "question": q["question"], "eval_type": q["eval_type"], "source": False,
                   "evidence": False, "hit": False, "precision": 0.0, "recall": 0.0, "mrr": 0.0, "ndcg": 0.0,
                   "first_relevant_rank": None, "relevant_in_corpus": 0, "llm_calls": 0, "top": [],
                   "error": f"{type(exc).__name__}: {exc}"[:300]}
        row["ms"] = round((time.perf_counter() - start) * 1000)
        rows.append(row)
        yield {"type": "row", "row": row}
    summary = summarize(rows, k)
    run_id = store.save_run(name or "untitled", persona, cfg, summary, rows)
    saved = store.save_board_run(kind="golden", group_id=group_id or run_id, pipeline_id=pipeline_id,
                                 pipeline_name=pipeline_name or name or "untitled", persona=persona, question=None,
                                 config=cfg, result={"summary": summary, "rows": rows}, rid=run_id)
    yield {"type": "done", "run": {"id": run_id, "name": name or "untitled", "persona": persona,
                                   "config": cfg, "summary": summary, "rows": rows},
           "saved": {k: v for k, v in saved.items() if k != "result"}}
