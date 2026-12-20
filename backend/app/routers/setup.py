"""Home tab: is everything in place? Each check reads files on disk (or the loaded engine) and says how to fix it.
Never returns a key, only whether one is present. The key test asks Google for the model's details: a metadata
request, not a generation, so it costs no tokens and is not counted as an LLM call."""
import asyncio
import json
import platform

from fastapi import APIRouter, HTTPException
from tax_rag import config as rag_config

from .. import keys, store
from ..engine import STEPS, engine_or_none, not_ready_info, retry_engine
from ..pipeline import runner
from .. import settings
from ..settings import APP_DATA, DAILY_LLM_LIMIT, DATA_RAW, GOLDEN_FILE, LLM_MODEL

router = APIRouter(prefix="/api/setup", tags=["setup"])
ROOT = rag_config.ROOT_DIR
NB = "cd notebooks; ..\\.venv\\Scripts\\jupyter nbconvert --to notebook --execute --inplace --ExecutePreprocessor.timeout=-1 "


def _check(id, label, status, detail, fix=None, required=True, link=None):
    return {"id": id, "label": label, "status": status, "detail": detail, "fix": fix, "required": required, "link": link}


def _lines(path):
    with open(path, encoding="utf-8") as f:
        return sum(1 for line in f if line.strip())


@router.get("")
def setup(retry: bool = False):
    engine = retry_engine() if retry else engine_or_none()
    info = not_ready_info()
    checks = [_check("backend", "Backend running", "ok", f"Python {platform.python_version()}", ".\\scripts\\dev.ps1")]
    if engine is not None:
        checks.append(_check("kb", "Knowledge base loaded", "ok",
                             f"{len(engine.ids):,} chunks, vectors, BM25 and the reranker loaded in {engine.load_seconds}s."))
    else:
        detail = str(info["detail"]) if info else "Not loaded."
        nb_steps: list[dict] = list(info["steps"]) if info else []
        checks.append(_check("kb", "Knowledge base loaded", "missing", detail + " Chat, Experiments, Data and the LIVE labs need it.",
                             "\n".join(str(step["command"]) for step in nb_steps) or None))

    k = keys.key_status()
    if k["loaded"] and not k["restart_needed"]:
        checks.append(_check("key", "Gemini API key", "ok", f"Loaded from {k['from']}. Press Test key to ask Google whether it is accepted.",
                             link="https://aistudio.google.com/apikey"))
    elif k["restart_needed"]:
        checks.append(_check("key", "Gemini API key", "warn",
                             "The key in .env is not the one this backend started with: restart the backend to use it.",
                             "# stop the backend window (Ctrl+C), then:\n.\\scripts\\dev.ps1"))
    else:
        steps = ("copy .env.example .env" if not k["env_file"] else "# .env exists: open it") + \
                "\n# then put your key on this line (no quotes, no spaces):\nGOOGLE_API_KEY=AIza...\n# and restart the backend"
        checks.append(_check("key", "Gemini API key", "missing",
                             "Not set. Answers need it (free key from Google AI Studio). Data, Guide and retrieval-only "
                             "runs on the Experiments board work without it.", steps, link="https://aistudio.google.com/apikey"))

    llm = settings.llm_settings()
    where = "set in .env" if llm["from_env"] else "defaults; .env can change them"
    if llm["changed"]:
        checks.append(_check("model", "Gemini model and limits", "warn",
                             f"Running {llm['model']} ({llm['requests_per_minute']}/min, {llm['daily_limit']}/day), but .env now changes "
                             f"{', '.join(llm['changed'])}: restart the backend to use it.",
                             "# stop the backend window (Ctrl+C), then:\n.\\scripts\\dev.ps1", required=False))
    else:
        bad = f" Ignored {', '.join(llm['invalid'])} in .env: it must be a whole number above 0." if llm["invalid"] else ""
        checks.append(_check("model", "Gemini model and limits", "warn" if bad else "ok",
                             f"{llm['model']}, at most {llm['requests_per_minute']} requests a minute and {llm['daily_limit']} a day ({where})." + bad,
                             "# optional lines in .env (restart the backend after changing them):\n"
                             f"GEMINI_MODEL={llm['model']}\nGEMINI_REQUESTS_PER_MINUTE={llm['requests_per_minute']}\nGEMINI_DAILY_LIMIT={llm['daily_limit']}",
                             required=False, link="https://ai.google.dev/gemini-api/docs/rate-limits"))

    index_file = DATA_RAW / "corpus_index.json"
    docs = len(json.loads(index_file.read_text(encoding="utf-8"))) if index_file.exists() else 0
    golden = len(json.loads(GOLDEN_FILE.read_text(encoding="utf-8"))) if GOLDEN_FILE.exists() else 0
    if docs and golden:
        itrs = len(list((DATA_RAW / "private_itrs").glob("*.pdf")))
        checks.append(_check("data", "Official data (notebook 00)", "ok",
                             f"{docs} public/CA documents in data/raw, {itrs} synthetic private ITRs, {golden} golden questions."))
    else:
        checks.append(_check("data", "Official data (notebook 00)", "missing",
                             "data/raw is empty: notebook 00 downloads the official pages, PDFs and the Act (several minutes the first time).",
                             STEPS["data"]["command"]))

    chunks = _lines(rag_config.CHUNKS_FILE) if rag_config.CHUNKS_FILE.exists() else 0
    checks.append(_check("chunks", "Chunks (notebook 02)", "ok" if chunks else "missing",
                         f"{chunks:,} chunks in data/chunks/chunks.jsonl." if chunks else "data/chunks/chunks.jsonl is missing.",
                         None if chunks else STEPS["chunks"]["command"]))
    index_on_disk = (rag_config.CHROMA_DIR / "chroma.sqlite3").exists()
    checks.append(_check("index", "Vector index (notebook 03)", "ok" if index_on_disk else "missing",
                         (f"{len(engine.ids):,} vectors in data/chroma_tax, embedded locally with {engine.embed_model} (no API calls)."
                          if engine else "data/chroma_tax exists.") if index_on_disk else
                         "data/chroma_tax is missing: notebook 03 embeds every chunk on your CPU (about 6 minutes, no API calls).",
                         STEPS["index"]["command"]))

    reranker = rag_config.MODELS_DIR / rag_config.RERANK_MODEL
    checks.append(_check("reranker", "Reranker model", "ok" if reranker.exists() else "optional",
                         f"FlashRank {rag_config.RERANK_MODEL} in data/models." if reranker.exists()
                         else "Downloads by itself (~30 MB) when the knowledge base first loads.", required=False))

    used = store.llm_calls_today()
    checks.append(_check("quota", "Gemini calls today", "ok" if used < DAILY_LLM_LIMIT * 0.9 else "warn",
                         f"{used} of {DAILY_LLM_LIMIT} free-tier requests used by this app (resets at midnight Pacific, about 13:30 IST). "
                         "Embeddings and reranking are local and never count.", required=False))

    scorecard = ROOT / "data" / "eval" / "scorecard_06.json"
    checks.append(_check("scorecard", "Evaluation scorecard (notebook 06)", "ok" if scorecard.exists() else "optional",
                         "RAGAS scorecard for the Guide tab." if scorecard.exists() else "Optional: the Guide's scorecard lab needs it (uses ~100 Gemini calls).",
                         None if scorecard.exists() else NB + "06_rag_evaluation.ipynb", required=False))

    manifest = (ROOT / "data" / "cache" / "manifest.json").exists()
    fresh = bool(engine) and manifest and runner.labels_status(engine)["fresh"]
    checks.append(_check("hashes", "Hashes, caches and golden labels (notebook 10)", "ok" if fresh else "optional",
                         "Manifest, embedding cache and golden labels match the index." if fresh else
                         "Optional: without them the Data tab works the labels out live.",
                         None if fresh or not engine else ".\\.venv\\Scripts\\python scripts/reindex.py", required=False))

    lab = next(APP_DATA.glob(f"index_lab_*_{engine.index_version}.pkl"), None) if engine else None
    checks.append(_check("index_lab", "Index lab (Data tab)", "ok" if lab else "optional",
                         "Flat, IVF, PQ and the HNSW drawing are saved and load in under a second." if lab else
                         "Builds by itself in the background (~20 s, once per index version).", required=False))

    ls = keys.langsmith_status()
    checks.append(_check("langsmith", "LangSmith tracing", "ok" if ls["key"] and ls["tracing"] else "optional",
                         f"Tracing to project {ls['project'] or 'default'}." if ls["key"] and ls["tracing"] else
                         "Optional: set LANGCHAIN_API_KEY and LANGCHAIN_TRACING_V2=True in .env to see every run in LangSmith.",
                         required=False, link="https://smith.langchain.com"))

    return {"ready": all(c["status"] == "ok" for c in checks if c["required"]),
            "kb_ready": engine is not None, "not_ready": info,
            "llm_ready": keys.KEY_AT_START and not k["restart_needed"],
            "checks": checks,
            "counts": {"documents": docs, "chunks": len(engine.ids) if engine else chunks,
                       "notebooks": len(list((ROOT / "notebooks").glob("[0-9][0-9]_*.ipynb"))), "golden": golden,
                       "act_sections": engine.ref_graph.number_of_nodes() if engine else 0},
            "models": {"llm": LLM_MODEL, "embed": rag_config.EMBED_MODEL, "rerank": rag_config.RERANK_MODEL,
                       "llm_rpm": settings.LLM_REQUESTS_PER_MINUTE, "daily_limit": DAILY_LLM_LIMIT}}


@router.post("/test-key")
async def test_key():
    key = keys.process_key()
    if not key:
        raise HTTPException(400, keys.MISSING_MESSAGE)

    def ask():
        from google import genai
        client = genai.Client(api_key=key)            # keep a reference: a dropped client closes before the request
        try:
            model = client.models.get(model=LLM_MODEL)
        finally:
            client.close()
        return {"ok": True, "model": model.name, "display_name": model.display_name,
                "input_token_limit": model.input_token_limit,
                "note": "Google accepted the key and the model is available. Metadata only: no tokens, not an LLM call."}

    try:
        return await asyncio.to_thread(ask)
    except Exception as exc:                       # never echo the key, even if an error message contains it
        return {"ok": False, "message": str(exc).replace(key, "***")[:400]}
