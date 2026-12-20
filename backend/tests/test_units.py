"""Fast checks with no data loading: presets, cost estimate, tax calculator (notebook 07 numbers)."""
from backend.app.pipeline.config import CATALOG, PRESETS, PipelineConfig, estimate_llm_calls
from backend.app.pipeline.steps.agentic import compute_tax, verify_rules_against_source


def test_presets_are_valid_configs():
    for key, preset in PRESETS.items():
        assert PipelineConfig(**preset["config"]).model_dump() == preset["config"], key


def test_catalog_covers_every_toggle():
    params = {"self_query_guard", "cache_scope"}                       # bool parameters of a strategy, not strategies
    toggles = {k for k, v in PipelineConfig().model_dump().items() if isinstance(v, bool)} - params
    assert toggles <= {key for key, *_ in CATALOG}


def test_llm_call_estimate():
    assert estimate_llm_calls(PRESETS["naive"]["config"]) == 1          # generation only
    assert estimate_llm_calls({**PRESETS["corrective"]["config"], "generate": False}) == 1  # grader only
    assert estimate_llm_calls(PRESETS["hybrid_rerank"]["config"]) == 1  # rerank is local
    assert estimate_llm_calls(PRESETS["corrective"]["config"]) == 4     # grader + answer + 2 self-checks
    assert estimate_llm_calls(PRESETS["agentic"]["config"], has_history=False) == 2


def test_calculator_matches_notebook_07():
    assert compute_tax(1_400_000, regime="new")["total_tax"] == 81_900
    assert compute_tax(1_400_000, deductions=350_000, regime="old")["total_tax"] == 117_000
    assert compute_tax(1_275_000, regime="new")["total_tax"] == 0            # 87A rebate up to 12 lakh taxable


def test_tax_rules_still_match_the_source_page():
    assert all(verify_rules_against_source().values())


def test_old_session_config_gets_new_defaults():
    """Sessions saved before `generate` existed must still load with it (else 0 calls shown and a KeyError in the graph)."""
    from backend.app import store
    old = PipelineConfig().model_dump()
    old.pop("generate")
    sid = store.create_session("old", "asha", "naive", old)["id"]
    assert store.get_session(sid)["config"]["generate"] is True
    store.delete_session(sid)


def test_hash_diff_and_sync_plan():
    """Notebook 10 core logic, without data: manifest diff classes, duplicate groups, record-manager plan."""
    from tax_rag.caching import diff_manifest, find_duplicates, plan_sync, sha256_text
    old = {"a": {"sha256": "1"}, "b": {"sha256": "2"}, "c": {"sha256": "3"}}
    new = {"a": {"sha256": "1"}, "b": {"sha256": "9"}, "d": {"sha256": "4"}}
    assert diff_manifest(old, new) == {"unchanged": ["a"], "changed": ["b"], "new": ["d"], "deleted": ["c"]}
    assert find_duplicates({"x": "h", "y": "h", "z": "k"}) == [["x", "y"]]
    records = {"1": sha256_text("one"), "2": sha256_text("two"), "3": sha256_text("three")}
    chunks = [{"id": "1", "text": "one"}, {"id": "2", "text": "two, edited"}, {"id": "4", "text": "four"}]
    assert plan_sync(records, chunks) == {"add": ["4"], "update": ["2"], "unchanged": ["1"], "delete": ["3"]}


def test_embedding_cache_embeds_only_new_texts(tmp_path):
    import numpy as np
    from tax_rag.caching import EmbeddingCache
    seen = []

    def embed(texts):
        seen.extend(texts)
        return [np.full(4, len(t), dtype=np.float32) for t in texts]
    cache = EmbeddingCache(tmp_path / "e.sqlite", model="m", kind="passage")
    vectors, stats = cache.embed(["a", "bb", "a"], embed)
    assert stats == {"hits": 0, "misses": 2} and seen == ["a", "bb"] and vectors.shape == (3, 4)
    vectors, stats = cache.embed(["bb", "ccc"], embed)
    assert stats == {"hits": 1, "misses": 1} and seen[-1] == "ccc" and vectors[1][0] == 3
    assert EmbeddingCache(tmp_path / "e.sqlite", model="m", kind="query").count() == 0     # kind is part of the key


def test_semantic_guard_terms():
    from tax_rag.caching import guard_terms
    assert guard_terms("max deduction under section 80C?") != guard_terms("max deduction under section 80D?")
    assert guard_terms("slabs for AY 2026-27") != guard_terms("slabs for AY 2025-26")
    assert guard_terms("old regime slabs") != guard_terms("new regime slabs")
    assert guard_terms("What is 80CCD(1B)?") == guard_terms("what's 80ccd(1b)") == {"80ccd(1b)"}
