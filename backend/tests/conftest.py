"""Tests never call Gemini: the engine gets a fake chat model. App databases go to a temp folder."""
import os
import tempfile

os.environ["RAG_APP_DATA"] = tempfile.mkdtemp(prefix="rag_app_test_")   # before any app module is imported
os.environ["RAG_WARM_INDEX_LAB"] = "0"                                  # tests build the index lab only when they use it

from typing import Any

import backend.app  # noqa: F401  (puts src/ on sys.path so `tax_rag` imports work)

import pytest
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage, AIMessageChunk
from langchain_core.outputs import ChatGeneration, ChatGenerationChunk, ChatResult
from langchain_core.runnables import RunnableLambda


class FakeLLM(BaseChatModel):
    """Streams a fixed answer word by word; structured output comes from `structured[SchemaName]`
    (a dict, or a function of the prompt that returns a dict)."""
    answer: str = "The standard deduction is Rs. 75,000 [1]."
    structured: dict[str, Any] = {}
    calls: list[str] = []
    prompts: list[str] = []          # what each streamed call was sent, as text

    @property
    def _llm_type(self):
        return "fake"

    def _generate(self, messages, stop=None, run_manager=None, **kwargs):
        self.calls.append("text")
        return ChatResult(generations=[ChatGeneration(message=AIMessage(content=self.answer))])

    def _stream(self, messages, stop=None, run_manager=None, **kwargs):
        self.calls.append("stream")
        self.prompts.append("\n".join(f"{m.type}: {m.content}" for m in messages))
        for word in self.answer.split(" "):
            yield ChatGenerationChunk(message=AIMessageChunk(content=word + " "))

    def with_structured_output(self, schema, **kwargs):
        def make(prompt):
            self.calls.append(schema.__name__)
            spec = self.structured.get(schema.__name__, {})
            return schema(**(spec(str(prompt)) if callable(spec) else spec))
        return RunnableLambda(make)


@pytest.fixture(scope="session")
def fake_llm():
    return FakeLLM()


@pytest.fixture(scope="session")
def engine(fake_llm):
    from backend.app.engine import Engine, set_engine
    eng = Engine(llm=fake_llm)
    set_engine(eng)
    return eng


@pytest.fixture()
def client(engine):
    from fastapi.testclient import TestClient

    from backend.app.main import app
    with TestClient(app) as c:
        yield c
