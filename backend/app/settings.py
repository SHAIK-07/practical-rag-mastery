"""Paths and limits for the app. Pipeline paths and model names come from tax_rag.config (notebook 09)."""
import datetime as dt
import os
from pathlib import Path

from dotenv import dotenv_values
from tax_rag import config as rag_config

from . import ROOT_DIR

# RAG_APP_DATA lets tests use a throwaway folder instead of data/app
APP_DATA = Path(os.environ.get("RAG_APP_DATA") or ROOT_DIR / "data" / "app")
APP_DB = APP_DATA / "app.sqlite"                  # sessions, experiment runs, LLM usage
CHECKPOINT_DB = APP_DATA / "checkpoints.sqlite"   # LangGraph state, one thread per session
CACHE_DB = APP_DATA / "cache.sqlite"              # app caches: query vectors, retrieval, LLM, semantic (notebook 10)
GOLDEN_FILE = ROOT_DIR / "data" / "eval" / "golden_qa.json"
DATA_RAW = ROOT_DIR / "data" / "raw"
DOCS_DIR = ROOT_DIR / "docs" / "concepts"          # strategy cards link to the study guides

# The Gemini model and its limits. Defaults are notebook 09's; .env can change them (read at start: restart to apply).
LLM_DEFAULTS: dict[str, str | int] = {"GEMINI_MODEL": rag_config.LLM_MODEL,
                "GEMINI_REQUESTS_PER_MINUTE": rag_config.LLM_REQUESTS_PER_MINUTE,
                "GEMINI_DAILY_LIMIT": 500}           # Gemini free tier for gemini-3.5-flash-lite, per Google project
BAD_LLM_SETTINGS: list[str] = []                   # names whose .env value was not usable (the default is used instead)


def _setting(name, values=os.environ):
    default = LLM_DEFAULTS[name]
    raw = (values.get(name) or "").strip()
    if not raw:
        return default
    if isinstance(default, str):
        return raw
    try:
        value = int(raw)
        if value > 0:
            return value
    except ValueError:
        pass
    if values is os.environ:
        BAD_LLM_SETTINGS.append(name)
    return default


LLM_MODEL = str(_setting("GEMINI_MODEL"))
LLM_REQUESTS_PER_MINUTE = int(_setting("GEMINI_REQUESTS_PER_MINUTE"))
DAILY_LLM_LIMIT = int(_setting("GEMINI_DAILY_LIMIT"))


def llm_settings():
    """What the running backend uses, where each value came from, and whether .env now says something else."""
    env_file = ROOT_DIR / ".env"
    in_file = dotenv_values(env_file) if env_file.exists() else {}
    running = {"GEMINI_MODEL": LLM_MODEL, "GEMINI_REQUESTS_PER_MINUTE": LLM_REQUESTS_PER_MINUTE, "GEMINI_DAILY_LIMIT": DAILY_LLM_LIMIT}
    return {"model": LLM_MODEL, "requests_per_minute": LLM_REQUESTS_PER_MINUTE, "daily_limit": DAILY_LLM_LIMIT,
            "from_env": [n for n in running if (os.environ.get(n) or "").strip()],
            "invalid": list(BAD_LLM_SETTINGS),
            "changed": [n for n in running if _setting(n, in_file) != running[n] and (in_file.get(n) or "").strip()]}
STALE_YEARS = [f"AY {y}-{str(y + 1)[-2:]}" for y in range(2010, 2025)]
QUOTA_TZ = dt.timezone(dt.timedelta(hours=-8))     # the daily quota resets at midnight Pacific (~13:30 IST)


def quota_day():
    return dt.datetime.now(QUOTA_TZ).date().isoformat()


APP_DATA.mkdir(parents=True, exist_ok=True)
