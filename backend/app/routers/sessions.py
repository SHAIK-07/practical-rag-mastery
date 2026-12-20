"""Sessions: metadata in app.sqlite, conversation + traces in the LangGraph checkpoint (thread_id = session id)."""
from typing import Optional

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from .. import store
from ..personas import PERSONAS
from ..pipeline.config import PRESETS, PipelineConfig

router = APIRouter(prefix="/api/sessions", tags=["sessions"])


class SessionIn(BaseModel):
    title: Optional[str] = None
    persona: str = "asha"
    preset: str = "hybrid"
    config: Optional[dict] = None


class SessionPatch(BaseModel):
    title: Optional[str] = None
    persona: Optional[str] = None
    preset: Optional[str] = None
    config: Optional[dict] = None


def _check_persona(persona):
    if persona is not None and persona not in PERSONAS:
        raise HTTPException(400, f"unknown persona {persona}")


def thread(sid):
    return {"configurable": {"thread_id": sid}}


def pending_interrupt(snapshot):
    """The question the graph is paused on, if any."""
    for task in snapshot.tasks or []:
        for intr in getattr(task, "interrupts", ()) or ():
            value = intr.value if isinstance(intr.value, dict) else {"question": str(intr.value)}
            return value
    return None


async def history(graph, sid):
    snapshot = await graph.aget_state(thread(sid))
    values = snapshot.values or {}
    steps = values.get("steps", [])
    turns = []
    for t in values.get("turns", []):
        turns.append({**t, "steps": [s for s in steps if s.get("turn") == t["turn"]]})
    pending = None
    question = pending_interrupt(snapshot)
    if question:
        current = values.get("turn")
        pending = {"turn": current, "question": values.get("question"), "ask": question.get("question"),
                   "steps": [s for s in steps if s.get("turn") == current]}
    return {"turns": turns, "pending": pending}


@router.get("")
def list_sessions():
    return store.list_sessions()


@router.post("")
def create_session(body: SessionIn):
    _check_persona(body.persona)
    config = PipelineConfig(**(body.config or PRESETS.get(body.preset, PRESETS["hybrid"])["config"])).model_dump()
    title = body.title or f"Session {len(store.list_sessions()) + 1}"
    return store.create_session(title, body.persona, body.preset, config)


@router.get("/{sid}")
async def get_session(sid: str, request: Request):
    session = store.get_session(sid)
    if not session:
        raise HTTPException(404, "no such session")
    return {**session, **(await history(request.app.state.graph, sid))}


@router.patch("/{sid}")
def update_session(sid: str, body: SessionPatch):
    if not store.get_session(sid):
        raise HTTPException(404, "no such session")
    _check_persona(body.persona)
    config = PipelineConfig(**body.config).model_dump() if body.config is not None else None
    return store.update_session(sid, title=body.title, persona=body.persona, preset=body.preset, config=config)


@router.delete("/{sid}")
async def delete_session(sid: str, request: Request):
    store.delete_session(sid)
    await request.app.state.checkpointer.adelete_thread(sid)
    return {"deleted": sid}
