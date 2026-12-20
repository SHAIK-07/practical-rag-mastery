"""The Gemini API key, checked before anything imports `tax_rag.generation`.

`tax_rag/generation.py` (written by notebook 09) builds the Gemini client when it is imported, and that client refuses
to exist without a key. So without this module a missing key would stop the whole backend, and the Home page could not
say what is wrong. Here: if no key is set, the process gets a placeholder so the import works, and the engine uses
`MissingKeyLLM`, which fails every LLM call with a clear message. Everything that needs no LLM keeps working.

Nothing here ever returns or logs a key: only whether one is present.
"""
import os

from dotenv import dotenv_values
from langchain_core.runnables import RunnableLambda
from tax_rag import config as rag_config          # loads .env into the environment

ENV_FILE = rag_config.ROOT_DIR / ".env"
ENV_EXAMPLE = rag_config.ROOT_DIR / ".env.example"
KEY_NAMES = ("GOOGLE_API_KEY", "GEMINI_API_KEY")
_PLACEHOLDER = "no-key-set"


def _present(value):
    return bool(value and value.strip() and value.strip() != _PLACEHOLDER)


KEY_AT_START = any(_present(os.environ.get(name)) for name in KEY_NAMES)
if not KEY_AT_START:
    os.environ["GOOGLE_API_KEY"] = _PLACEHOLDER    # only so `tax_rag.generation` imports; never sent anywhere

MISSING_MESSAGE = ("No Gemini API key: answers need one. Add GOOGLE_API_KEY to the .env file in the repo root "
                   "(see the Home tab), then restart the backend. Data, Guide and retrieval-only runs work without it.")


def process_key():
    """The key this process uses, or None. For the key test only; never returned to a client."""
    if not KEY_AT_START:
        return None
    return next((os.environ[n].strip() for n in KEY_NAMES if _present(os.environ.get(n))), None)


def key_status():
    """Where the key is, never what it is."""
    in_file = dotenv_values(ENV_FILE) if ENV_FILE.exists() else {}
    file_value = next(((in_file.get(n) or "").strip() for n in KEY_NAMES if _present(in_file.get(n))), "")
    used = process_key() or ""
    return {
        "env_file": ENV_FILE.exists(),
        "env_example": ENV_EXAMPLE.exists(),
        "loaded": KEY_AT_START,                                  # what the running backend uses
        "in_env_file": bool(file_value),
        "from": ".env" if used and used == file_value else ("environment variable" if used else None),
        "restart_needed": bool(file_value) and file_value != used,  # .env changed after the backend started
    }


def langsmith_status():
    in_file = dotenv_values(ENV_FILE) if ENV_FILE.exists() else {}
    key = os.environ.get("LANGCHAIN_API_KEY") or os.environ.get("LANGSMITH_API_KEY") or in_file.get("LANGCHAIN_API_KEY")
    tracing = (os.environ.get("LANGCHAIN_TRACING_V2") or os.environ.get("LANGSMITH_TRACING") or "").lower() == "true"
    return {"key": _present(key), "tracing": tracing, "project": os.environ.get("LANGCHAIN_PROJECT") or None}


STAND_IN: bool = False      # set by the engine when it runs with MissingKeyLLM: LLM calls then stop before being counted


def require_llm():
    """Called before an LLM call is counted, so a missing key never adds to the daily Gemini counter."""
    if STAND_IN:
        raise RuntimeError(MISSING_MESSAGE)


def _no_key(*_args, **_kwargs):
    raise RuntimeError(MISSING_MESSAGE)


class MissingKeyLLM(RunnableLambda):
    """Stands in for Gemini when there is no key: a Runnable (so `PROMPT | llm` still builds) that fails when run."""

    def __init__(self):
        super().__init__(_no_key)

    def with_structured_output(self, *_args, **_kwargs):
        return self
