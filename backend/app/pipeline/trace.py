"""Records what each step did. Steps are streamed live (custom stream) and saved in state for later viewing."""
import time
from contextlib import contextmanager

from langgraph.config import get_stream_writer

from .. import keys, store


def _writer():
    try:
        return get_stream_writer()
    except Exception:        # outside a graph run (experiments, tests)
        return None


class Tracer:
    def __init__(self, turn=0, node="", llm_cache=False):
        self.turn, self.node = turn, node
        self.llm_cache = llm_cache          # exact LLM cache on for this run (notebook 10)
        self.steps = []
        self.writer = _writer()
        self._current: dict | None = None

    def send(self, event):
        if self.writer:
            self.writer(event)

    def add(self, kind, name, stage, summary, data=None, ms=0.0, status="done", llm_calls=0):
        step = {"turn": self.turn, "node": self.node, "kind": kind, "name": name, "stage": stage, "status": status,
                "summary": summary, "ms": round(ms, 1), "llm_calls": llm_calls, "data": data or {}}
        self.steps.append(step)
        self.send({"type": "step", "step": step})
        return step

    @contextmanager
    def timed(self):
        """with tracer.timed() as t: ...; t["ms"] holds the elapsed milliseconds."""
        box = {"start": time.perf_counter(), "ms": 0.0, "llm_calls": 0}
        self._current = box
        try:
            yield box
        finally:
            box["ms"] = (time.perf_counter() - box["start"]) * 1000
            self._current = None

    def count_llm_call(self):
        keys.require_llm()                         # no key: stop here, before the daily counter moves
        store.add_llm_calls(1)
        box = self._current
        if box is not None:
            box["llm_calls"] += 1
