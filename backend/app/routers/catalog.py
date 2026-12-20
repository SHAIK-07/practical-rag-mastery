"""Read-only lists for the UI: strategies, presets, personas, usage, golden questions, study guides."""
import json

from fastapi import APIRouter, HTTPException
from tax_rag import config as rag_config

from .. import keys, store
from ..engine import engine_or_none, not_ready_info
from ..personas import persona_list
from ..pipeline.config import PRESETS, catalog
from ..settings import DAILY_LLM_LIMIT, DOCS_DIR, GOLDEN_FILE, LLM_MODEL, LLM_REQUESTS_PER_MINUTE, quota_day

router = APIRouter(prefix="/api", tags=["catalog"])


@router.get("/health")
def health():
    """Always answers while the server runs. ready=False (first run, no data) comes with what to do."""
    engine = engine_or_none()
    if engine is None:
        return {"ok": True, "ready": False, "not_ready": not_ready_info(), "chunks": 0, "load_seconds": 0,
                "embed_model": rag_config.EMBED_MODEL, "rerank_model": rag_config.RERANK_MODEL,
                "llm_model": LLM_MODEL, "llm_rpm": LLM_REQUESTS_PER_MINUTE, "act_sections_in_graph": 0, "llm_ready": keys.KEY_AT_START}
    return {"ok": True, "ready": True, "chunks": len(engine.ids), "embed_model": engine.embed_model,
            "rerank_model": engine.rerank_model, "llm_model": engine.llm_model, "load_seconds": engine.load_seconds,
            "act_sections_in_graph": engine.ref_graph.number_of_nodes(), "llm_ready": keys.KEY_AT_START,
            "llm_rpm": LLM_REQUESTS_PER_MINUTE}


@router.get("/strategies")
def strategies():
    return catalog()


@router.get("/presets")
def presets():
    return [{"id": key, **value} for key, value in PRESETS.items()]


@router.get("/personas")
def personas():
    return persona_list()


@router.get("/usage")
def usage():
    return {"calls_today": store.llm_calls_today(), "limit": DAILY_LLM_LIMIT, "quota_day": quota_day(),
            "note": "Counts calls made by this app only. The free tier resets at midnight Pacific (~13:30 IST)."}


@router.get("/golden")
def golden():
    if not GOLDEN_FILE.exists():                   # first run: notebook 00 writes it
        return []
    return [{k: q[k] for k in ("id", "question", "eval_type", "required_access", "owner_id")}
            for q in json.loads(GOLDEN_FILE.read_text(encoding="utf-8"))]


@router.get("/guides/{name}")
def guide(name: str):
    """A docs/concepts study guide as markdown, so the UI can show it next to the strategy."""
    allowed = {p.stem: p for p in DOCS_DIR.glob("*.md")}
    if name not in allowed:
        raise HTTPException(404, f"no guide named {name}")
    return {"name": name, "markdown": allowed[name].read_text(encoding="utf-8")}
