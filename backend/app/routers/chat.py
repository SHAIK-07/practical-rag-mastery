"""Chat as Server-Sent Events. Every event is one JSON object:
step (a trace card) · citations · answer_reset · token · interrupt (graph paused, waiting for the user) · done · error
"""
import json
import logging

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import StreamingResponse
from langgraph.types import Command
from pydantic import BaseModel

from .. import store
from .sessions import pending_interrupt, thread

router = APIRouter(prefix="/api/sessions", tags=["chat"])
log = logging.getLogger("rag.chat")


class ChatIn(BaseModel):
    message: str


def sse(event):
    return f"data: {json.dumps(event, ensure_ascii=False, default=str)}\n\n"


async def run_graph(graph, payload, config):
    try:
        async for mode, chunk in graph.astream(payload, config, stream_mode=["custom", "updates"]):
            if mode == "custom":
                yield sse(chunk)
            elif mode == "updates" and "__interrupt__" in chunk:
                intr = chunk["__interrupt__"][0]
                value = intr.value if isinstance(intr.value, dict) else {"question": str(intr.value)}
                yield sse({"type": "interrupt", "question": value.get("question"),
                           "llm_calls_today": store.llm_calls_today()})
    except Exception as exc:                       # quota (429), network, bad config...
        log.exception("graph run failed")
        message = str(exc)
        if "429" in message or "RESOURCE_EXHAUSTED" in message:
            message = "Gemini quota exhausted (free tier: 500 requests/day, resets ~13:30 IST). " + message[:200]
        yield sse({"type": "error", "message": message[:600]})


def _stream(generator):
    return StreamingResponse(generator, media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@router.post("/{sid}/chat")
async def chat(sid: str, body: ChatIn, request: Request):
    session = store.get_session(sid)
    if not session:
        raise HTTPException(404, "no such session")
    if not body.message.strip():
        raise HTTPException(400, "empty message")
    graph, config = request.app.state.graph, thread(sid)
    snapshot = await graph.aget_state(config)
    if pending_interrupt(snapshot):                # the graph is waiting: treat the message as the reply
        payload = Command(resume=body.message.strip())
    else:
        payload = {"question": body.message.strip(), "persona": session["persona"], "config": session["config"]}
        if not (snapshot.values or {}).get("turns"):
            store.update_session(sid, title=body.message.strip()[:60])     # name new sessions after their first question
    store.update_session(sid)                      # bump updated_at so the session moves to the top
    return _stream(run_graph(graph, payload, config))


@router.post("/{sid}/resume")
async def resume(sid: str, body: ChatIn, request: Request):
    if not store.get_session(sid):
        raise HTTPException(404, "no such session")
    graph, config = request.app.state.graph, thread(sid)
    if not pending_interrupt(await graph.aget_state(config)):
        raise HTTPException(409, "this session is not waiting for a reply")
    return _stream(run_graph(graph, Command(resume=body.message.strip()), config))
