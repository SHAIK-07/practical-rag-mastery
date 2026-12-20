"""Data for the Guide page's visual labs. Everything here is real (our corpus, local models) and costs 0 Gemini calls."""
import json
import re
from collections import Counter

import numpy as np
from fastapi import APIRouter, HTTPException, Request
from flashrank import RerankRequest
from tax_rag.caching import guard_terms, sha256_text
from tax_rag.knowledge_base import tokenize
from tax_rag.rbac import can_see

from ..engine import get_engine
from ..personas import PERSONAS, user_for
from ..pipeline.steps.agentic import compute_tax, verify_rules_against_source
from ..pipeline.steps.retrieve import rrf
from ..settings import DOCS_DIR, ROOT_DIR

router = APIRouter(prefix="/api", tags=["lab"])

SCORECARD = ROOT_DIR / "data" / "eval" / "scorecard_06.json"
TOP = 8


@router.get("/guides")
def guides():
    """Lesson list for the Guide page: title from the first `# ` line, notebook line as the subtitle."""
    out = []
    for path in sorted(DOCS_DIR.glob("*.md")):
        lines = path.read_text(encoding="utf-8").splitlines()
        title = next((l[2:].strip() for l in lines if l.startswith("# ")), path.stem)
        meta = next((l for l in lines if l.startswith("**Notebook:**") or l.startswith("**Writes")), "")
        calls = re.search(r"\*\*LLM calls:\*\*\s*([^·]+)", meta)
        number, _, name = title.partition(" · ")
        out.append({"name": path.stem, "title": title,
                    "number": number if name else "", "short": name or title,
                    "llm_calls": calls.group(1).strip() if calls else None})
    return out


def _body(text):
    """Drop the context header every chunk starts with (NB02), keep the chunk's own text."""
    head, sep, rest = text.partition("\n\n")
    return rest if sep else text


@router.get("/lab/corpus")
def corpus():
    engine = get_engine()
    metas = [engine.meta(cid) for cid in engine.ids]
    count = lambda key: dict(Counter(str(m.get(key) or "—") for m in metas).most_common())
    docs = {m.get("path") for m in metas}
    visible = {key: sum(1 for m in metas if can_see(p["user"], m)) for key, p in PERSONAS.items()}
    private = Counter(m.get("owner_id") for m in metas if m.get("access_level") == "user_private")
    return {"private_by_owner": dict(sorted(private.items())),
            "personas": [{"id": key, "label": p["label"], "role": p["user"].role, "pan": p["user"].pan,
                          "visible": visible[key]} for key, p in PERSONAS.items()],
            "chunks": len(metas), "documents": len(docs), "by_access": count("access_level"),
            "official_documents": len({m.get("path") for m in metas if m.get("access_level") != "user_private"}),
            "synthetic_documents": len({m.get("path") for m in metas if m.get("access_level") == "user_private"}),
            "by_source": count("source_type"), "by_act": count("act"), "by_year": count("latest_ay"),
            "visible": visible, "embed_model": engine.embed_model, "dims": int(engine.vectors.shape[1])}


def _project(points):
    """2-D PCA of unit vectors: enough to show 'close in meaning = close on screen'."""
    centered = points - points.mean(axis=0)
    _, _, vt = np.linalg.svd(centered, full_matrices=False)
    xy = centered @ vt[:2].T
    xy = (xy - xy.min(axis=0)) / (np.ptp(xy, axis=0) + 1e-9)
    return xy


@router.get("/lab/search")
def search(q: str, persona: str = "root"):
    """One query through sparse, dense, RRF and rerank, with the scores at every step."""
    q = q.strip()[:300]
    if not q:
        raise HTTPException(400, "empty query")
    engine, user = get_engine(), user_for(persona)
    allowed = np.array([can_see(user, engine.meta(cid)) for cid in engine.ids])

    tokens = tokenize(q)
    bm25 = engine.kb.bm25.get_scores(tokens)
    bm25 = np.where(allowed, bm25, 0.0)
    sparse = [i for i in np.argsort(-bm25)[:TOP] if bm25[i] > 0]

    vec = engine.embed_query(q)
    cosine = engine.vectors @ vec
    cosine = np.where(allowed, cosine, -1.0)
    dense = list(np.argsort(-cosine)[:TOP])

    def row(i, score_name, score):
        cid = engine.ids[i]
        return {**engine.describe(cid, 110), score_name: round(float(score), 4)}

    sparse_rows = []
    for i in sparse:
        words = set(tokenize(engine.chunk(engine.ids[i])["text"]))
        sparse_rows.append({**row(i, "bm25", bm25[i]), "matched": [t for t in dict.fromkeys(tokens) if t in words]})
    dense_rows = [row(i, "cosine", cosine[i]) for i in dense]

    rankings = {"bm25": [engine.ids[i] for i in sparse], "dense": [engine.ids[i] for i in dense]}
    order, scores = rrf(rankings)
    fused = [{**engine.describe(cid, 90), "rrf": round(scores[cid], 5),
              "ranks": {name: (r.index(cid) + 1 if cid in r else None) for name, r in rankings.items()}}
             for cid in order[:10]]

    pool = order[:12]
    reranked = engine.kb.ranker.rerank(RerankRequest(query=q, passages=[{"id": c, "text": engine.chunk(c)["text"]}
                                                                         for c in pool]))
    before = {cid: n for n, cid in enumerate(pool, 1)}
    rerank_rows = [{**engine.describe(r["id"], 90), "was": before[r["id"]], "now": n, "score": round(float(r["score"]), 4)}
                   for n, r in enumerate(reranked, 1)]

    hits = list(dict.fromkeys(rankings["dense"] + rankings["bm25"]))
    rng = np.random.default_rng(7)
    pool_ids = [cid for cid, ok in zip(engine.ids, allowed) if ok and cid not in hits]
    background = [pool_ids[i] for i in rng.choice(len(pool_ids), size=min(70, len(pool_ids)), replace=False)]
    ids = hits + background
    xy = _project(np.vstack([vec[None, :], engine.vectors_for(ids)]))
    kind = lambda cid: ("both" if cid in rankings["dense"] and cid in rankings["bm25"]
                        else "dense" if cid in rankings["dense"] else "bm25" if cid in rankings["bm25"] else "other")
    points = [{"id": "query", "x": float(xy[0, 0]), "y": float(xy[0, 1]), "kind": "query", "label": q[:60]}]
    points += [{"id": cid, "x": float(x), "y": float(y), "kind": kind(cid),
                "label": engine.describe(cid, 60)["snippet"], "cosine": round(float(engine.vectors[engine.position[cid]] @ vec), 3)}
               for cid, (x, y) in zip(ids, xy[1:])]

    return {"query": q, "persona": persona, "tokens": tokens, "matched_chunks": int((bm25 > 0).sum()),
            "blocked": int((~allowed).sum()), "vector": [round(float(v), 4) for v in vec[:24]], "dims": len(vec),
            "sparse": sparse_rows, "dense": dense_rows, "fused": fused, "rerank": rerank_rows, "points": points,
            "rerank_model": engine.rerank_model}


@router.get("/lab/section")
def section(number: str = "19"):
    """A real Act section: its structured chunks (NB02) and the joined text for the naive-chunking slider."""
    engine = get_engine()
    ids = engine.section_ids.get(number)
    if not ids:
        raise HTTPException(404, f"section {number} is not in the corpus")
    meta = engine.meta(ids[0])
    chunks = [{"id": cid, "text": _body(engine.chunk(cid)["text"]), "page": engine.meta(cid).get("page"),
               "tokens": engine.tokens(engine.chunk(cid)["text"])} for cid in ids]
    return {"section": number, "heading": meta.get("heading"), "act": meta.get("act"),
            "header": engine.chunk(ids[0])["text"].partition("\n\n")[0],
            "text": "\n".join(c["text"] for c in chunks), "chunks": chunks}


_ROMAN = {"I": 1, "V": 5, "X": 10, "L": 50}


def _ref_order(ref):
    """Sections in number order (2, 3, 10, 10A …), then the Schedules in Roman-numeral order (I, II … XVI)."""
    if ref.upper().startswith("SCHEDULE"):
        numeral = ref.split()[-1].upper()
        vals = [_ROMAN.get(c, 0) for c in numeral]
        value = sum(-v if i + 1 < len(vals) and v < vals[i + 1] else v for i, v in enumerate(vals))
        return (1, value, ref)
    digits = re.match(r"\d+", ref)
    return (0, int(digits.group()) if digits else 0, ref)


@router.get("/lab/refgraph")
def refgraph(section: str = "19"):
    """Graph RAG (NB08): which sections this one cites, and which cite it."""
    engine = get_engine()
    graph = engine.ref_graph
    heading = lambda s: engine.meta(engine.section_ids[s][0]).get("heading", "") if s in engine.section_ids else ""
    if section not in engine.section_ids:
        raise HTTPException(404, f"section {section} is not in the corpus")
    cites = sorted(graph.successors(section), key=_ref_order) if section in graph else []
    cited_by = sorted(graph.predecessors(section), key=_ref_order) if section in graph else []
    busiest = sorted(graph.nodes, key=lambda n: -graph.in_degree(n))[:8]
    return {"section": section, "heading": heading(section),
            "cites": [{"section": s, "heading": heading(s)} for s in cites],
            "cited_by": [{"section": s, "heading": heading(s)} for s in cited_by],
            "nodes": graph.number_of_nodes(), "edges": graph.number_of_edges(),
            "most_cited": [{"section": s, "heading": heading(s), "cited_by": graph.in_degree(s)} for s in busiest]}


@router.get("/lab/graph")
def langgraph_diagram(request: Request):
    """The app's real LangGraph, drawn by LangGraph itself."""
    code = request.app.state.graph.get_graph().draw_mermaid()
    return {"mermaid": re.sub(r"</?p>", "", code)}     # LangGraph wraps START/END in <p>, which strict mermaid shows as text


@router.get("/lab/scorecard")
def scorecard():
    if not SCORECARD.exists():
        raise HTTPException(404, "run notebook 06 first")
    return json.loads(SCORECARD.read_text(encoding="utf-8"))


@router.get("/lab/tax")
def tax(salary: float = 1_400_000, deductions: float = 0):
    """NB07 calculator, both regimes; constants are checked against the downloaded e-Filing page."""
    salary, deductions = max(0.0, min(salary, 5_000_000)), max(0.0, min(deductions, 1_000_000))
    return {"new": compute_tax(salary, regime="new"), "old": compute_tax(salary, deductions=deductions, regime="old"),
            "rules_verified": all(verify_rules_against_source().values())}


@router.get("/lab/semantic")
def semantic(a: str, b: str, threshold: float = 0.95):
    """Notebook 10: would a semantic cache reuse the answer stored for `a` when `b` is asked?"""
    engine = get_engine()
    a, b = a.strip()[:300], b.strip()[:300]
    if not a or not b:
        raise HTTPException(400, "two questions needed")
    va, vb = engine.embed_query(a), engine.embed_query(b)
    score = float(va @ vb)
    ta, tb = guard_terms(a), guard_terms(b)
    guard_ok = ta == tb
    return {"cosine": round(score, 4), "threshold": threshold, "terms_a": sorted(ta), "terms_b": sorted(tb),
            "mismatch": sorted(ta ^ tb), "guard_ok": guard_ok, "reuse": score >= threshold and guard_ok,
            "hash_a": sha256_text(a), "hash_b": sha256_text(b), "exact": sha256_text(a) == sha256_text(b)}
