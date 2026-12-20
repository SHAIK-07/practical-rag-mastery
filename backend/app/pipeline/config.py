"""Pipeline configuration: every strategy is a toggle (plus parameters). The catalog drives the UI builder."""
from typing import Literal

from pydantic import BaseModel, Field


class PipelineConfig(BaseModel):
    # --- caching (notebook 10): off by default, so every notebook preset behaves exactly as before
    semantic_cache: bool = False
    semantic_threshold: float = Field(0.95, ge=0.8, le=1)
    embed_cache: bool = False
    retrieval_cache: bool = False
    llm_cache: bool = False
    cache_scope: bool = True       # access scope in the cache keys; off = the leak from notebook 10
    # --- agentic (before retrieval)
    router: bool = False
    # --- query transformations (notebook 04)
    rewrite_followup: bool = False
    multi_query: bool = False
    multi_query_n: int = Field(3, ge=1, le=5)
    hyde: bool = False
    step_back: bool = False
    decompose: bool = False
    self_query: bool = False
    self_query_guard: bool = True
    # --- retrieval (notebook 03)
    sparse: bool = True
    dense: bool = True
    personal_lane: bool = False
    fusion: Literal["rrf", "weighted"] = "rrf"
    alpha: float = Field(0.5, ge=0, le=1)
    pool: int = Field(20, ge=5, le=50)
    access_control: bool = True
    fresh_filter: bool = False
    mmr: bool = False
    mmr_lambda: float = Field(0.5, ge=0, le=1)
    # --- post-retrieval (notebook 05)
    rerank: bool = False
    freshness_penalty: float = Field(0.0, ge=0, le=1)
    top_k: int = Field(6, ge=1, le=12)
    # --- corrective (notebook 08)
    crag: bool = False
    # --- context engineering (notebooks 05, 08)
    dedupe: bool = False
    parent_expand: bool = False
    compress: bool = False
    graph_rag: bool = False
    token_budget: int = Field(0, ge=0, le=8000)
    edge_order: bool = False
    # --- generation (notebooks 06, 08)
    generate: bool = True          # off = retrieval only: show the chunks, no LLM call
    self_rag: bool = False


STAGES = ["Cache", "Agentic", "Query", "Retrieve", "Post-process", "Corrective", "Context", "Generate"]

# key, stage, label, llm calls per query, notebook guide, what it does, params (field names)
CATALOG = [
    ("semantic_cache", "Cache", "Semantic answer cache", 0, "10_caching_and_incremental_indexing",
     "First step: reuses a stored answer when a past question is at least `threshold` similar AND its codes, years and "
     "old/new words match (80C is not 80D). Kept apart per access scope, pipeline and index version.",
     ["semantic_threshold", "cache_scope"]),
    ("embed_cache", "Cache", "Query embedding cache", 0, "10_caching_and_incremental_indexing",
     "Reuses the vector of a query text seen before, keyed by (model, 'query', sha256(text)).", []),
    ("retrieval_cache", "Cache", "Retrieval cache", 0, "10_caching_and_incremental_indexing",
     "Reuses the fused candidates for the same queries + retrieval settings + index version + access scope: "
     "BM25 and vector search are skipped. Turn the scope off to see the leak from notebook 10.", ["cache_scope"]),
    ("llm_cache", "Cache", "Exact LLM cache", 0, "10_caching_and_incremental_indexing",
     "Same model + same prompt -> the stored reply, 0 LLM calls. Covers query rewrites, graders and the final answer.", []),
    ("router", "Agentic", "Router", 1, "07_langgraph_agentic_rag",
     "LLM picks a route: knowledge base, tax calculator, ask the user for missing facts (pause + resume), "
     "small talk (answered from the conversation, no retrieval), or refuse.", []),
    ("rewrite_followup", "Query", "Follow-up rewrite", 1, "04_query_transformations",
     "Rewrites a follow-up into a standalone question using this session's history (only when there is history).", []),
    ("multi_query", "Query", "Multi-query", 1, "04_query_transformations",
     "LLM writes N rephrasings; each is searched and all rankings are fused.", ["multi_query_n"]),
    ("hyde", "Query", "HyDE", 1, "04_query_transformations",
     "LLM writes a fake answer; dense search uses its embedding (answers look like documents).", []),
    ("step_back", "Query", "Step-back", 1, "04_query_transformations",
     "Adds a broader question about the underlying rule, searched alongside the original.", []),
    ("decompose", "Query", "Decomposition", 1, "04_query_transformations",
     "Splits a multi-hop question into 2-4 sub-questions, searched separately and fused.", []),
    ("self_query", "Query", "Self-query filter", 1, "04_query_transformations",
     "LLM turns words like 'the 2025 Act' into a metadata filter. The guard keeps only filters the user named.", ["self_query_guard"]),
    ("sparse", "Retrieve", "Sparse · BM25", 0, "03_embeddings_and_hybrid_search",
     "Keyword search on exact tokens. Strong on codes like 44ADA, 80CCD(1B), Form 72.", []),
    ("dense", "Retrieve", "Dense · vectors", 0, "03_embeddings_and_hybrid_search",
     "Embeds the query (bge-small, 384 dims) and finds the nearest chunks in Chroma (HNSW, cosine).", []),
    ("personal_lane", "Retrieve", "Personal lane", 0, "09_production_pipeline_and_rbac",
     "A separate search over the taxpayer's own documents, so public pages can't crowd them out.", []),
    ("fusion", "Retrieve", "Fusion", 0, "03_embeddings_and_hybrid_search",
     "Combines rankings: RRF (1/(60+rank), no tuning) or weighted (alpha*dense + (1-alpha)*bm25).", ["alpha", "pool"]),
    ("access_control", "Retrieve", "Access control (RBAC)", 0, "09_production_pipeline_and_rbac",
     "Filters by persona BEFORE ranking. Turn it off only to see the leak from notebook 01.", []),
    ("fresh_filter", "Retrieve", "Freshness filter", 0, "03_embeddings_and_hybrid_search",
     "Hard-drops pages whose newest assessment year is before AY 2025-26 (pages with no year stay).", []),
    ("mmr", "Retrieve", "MMR diversity", 0, "03_embeddings_and_hybrid_search",
     "Picks chunks that are relevant AND different from those already picked.", ["mmr_lambda"]),
    ("rerank", "Post-process", "Cross-encoder rerank", 0, "05_reranking_and_compression",
     "FlashRank reads (query, chunk) together and re-scores the pool. Best when sending few chunks.", ["freshness_penalty"]),
    ("crag", "Corrective", "CRAG grader", 1, "08_advanced_langgraph_patterns",
     "LLM grades the chunks; if none is relevant, rewrites the query and searches again (max 2 searches).", []),
    ("dedupe", "Context", "Dedupe", 0, "05_reranking_and_compression",
     "Drops near-duplicate chunks (cosine > 0.95).", []),
    ("parent_expand", "Context", "Parent expansion", 0, "05_reranking_and_compression",
     "Swaps an Act chunk for its whole section when the section fits in 1,200 tokens.", []),
    ("compress", "Context", "Compression", 0, "05_reranking_and_compression",
     "Keeps only the sentences most similar to the question in long non-law chunks.", []),
    ("graph_rag", "Context", "Graph RAG", 0, "08_advanced_langgraph_patterns",
     "Adds the Act sections that retrieved sections cite (section 19 -> 202, 4, 157).", []),
    ("token_budget", "Context", "Token budget", 0, "05_reranking_and_compression",
     "Stops adding chunks when the budget is full (0 = no limit).", []),
    ("edge_order", "Context", "Edge order", 0, "05_reranking_and_compression",
     "Best chunk first, second best last (LLMs read the middle least).", []),
    ("generate", "Generate", "LLM answer", 1, "06_rag_evaluation",
     "Gemini writes a grounded answer with [n] citations. Off = retrieval only: you see the chunks, no LLM call.", []),
    ("self_rag", "Generate", "Self-RAG check", 2, "08_advanced_langgraph_patterns",
     "LLM checks the answer is grounded and answers the question; regenerates once if not grounded.", []),
]

PARAMS = {
    "semantic_threshold": {"label": "similarity threshold (notebook 10: below 0.95 wrong answers slip in)", "type": "float",
                           "min": 0.8, "max": 1, "step": 0.01},
    "cache_scope": {"label": "access scope in the cache key (off = leak demo)", "type": "bool"},
    "multi_query_n": {"label": "rephrasings", "type": "int", "min": 1, "max": 5, "step": 1},
    "self_query_guard": {"label": "guard (keep only filters the user named)", "type": "bool"},
    "alpha": {"label": "alpha (weighted only: 1 = dense, 0 = BM25)", "type": "float", "min": 0, "max": 1, "step": 0.1},
    "pool": {"label": "candidates per list", "type": "int", "min": 5, "max": 50, "step": 5},
    "mmr_lambda": {"label": "lambda (1 = relevance only)", "type": "float", "min": 0, "max": 1, "step": 0.1},
    "freshness_penalty": {"label": "stale-page penalty (0 = off)", "type": "float", "min": 0, "max": 1, "step": 0.1},
    "top_k": {"label": "chunks sent to the LLM", "type": "int", "min": 1, "max": 12, "step": 1},
    "token_budget": {"label": "token budget (0 = off)", "type": "int", "min": 0, "max": 8000, "step": 500},
}


def catalog():
    items = [{"key": key, "stage": stage, "label": label, "llm_calls": calls,
              "doc": f"docs/concepts/{doc}.md", "about": about,
              "params": [{"key": p, **PARAMS[p]} for p in params]}
             for key, stage, label, calls, doc, about, params in CATALOG]
    return {"stages": STAGES, "strategies": items, "global_params": [{"key": "top_k", **PARAMS["top_k"]}],
            "defaults": PipelineConfig().model_dump()}


def _preset(**changes):
    return PipelineConfig(**changes).model_dump()


PRESETS = {
    "naive": {"label": "Naive (dense only)", "about": "Notebook 01: embed, top-k, answer.",
              "config": _preset(sparse=False)},
    "sparse": {"label": "Sparse only (BM25)", "about": "Keyword search alone.",
               "config": _preset(dense=False)},
    "hybrid": {"label": "Hybrid RRF", "about": "Notebook 03: BM25 + dense fused with RRF.",
               "config": _preset()},
    "hybrid_rerank": {"label": "Hybrid + Rerank", "about": "Notebook 05/06: hybrid pool of 20, cross-encoder picks the top 6.",
                      "config": _preset(rerank=True)},
    "production": {"label": "Production (NB09)", "about": "Hybrid + personal lane + rerank, access-filtered.",
                   "config": _preset(personal_lane=True, rerank=True)},
    "context": {"label": "Context-engineered (NB05)",
                "about": "Rerank with stale demotion, dedupe, parents, compression, budget, edge order.",
                "config": _preset(rerank=True, freshness_penalty=0.5, dedupe=True, parent_expand=True, compress=True,
                                  token_budget=2500, edge_order=True)},
    "query_rewrites": {"label": "Query rewrites (NB04)", "about": "Follow-up rewrite + multi-query + decomposition.",
                       "config": _preset(rewrite_followup=True, multi_query=True, decompose=True, rerank=True)},
    "agentic": {"label": "Agentic (NB07)", "about": "Router: knowledge base, calculator, clarify (pause/resume), small talk, refuse.",
                "config": _preset(router=True, personal_lane=True, rerank=True, rewrite_followup=True)},
    "corrective": {"label": "Corrective (CRAG + Self-RAG)", "about": "Notebook 08: grade chunks, retry, check the answer.",
                   "config": _preset(crag=True, self_rag=True, rerank=True)},
    "cached": {"label": "Cached (NB10)", "about": "Hybrid + rerank with every cache on: ask a question twice and watch the hits.",
               "config": _preset(rerank=True, embed_cache=True, retrieval_cache=True, llm_cache=True, semantic_cache=True)},
    "full": {"label": "Everything", "about": "All strategies on. Expensive: ~9 LLM calls per question.",
             "config": _preset(router=True, rewrite_followup=True, multi_query=True, hyde=True, decompose=True,
                               self_query=True, personal_lane=True, rerank=True, freshness_penalty=0.5, crag=True,
                               dedupe=True, parent_expand=True, compress=True, graph_rag=True, token_budget=3000,
                               edge_order=True, self_rag=True)},
}


def estimate_llm_calls(config: dict, has_history: bool = True) -> int:
    calls = {key: n for key, _, _, n, _, _, _ in CATALOG}
    total = 0                                         # generation is the `generate` entry
    for key, n in calls.items():
        if key == "rewrite_followup" and not has_history:
            continue
        if key == "self_rag" and not config.get("generate", True):
            continue
        if config.get(key) is True:
            total += n
    return total
