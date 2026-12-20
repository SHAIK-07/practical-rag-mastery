"""Notebook 10 in the app: golden labels, caches with safe keys, board metrics and the Data tab (fake LLM, real index)."""
import json
from urllib.parse import quote

from tax_rag.caching import load_labels, normalize

from backend.app.personas import user_for
from backend.app.pipeline import llm as L
from backend.app.pipeline import runner
from backend.app.pipeline.config import PipelineConfig
from backend.app.pipeline.steps import retrieve
from backend.app.pipeline.trace import Tracer

G12 = "What total income did I report in my ITR for AY 2025-26?"


def events(response):
    return [json.loads(line[6:]) for line in response.text.splitlines() if line.startswith("data: ")]


def test_golden_labels_follow_the_evidence_rule(engine):
    """The frozen labels file holds exactly the chunks that contain each evidence quote (so NB03/NB06 numbers hold)."""
    labels = load_labels()
    assert labels and labels["index_version"] == engine.index_version
    for q in runner.all_golden():
        evidence = normalize(q.get("evidence") or "")
        expected = {cid for cid in engine.ids if evidence and evidence in normalize(engine.chunk(cid)["text"])}
        assert set(labels["labels"][q["id"]]["relevant_chunk_ids"]) == expected, q["id"]
        assert runner.relevant_ids(engine, q) == expected
    assert runner.labels_status(engine)["fresh"]


def _retrieve(engine, persona, cfg):
    tracer = Tracer()
    ids, _, _ = retrieve.retrieve(engine, tracer, [{"text": G12, "kind": "original"}], user_for(persona), cfg, None)
    return ids, [s for s in tracer.steps if s["kind"] == "cache"][0]


def test_retrieval_cache_key_without_scope_leaks(engine):
    """Asha asks about her own return first. Without the access scope in the key, Ravi is served her chunks."""
    for scoped in (False, True):
        engine.kv.clear("retrieval")
        cfg = PipelineConfig(personal_lane=True, retrieval_cache=True, cache_scope=scoped).model_dump()
        asha_ids, first = _retrieve(engine, "asha", cfg)
        assert first["data"]["status"] == "miss"
        assert any(engine.meta(c).get("owner_id") == "DCVPP1790M" for c in asha_ids)
        ravi_ids, second = _retrieve(engine, "ravi", cfg)
        if scoped:
            assert second["data"]["status"] == "miss" and not any(engine.meta(c).get("owner_id") == "DCVPP1790M" for c in ravi_ids)
        else:
            assert second["data"]["status"] == "hit" and second["status"] == "error" and second["data"]["leaked"]
        again, third = _retrieve(engine, "asha", cfg)
        assert third["data"]["status"] == "hit" and again == asha_ids
    engine.kv.clear("retrieval")


def test_exact_llm_cache_makes_one_call(engine, fake_llm):
    engine.kv.clear("llm")
    fake_llm.calls.clear()
    tracer = Tracer(llm_cache=True)
    first = L.text(engine, tracer, "Rewrite: what is 80C?")
    second = L.text(engine, tracer, "Rewrite: what is 80C?")
    assert first == second and fake_llm.calls == ["text"]
    assert [s["data"]["status"] for s in tracer.steps] == ["miss", "hit"]
    engine.kv.clear("llm")


def test_semantic_cache_answers_a_repeat_and_refuses_80d(client, engine, fake_llm):
    engine.kv.clear("semantic")
    cfg = {**PipelineConfig(semantic_cache=True).model_dump()}
    ask = lambda q, persona="asha": [e for e in events(client.post("/api/experiments/run", json={"question": q, "persona": persona, "config": cfg}))
                                     if e["type"] != "saved"]
    first = ask("What is the maximum deduction under section 80C?")
    assert first[-1]["type"] == "done" and first[-1]["turn"]["llm_calls"] == 1
    assert any(e["type"] == "step" and e["step"]["name"] == "Semantic cache · stored" for e in first)
    repeat = ask("what is the maximum deduction under section 80C")
    done = [e for e in repeat if e["type"] == "done"][0]
    assert done["turn"]["llm_calls"] == 0 and done["turn"]["route"] == "cache"
    assert not any(e["type"] == "step" and e["step"]["kind"] in ("sparse", "dense") for e in repeat)
    other = ask("What is the maximum deduction under section 80D?")
    step = next(e["step"] for e in other if e["type"] == "step" and e["step"]["kind"] == "cache")
    assert step["data"]["status"] == "miss" and step["data"]["guard_ok"] is False
    assert [e for e in other if e["type"] == "done"][0]["turn"]["llm_calls"] == 1
    engine.kv.clear("semantic")


def test_board_metrics_for_a_golden_question(client, engine):
    """A golden question run on the board ends with a metrics event that matches the runner's scoring."""
    q = next(g for g in runner.all_golden() if g["id"] == "G05")
    cfg = PipelineConfig(generate=False).model_dump()
    evs = [e for e in events(client.post("/api/experiments/run", json={"question": q["question"], "persona": "root", "config": cfg}))
           if e["type"] != "saved"]
    m = evs[-1]
    assert m["type"] == "metrics", m
    metrics = m["metrics"]
    ranked = [r["id"] for r in metrics["ranked"]]
    assert len(ranked) == cfg["top_k"] and len(metrics["relevant"]) == 6
    expected = runner.score(engine, ranked, q, cfg["top_k"], depth=cfg["top_k"])
    assert metrics["metrics"]["precision"] == expected["precision"] and metrics["metrics"]["ndcg"] == expected["ndcg"]
    assert sum(r["relevant"] for r in metrics["ranked"]) == round(expected["precision"] * cfg["top_k"])
    evs = events(client.post("/api/experiments/run", json={"question": "What is section 80C?", "persona": "root", "config": cfg}))
    assert not any(e["type"] == "metrics" for e in evs)                     # not a golden question


def test_data_tab(client, engine):
    o = client.get("/api/data/overview").json()
    assert o["chunks"]["count"] == o["vectors"]["count"] == len(engine.ids)
    assert o["golden"]["labels"]["fresh"] and o["raw"]["files"] > 500
    assert o["raw"]["official"] + o["raw"]["synthetic"] == o["raw"]["documents"] and o["raw"]["synthetic"] > 0
    files = client.get("/api/data/files", params={"folder": "law"}).json()
    act = next(f for f in files if f["path"] == "law/income_tax_act_2025.pdf")
    assert act["chunks"] > 500 and len(act["sha256"]) == 64
    detail = client.get("/api/data/file", params={"path": "efiling_help/new-tax-vs-old-tax-regime-faqs.md"}).json()
    assert detail["text"] and detail["chunks"] and detail["status"] == "unchanged"
    assert client.get("/api/data/raw/law/income_tax_act_2025.pdf").headers["content-type"] == "application/pdf"
    assert client.get("/api/data/raw/..%2F..%2F.env").status_code == 404
    assert client.get("/api/data/file", params={"path": "../../.env"}).status_code == 404
    rows = client.get("/api/data/chunks", params={"q": "80CCD(1B)", "limit": 5}).json()
    assert rows["total"] > 0 and len(rows["rows"][0]["text_sha256"]) == 64
    cid = rows["rows"][0]["id"]
    assert client.get(f"/api/data/chunk/{quote(cid, safe='')}").json()["text_sha256"] == rows["rows"][0]["text_sha256"]
    emb = client.get(f"/api/data/embedding/{quote(cid, safe='')}", params={"q": "NPS deduction"}).json()
    assert len(emb["vector"]) == 384 and abs(emb["stats"]["norm"] - 1) < 1e-3 and emb["neighbours"] and emb["query"]["rank"] >= 1
    h = client.get("/api/data/hashes").json()
    assert h["diff"]["changed"] == 0 and len(h["chunk_duplicates"]) == 10
    assert client.get("/api/data/cache").json()["namespaces"][0]["ns"] == "retrieval"
    assert client.delete("/api/data/cache", params={"ns": "nope"}).status_code == 400
    g = client.get("/api/data/golden").json()
    assert len(g["questions"]) == 13 and len(next(q for q in g["questions"] if q["id"] == "G05")["relevant"]) == 6
    g05 = next(q for q in g["questions"] if q["id"] == "G05")
    assert g["labels_file"]["index_version"] == engine.index_version and "rule" in g["labels_file"]
    assert g05["label_entry"] is None or len(g05["label_entry"]["relevant_chunk_ids"]) == 6
    sem = client.get("/api/lab/semantic", params={"a": "max deduction under 80C?", "b": "max deduction under 80D?"}).json()
    assert sem["cosine"] > 0.9 and not sem["guard_ok"] and not sem["reuse"]


def test_index_lab_and_cache_explain(client, engine):
    """Data tab step 4 (six indexes on the real vectors) and step 6 (the four cache keys), 0 LLM calls."""
    info = client.get("/api/data/index/info", params={"persona": "root"}).json()
    assert info["n"] == len(engine.ids) and info["dims"] == 384
    assert len(info["map"]["x"]) == info["n"] and sum(info["ivf"]["sizes"]) == info["n"]
    layers = info["hnsw"]["mirror"]["layers"]
    assert layers[0] == info["n"] and all(a > b for a, b in zip(layers, layers[1:]))
    assert len(info["pq"]["example_codes"]) == 8 and info["bm25"]["k1"] == 1.5

    s = client.get("/api/data/index/search", params={"q": "gross receipts limit under section 44ADA", "k": 5, "persona": "root"}).json()
    assert len(s["flat"]["top"]) == 5
    assert s["ivf"]["recall"] >= 0.6 and s["hnsw"]["recall"] >= 0.6 and s["hnsw"]["chroma"]["recall"] >= 0.6
    assert s["hnsw"]["walk"] and any(t["term"] == "44ada" for t in s["bm25"]["terms"])

    # a taxpayer sees other people's private chunks only as locked rows
    s = client.get("/api/data/index/search", params={"q": "ITR-4 total income of Payal Rao", "k": 10, "persona": "ravi"}).json()
    rows = s["flat"]["top"] + s["bm25"]["top"]
    assert all(r["visible"] or r["id"] == "🔒" for r in rows)
    assert not any(r["visible"] and engine.meta(r["id"]).get("owner_id") == "DCVPP1790M" for r in rows)
    assert client.get("/api/data/index/term", params={"t": "44ADA", "persona": "root"}).json()["df"] > 0

    ex = client.get("/api/data/cache/explain", params={"q": "What is the 80C limit?", "persona": "asha"}).json()
    assert [l["layer"] for l in ex["layers"]] == ["semantic", "query_vectors", "retrieval", "llm"]
    keys = {p["persona"]: p["key"] for p in ex["layers"][2]["per_persona"]}
    assert len(set(keys.values())) == 4 and keys["asha"] == ex["layers"][2]["key"]   # the scope is part of every key
