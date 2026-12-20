"""LangGraph state. Saved by the SQLite checkpointer after every node, one thread per session."""
import operator
from typing import Annotated, Any, Optional

from langchain_core.messages import AnyMessage
from langgraph.graph.message import add_messages
from typing_extensions import TypedDict


class RagState(TypedDict, total=False):
    messages: Annotated[list[AnyMessage], add_messages]   # the conversation (history for follow-up rewrites)
    steps: Annotated[list[dict], operator.add]            # trace of every step, every turn (each tagged with `turn`)
    turns: Annotated[list[dict], operator.add]            # one summary per answered question
    # --- set by the API for each question
    question: str
    persona: str
    config: dict
    # --- per-turn working state (reset by start_turn)
    turn: int
    started: float
    route: Optional[str]
    queries: list[dict]            # {"text", "kind"}: original, rewrite, multi, hyde, step_back, sub
    where: Optional[dict]          # self-query metadata filter
    candidates: list[str]          # fused candidate ids
    fused_scores: dict             # id -> fused score
    ranked: list[list[Any]]        # [[id, score], ...] after post-processing (top_k)
    blocks: list[dict]             # final context blocks {"id", "text"}
    citations: list[dict]
    answer: str
    attempts: int                  # searches done this turn (CRAG loop)
    generations: int               # answers written this turn (Self-RAG loop)
    grounded: Optional[bool]
    tax_inputs: Optional[dict]
    cache_hit: Optional[dict]      # set when the semantic cache answered (notebook 10)
    retrieved: list[str]           # the top-k after post-processing, before CRAG grading (golden metrics)
