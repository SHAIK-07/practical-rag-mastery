"""The HTTP + SSE contract, persistence in the SQLite checkpointer, and the clarify interrupt (fake LLM)."""
import json
from urllib.parse import quote


def events(response):
    return [json.loads(line[6:]) for line in response.text.splitlines() if line.startswith("data: ")]


def new_session(client, preset="hybrid", persona="asha"):
    r = client.post("/api/sessions", json={"preset": preset, "persona": persona})
    assert r.status_code == 200
    return r.json()


def test_catalog(client):
    assert client.get("/api/health").json()["chunks"] > 4000
    assert {p["id"] for p in client.get("/api/presets").json()} >= {"naive", "hybrid", "full"}
    assert len(client.get("/api/personas").json()) == 4
    assert "markdown" in client.get("/api/guides/03_embeddings_and_hybrid_search").json()
    assert client.get("/api/guides/..%2F..%2FCLAUDE").status_code == 404


def test_chat_streams_steps_then_tokens_then_done(client, fake_llm):
    fake_llm.answer = "The standard deduction is Rs. 75,000 [1]."
    sid = new_session(client)["id"]
    evs = events(client.post(f"/api/sessions/{sid}/chat", json={"message": "What is the standard deduction for salaried employees?"}))
    types = [e["type"] for e in evs]
    assert types[-1] == "done" and "error" not in types
    first_token = types.index("token")
    kinds = [e["step"]["kind"] for e in evs[:first_token] if e["type"] == "step"]
    assert kinds[:1] == ["question"] and {"embedding", "sparse", "dense", "fusion"} <= set(kinds)
    assert "".join(e["text"] for e in evs if e["type"] == "token").strip() == fake_llm.answer
    assert evs[-1]["turn"]["llm_calls"] == 1


def test_history_survives_a_restart(engine, fake_llm):
    from fastapi.testclient import TestClient

    from backend.app.main import app
    with TestClient(app) as c:
        sid = new_session(c)["id"]
        events(c.post(f"/api/sessions/{sid}/chat", json={"message": "What is section 80C?"}))
        events(c.post(f"/api/sessions/{sid}/chat", json={"message": "And 80D?"}))
    with TestClient(app) as c:                                   # new lifespan = new checkpointer connection
        detail = c.get(f"/api/sessions/{sid}").json()
        assert [t["question"] for t in detail["turns"]] == ["What is section 80C?", "And 80D?"]
        assert all(t["steps"] for t in detail["turns"])
        assert detail["title"] == "What is section 80C?"
        c.delete(f"/api/sessions/{sid}")
        assert c.get(f"/api/sessions/{sid}").status_code == 404


def test_clarify_interrupt_then_resume(client, fake_llm):
    fake_llm.structured = {"Route": {"route": "clarify", "reason": "no income given"},
                           "TaxInput": {"salary": None, "deductions": 350000, "regime": "both"},
                           "Income": {"salary": 1400000}}
    sid = new_session(client, preset="agentic")["id"]
    evs = events(client.post(f"/api/sessions/{sid}/chat",
                             json={"message": "How much tax do I pay? I have 3.5 lakh of 80C deductions."}))
    assert evs[-1]["type"] == "interrupt" and "salary" in evs[-1]["question"]
    assert client.get(f"/api/sessions/{sid}").json()["pending"]["ask"]
    evs = events(client.post(f"/api/sessions/{sid}/resume", json={"message": "14 lakh a year"}))
    answer = evs[-1]["turn"]["answer"]
    assert "₹81,900" in answer and "₹1,17,000" in answer
    assert "lower by ₹35,100" in answer
    fake_llm.structured = {}


def test_out_of_scope_is_refused_without_retrieval(client, fake_llm):
    fake_llm.structured = {"Route": {"route": "out_of_scope", "reason": "cricket"}}
    sid = new_session(client, preset="agentic")["id"]
    evs = events(client.post(f"/api/sessions/{sid}/chat", json={"message": "Who won the cricket world cup?"}))
    kinds = {e["step"]["kind"] for e in evs if e["type"] == "step"}
    assert "dense" not in kinds and "refuse" in kinds
    fake_llm.structured = {}


def test_small_talk_is_answered_from_the_conversation_without_retrieval(client, fake_llm):
    fake_llm.structured = {"Route": {"route": "chat", "reason": "a greeting"}}
    sid = new_session(client, preset="agentic")["id"]
    events(client.post(f"/api/sessions/{sid}/chat", json={"message": "hi, my name is Asha"}))
    evs = events(client.post(f"/api/sessions/{sid}/chat", json={"message": "what is my name?"}))
    kinds = {e["step"]["kind"] for e in evs if e["type"] == "step"}
    assert "dense" not in kinds and "sparse" not in kinds and "generate" in kinds
    turn = evs[-1]["turn"]
    assert turn["route"] == "chat" and turn["citations"] == [] and turn["llm_calls"] == 2   # router + reply
    assert "hi, my name is Asha" in fake_llm.prompts[-1] and "what is my name?" in fake_llm.prompts[-1]
    fake_llm.structured = {}


def test_grounded_answer_sees_the_conversation(client, fake_llm):
    """Router off (Hybrid RRF): the grounded prompt still gets earlier turns, and the small-talk rule."""
    sid = new_session(client, preset="hybrid")["id"]
    events(client.post(f"/api/sessions/{sid}/chat", json={"message": "my name is Asha"}))
    first = fake_llm.prompts[-1]
    assert "Never take a tax fact from the conversation" in first and first.count("human:") == 1   # no history yet
    events(client.post(f"/api/sessions/{sid}/chat", json={"message": "what is my name?"}))
    prompt = fake_llm.prompts[-1]
    assert prompt.count("human:") == 2 and "human: my name is Asha" in prompt and "Question: what is my name?" in prompt


def test_chunk_access_is_checked(client, engine):
    ca_chunk = next(i for i in engine.ids if engine.meta(i).get("access_level") == "ca_advisor")
    url = "/api/chunks/" + quote(ca_chunk, safe="")
    assert client.get(url, params={"persona": "asha"}).status_code == 403
    assert client.get(url, params={"persona": "meera"}).json()["id"] == ca_chunk


def test_every_strategy_runs(client, fake_llm):
    """The 'full' preset without the router: all query transforms, CRAG, context engineering, Graph RAG, Self-RAG.
    Self-RAG says 'not grounded' once, so the answer is regenerated exactly once."""
    grounded_answers = iter([False, True])
    fake_llm.structured = {
        "Queries": {"queries": ["standard deduction salary", "section 19 deduction"]},
        "SearchPlan": {"query": "standard deduction", "act": "ITA_2025", "source_type": None},
        "RelevantChunks": {"relevant": [1, 2, 3]},
        "YesNo": lambda prompt: {"yes": next(grounded_answers) if "supported by the context" in prompt else True,
                                 "reason": "test"},
    }
    config = {**client.get("/api/presets").json()[-1]["config"], "router": False}
    sid = client.post("/api/sessions", json={"preset": "full", "persona": "asha", "config": config}).json()["id"]
    evs = events(client.post(f"/api/sessions/{sid}/chat",
                             json={"message": "What is the standard deduction under the 2025 Act?"}))
    kinds = [e["step"]["kind"] for e in evs if e["type"] == "step"]
    assert evs[-1]["type"] == "done", evs[-1]
    for kind in ("multi_query", "hyde", "decompose", "self_query", "crag_grade", "rerank", "context", "self_rag"):
        assert kind in kinds, kind
    assert kinds.count("generate") == 2 and kinds.count("self_rag") == 2
    self_query = next(e["step"] for e in evs if e["type"] == "step" and e["step"]["kind"] == "self_query")
    assert self_query["data"]["after_guard"] == {"act": "ITA_2025"}          # the user did say "2025 Act"
    fake_llm.structured = {}


def test_crag_gives_up_after_two_searches(client, fake_llm):
    fake_llm.structured = {"RelevantChunks": {"relevant": []}}
    sid = client.post("/api/sessions", json={"preset": "corrective", "persona": "asha"}).json()["id"]
    evs = events(client.post(f"/api/sessions/{sid}/chat", json={"message": "What is the tax on lottery winnings?"}))
    kinds = [e["step"]["kind"] for e in evs if e["type"] == "step"]
    assert kinds.count("crag_grade") == 2 and kinds.count("crag_rewrite") == 1 and "give_up" in kinds
    assert "generate" not in kinds and evs[-1]["turn"]["answer"].startswith("I don't have enough information")
    fake_llm.structured = {}


def test_board_run_retrieval_only_costs_nothing(client, fake_llm):
    """The experiment board without a Generate block: full graph, no LLM call, the chunks listed as the answer."""
    config = {**client.get("/api/presets").json()[2]["config"], "generate": False}
    fake_llm.calls.clear()
    sessions_before = len(client.get("/api/sessions").json())
    evs = events(client.post("/api/experiments/run", json={"question": "What is section 80C?", "persona": "asha", "config": config}))
    assert evs[-1]["type"] == "saved"                                     # every board run ends in the run history
    evs = evs[:-1]
    assert evs[0]["type"] == "thread" and evs[-1]["type"] == "done"
    assert evs[-1]["turn"]["llm_calls"] == 0 and fake_llm.calls == []
    assert evs[-1]["turn"]["answer"].startswith("**Retrieval only**")
    assert len(client.get("/api/sessions").json()) == sessions_before      # board runs are not saved as sessions


def test_guide_page_labs(client):
    """The Guide page's labs run on real data with 0 LLM calls."""
    lessons = client.get("/api/guides").json()
    assert [g["name"] for g in lessons][:2] == ["00_setup_and_data", "01_naive_rag"]
    assert lessons[1]["number"] == "01" and lessons[1]["short"].startswith("Naive RAG")

    corpus = client.get("/api/lab/corpus").json()
    assert corpus["chunks"] == corpus["visible"]["root"] > corpus["visible"]["meera"] > corpus["visible"]["ravi"]
    # one vocabulary across the app: official documents + synthetic returns, the same numbers Home and Data show
    assert corpus["official_documents"] + corpus["synthetic_documents"] == corpus["documents"]
    assert corpus["official_documents"] == client.get("/api/setup").json()["counts"]["documents"]

    res = client.get("/api/lab/search", params={"q": "deduction under 80CCD(1B)", "persona": "asha"}).json()
    assert "80ccd(1b)" in res["tokens"]
    assert res["dense"] and res["fused"] and len(res["rerank"]) <= 12
    assert all(r["access"] in ("public",) or r["access"] == "user_private" for r in res["dense"] + res["sparse"])
    assert res["points"][0]["kind"] == "query"

    sec = client.get("/api/lab/section", params={"number": "19"}).json()
    assert sec["heading"].startswith("Deductions from salaries") and len(sec["chunks"]) > 1
    assert client.get("/api/lab/refgraph", params={"section": "19"}).json()["nodes"] > 100
    assert "graph" in client.get("/api/lab/graph").json()["mermaid"]
    tax = client.get("/api/lab/tax", params={"salary": 1_400_000, "deductions": 350_000}).json()
    assert tax["new"]["total_tax"] == 81_900 and tax["old"]["total_tax"] == 117_000 and tax["rules_verified"]


def test_home_setup_checks_never_reveal_a_key(client):
    """Home tab: live setup checks, read from disk. Keys are reported as present or not, never returned."""
    from dotenv import dotenv_values
    from backend.app.keys import ENV_FILE
    s = client.get("/api/setup").json()
    ids = [c["id"] for c in s["checks"]]
    assert ids[:3] == ["backend", "kb", "key"] and {"data", "chunks", "index", "quota", "model"} <= set(ids)
    assert s["models"]["llm"] == client.get("/api/health").json()["llm_model"] and s["models"]["daily_limit"] > 0
    assert s["counts"]["chunks"] > 4000 and s["counts"]["golden"] == 13 and s["counts"]["notebooks"] >= 11
    assert all(c["status"] in ("ok", "warn", "missing", "optional") for c in s["checks"])
    secrets = [v for k, v in (dotenv_values(ENV_FILE) if ENV_FILE.exists() else {}).items() if k.endswith("API_KEY") and v and len(v) > 8]
    body = json.dumps(s) + json.dumps(client.get("/api/health").json())
    assert not any(v in body for v in secrets)


def test_pipelines_crud_api(client):
    p = client.post("/api/pipelines", json={"name": "A", "board": {"nodes": [], "edges": []}, "config": {"dense": True}}).json()
    assert any(x["id"] == p["id"] for x in client.get("/api/pipelines").json())
    assert client.patch(f"/api/pipelines/{p['id']}", json={"name": "B"}).json()["name"] == "B"
    client.delete(f"/api/pipelines/{p['id']}")
    assert all(x["id"] != p["id"] for x in client.get("/api/pipelines").json())


def test_board_run_is_saved(client, fake_llm):
    """Every board run is saved as a `question` run with its chunks and trace, never as a chat session."""
    config = {**client.get("/api/presets").json()[2]["config"], "generate": False}
    sessions_before = len(client.get("/api/sessions").json())
    evs = events(client.post("/api/experiments/run", json={"question": "What is section 80C?", "persona": "asha", "config": config,
                                                           "pipeline_name": "A", "group_id": "g1"}))
    saved = [e for e in evs if e["type"] == "saved"]
    assert len(saved) == 1 and saved[0]["run"]["group_id"] == "g1"
    light = next(r for r in client.get("/api/runs").json() if r["group_id"] == "g1")
    assert light["kind"] == "question" and light["pipeline_name"] == "A" and "result" not in light
    full = client.get(f"/api/runs/{light['id']}").json()
    assert full["result"]["top"] and full["result"]["steps"] and full["question"] == "What is section 80C?"
    assert len(client.get("/api/sessions").json()) == sessions_before
    assert client.delete("/api/runs/group/g1").json()["deleted"] == 1


def test_golden_run_is_saved(client):
    config = client.get("/api/presets").json()[2]["config"]
    evs = events(client.post("/api/experiments", json={"name": "Hybrid", "persona": "root", "config": config, "ids": ["G01"],
                                                       "pipeline_name": "Hybrid", "group_id": "g2"}))
    done = evs[-1]
    assert done["type"] == "done" and done["saved"]["kind"] == "golden" and done["saved"]["group_id"] == "g2"
    full = client.get(f"/api/runs/{done['saved']['id']}").json()
    assert full["result"]["summary"]["questions"] == 1 and len(full["result"]["rows"]) == 1


def test_clear_run_history(client):
    client.post("/api/pipelines", json={"name": "keep me", "board": {}, "config": {}})
    assert client.delete("/api/runs").status_code == 200
    assert client.get("/api/runs").json() == []
    assert any(p["name"] == "keep me" for p in client.get("/api/pipelines").json())    # pipelines are not runs
