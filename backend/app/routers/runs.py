"""Experiment board history: named pipelines and every saved run (question runs and golden-set runs).
- /api/pipelines   the pipelines the board edits, one per tab (name, board layout, compiled config)
- /api/runs        every board run; the list is light (no trace or rows), /api/runs/{id} has the full result
Runs are saved by routers/experiments.py when they finish, with a snapshot of the config they ran."""
from typing import Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from .. import store
from ..pipeline.config import PipelineConfig

router = APIRouter(tags=["runs"])


class PipelineIn(BaseModel):
    name: str = "Untitled pipeline"
    board: dict = {}
    config: dict = {}


class PipelinePatch(BaseModel):
    name: Optional[str] = None
    board: Optional[dict] = None
    config: Optional[dict] = None


@router.get("/api/pipelines")
def list_pipelines():
    return store.list_pipelines()


@router.post("/api/pipelines")
def create_pipeline(body: PipelineIn):
    return store.create_pipeline(body.name.strip() or "Untitled pipeline", body.board,
                                 PipelineConfig(**body.config).model_dump())


@router.patch("/api/pipelines/{pid}")
def update_pipeline(pid: str, body: PipelinePatch):
    if not store.get_pipeline(pid):
        raise HTTPException(404, "no such pipeline")
    config = PipelineConfig(**body.config).model_dump() if body.config is not None else None
    name = body.name.strip() if body.name is not None and body.name.strip() else None
    return store.update_pipeline(pid, name=name, board=body.board, config=config)


@router.delete("/api/pipelines/{pid}")
def delete_pipeline(pid: str):
    store.delete_pipeline(pid)                     # its runs keep their own name and config snapshot
    return {"deleted": pid}


@router.get("/api/runs")
def list_runs():
    return store.list_board_runs()


@router.get("/api/runs/{rid}")
def get_run(rid: str):
    run = store.get_board_run(rid)
    if not run:
        raise HTTPException(404, "no such run")
    return run


@router.delete("/api/runs")
def clear_runs():
    return {"deleted": store.clear_board_runs()}


@router.delete("/api/runs/group/{group_id}")
def delete_group(group_id: str):
    return {"deleted": store.delete_run_group(group_id)}


@router.delete("/api/runs/{rid}")
def delete_run(rid: str):
    store.delete_board_run(rid)
    return {"deleted": rid}
