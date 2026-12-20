"""FastAPI entry point.  Run from the repo root:
    .\\.venv\\Scripts\\uvicorn backend.app.main:app --port 8000
"""
import asyncio
import logging
import os
import threading
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.checkpoint.sqlite.aio import AsyncSqliteSaver

from .engine import NotReady, get_engine
from .indexes import get_lab
from .pipeline.graph import build_graph
from . import store
from .routers import catalog, chat, chunks, data, experiments, lab, runs, sessions, setup
from .settings import CHECKPOINT_DB

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
for noisy in ("httpx", "httpx2", "google_genai.models", "google_genai._api_client"):
    logging.getLogger(noisy).setLevel(logging.WARNING)


@asynccontextmanager
async def lifespan(app: FastAPI):
    moved = store.migrate_experiment_runs()           # golden runs saved before named pipelines existed
    if moved:
        logging.getLogger("rag").info("copied %d old experiment runs into the run history", moved)
    try:
        engine = await asyncio.to_thread(get_engine)  # chunks, Chroma, BM25, reranker, Act graph (~10 s)
        logging.getLogger("rag").info("engine ready in %ss: %d chunks", engine.load_seconds, len(engine.ids))
        if os.environ.get("RAG_WARM_INDEX_LAB", "1") != "0":
            # the Data tab's index lab: loaded from data/app (or built once, ~20 s) in the background
            threading.Thread(target=get_lab, args=(engine,), daemon=True, name="index-lab").start()
    except NotReady as exc:                            # first run: no data yet. Start anyway; Home says what to run
        logging.getLogger("rag").warning("starting without a knowledge base: %s", exc.detail)
    async with AsyncSqliteSaver.from_conn_string(str(CHECKPOINT_DB)) as saver:
        app.state.checkpointer = saver
        app.state.graph = build_graph(saver)
        app.state.canvas_graph = build_graph(InMemorySaver())     # experiment-board runs: not saved as sessions
        yield


app = FastAPI(title="TaxLens", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
                   allow_methods=["*"], allow_headers=["*"])
for module in (catalog, sessions, chat, chunks, experiments, runs, lab, data, setup):
    app.include_router(module.router)


@app.exception_handler(NotReady)
async def not_ready(_request: Request, exc: NotReady):
    """Any endpoint that needs the knowledge base, before it exists: say which notebook to run."""
    return JSONResponse(status_code=503, content=exc.to_dict())
