"""Experiments: the pipeline board.
- POST /run      one question through the board's pipeline (full LangGraph run, streamed like chat, not saved as a session);
                 for a golden question a final `metrics` event compares the retrieved top-k with the labelled chunks
- POST /resume   continue a board run that paused to ask for the salary
- POST ""        score retrieval on the golden questions (streamed per question), save the run
Every finished run (question or golden) is saved into the run history (store.runs, routers/runs.py) with the
pipeline name and a snapshot of its config; runs launched together share a `group_id`. A question run ends with a
`saved` event, a golden run's `done` event carries `saved`.
"""
import asyncio
import json
import uuid
from typing import Optional

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import StreamingResponse
from langgraph.types import Command
from pydantic import BaseModel

from .. import store
from ..engine import get_engine
from ..personas import PERSONAS
from ..pipeline import runner
from ..pipeline.config import PipelineConfig
from .chat import pending_interrupt, run_graph, sse

router = APIRouter(prefix="/api/experiments", tags=["experiments"])


class RunMeta(BaseModel):
    pipeline_id: Optional[str] = None
    pipeline_name: Optional[str] = None
    group_id: Optional[str] = None


class ExperimentIn(RunMeta):
    name: str = ""
    persona: str = "root"            # admin sees everything, like notebooks 03 and 06
    config: dict
    ids: Optional[list[str]] = None


def _events(body):
    try:
        for event in runner.run(body.config, body.persona, body.name, body.ids, group_id=body.group_id,
                                pipeline_id=body.pipeline_id, pipeline_name=body.pipeline_name):
            yield sse(event)
    except Exception as exc:
        yield sse({"type": "error", "message": f"{type(exc).__name__}: {exc}"[:600]})


@router.post("")
def run_experiment(body: ExperimentIn):
    if body.persona not in PERSONAS:
        raise HTTPException(400, f"unknown persona {body.persona}")
    # a sync generator: Starlette runs it in a worker thread, so the event loop stays free
    return StreamingResponse(_events(body), media_type="text/event-stream", headers={"Cache-Control": "no-cache"})


class BoardRun(RunMeta):
    question: str
    persona: str = "asha"
    config: dict


class BoardResume(RunMeta):
    thread_id: str
    message: str


def golden_metrics(values):
    """Metrics for a finished board run whose question is in the golden set (None otherwise)."""
    q = runner.golden_for(values.get("question"))
    if not q:
        return None
    cfg = PipelineConfig(**(values.get("config") or {})).model_dump()
    from_cache = bool(values.get("cache_hit"))
    ranked = [c["id"] for c in values.get("citations", [])] if from_cache else values.get("retrieved") or []
    turn = values.get("turn")
    gen = [s for s in values.get("steps", []) if s.get("turn") == turn and s.get("kind") == "generate"]
    check = gen[-1]["data"].get("citation_check") if gen else None
    out = runner.question_metrics(get_engine(), q, ranked, cfg["top_k"], depth=cfg["top_k"],
                                  answer=values.get("answer"), citation_check=check)
    return {**out, "from_cache": from_cache, "route": values.get("route")}


def save_question_run(values, meta, error, metrics):
    """The finished board run as a history entry: the answer, this turn's trace, the final top-k and its metrics."""
    turn = values.get("turn")
    summary = next((t for t in reversed(values.get("turns", [])) if t.get("turn") == turn), None)
    cfg = PipelineConfig(**(values.get("config") or {})).model_dump()
    from_cache = bool(values.get("cache_hit"))
    ids = [c["id"] for c in values.get("citations", [])] if from_cache else values.get("retrieved") or []
    steps = [s for s in values.get("steps", []) if s.get("turn") == turn]
    engine = get_engine()
    result = {"answer": (summary or {}).get("answer", ""), "citations": (summary or {}).get("citations", []),
              "steps": steps, "top": [engine.describe(cid, 160) for cid in ids[:cfg["top_k"]]], "metrics": metrics,
              "llm_calls": (summary or {}).get("llm_calls", sum(s.get("llm_calls", 0) for s in steps)),
              "ms": (summary or {}).get("ms", 0), "route": values.get("route"),
              "error": error or (None if summary else "the run stopped before it finished")}
    run = store.save_board_run(kind="question", group_id=meta.group_id or uuid.uuid4().hex[:12],
                               pipeline_id=meta.pipeline_id, pipeline_name=meta.pipeline_name or "Untitled",
                               persona=values.get("persona"), question=values.get("question"), config=cfg, result=result)
    return {k: v for k, v in run.items() if k != "result"}


async def _board_events(graph, payload, thread_id, meta):
    yield sse({"type": "thread", "thread_id": thread_id})
    config = {"configurable": {"thread_id": thread_id}}
    error = None
    async for chunk in run_graph(graph, payload, config):
        if chunk.startswith('data: {"type": "error"'):
            error = json.loads(chunk[6:])["message"]
        yield chunk
    try:
        state = await graph.aget_state(config)
    except Exception:                                   # nothing to report or save
        return
    if pending_interrupt(state) and not error:          # paused for a reply: saved when /resume finishes
        return
    metrics = None
    if not error:
        try:
            metrics = await asyncio.to_thread(golden_metrics, state.values)
            if metrics:
                yield sse({"type": "metrics", "metrics": metrics})
        except Exception as exc:                        # metrics are extra: never break the run for them
            yield sse({"type": "metrics_error", "message": f"{type(exc).__name__}: {exc}"[:300]})
    try:
        run = await asyncio.to_thread(save_question_run, state.values, meta, error, metrics)
        yield sse({"type": "saved", "run": run})
    except Exception as exc:
        yield sse({"type": "saved_error", "message": f"{type(exc).__name__}: {exc}"[:300]})


@router.post("/run")
async def run_question(body: BoardRun, request: Request):
    if body.persona not in PERSONAS:
        raise HTTPException(400, f"unknown persona {body.persona}")
    if not body.question.strip():
        raise HTTPException(400, "empty question")
    payload = {"question": body.question.strip(), "persona": body.persona,
               "config": PipelineConfig(**body.config).model_dump()}
    thread_id = "board-" + uuid.uuid4().hex[:10]
    return StreamingResponse(_board_events(request.app.state.canvas_graph, payload, thread_id, body),
                             media_type="text/event-stream", headers={"Cache-Control": "no-cache"})


@router.post("/resume")
async def resume_question(body: BoardResume, request: Request):
    return StreamingResponse(_board_events(request.app.state.canvas_graph, Command(resume=body.message.strip()), body.thread_id, body),
                             media_type="text/event-stream", headers={"Cache-Control": "no-cache"})


@router.get("")
def list_runs():
    return store.list_runs()


@router.delete("/{rid}")
def delete_run(rid: str):
    store.delete_run(rid)
    return {"deleted": rid}
