# 09 · Production pipeline & access control (RBAC)

**Notebook:** [09_production_pipeline_and_rbac.ipynb](../../notebooks/09_production_pipeline_and_rbac.ipynb) · **Writes:** [src/tax_rag/](../../src/tax_rag/) · **LLM calls:** ~10

## The problem

1. **Notebooks aren't an app.** A FastAPI server needs importable modules, with models loaded **once** and not per request.
2. **Leaks.** In NB01, a public user received CA-only guidance notes (G11), and nothing would have stopped them receiving **another person's tax return** (G12). In tax, that is a legal problem, not a bug.
3. **A user's own data gets crowded out.** Asha's single ITR competes with thousands of public pages and may never reach the top 20.

## Input → Output

| Input | Output |
|---|---|
| Everything from NB03 / NB05 / NB06 | `src/tax_rag/` package (written by `%%writefile` cells: **edit the cells, not the files**) |
| `data/chroma_tax` + `chunks.jsonl` | `KnowledgeBase`: chunks + Chroma + BM25 + reranker, loaded once, model checked |
| 4 test users | Unit tests, a leak test (every golden question × every user), a streaming answer |

```
src/tax_rag/
├── config.py           paths, model names, loads .env
├── rbac.py             User, can_see(), chroma_filter()
├── knowledge_base.py   chunks + Chroma + BM25 + reranker, loaded once
├── retrieval.py        hybrid (BM25 + dense + personal lane, RRF) + rerank, filtered BEFORE ranking
└── generation.py       grounded prompt, answer(), stream_answer()
```

## Who may see what

| Role | public | ca_advisor | user_private |
|---|---|---|---|
| **taxpayer** (asha, PAN DCVPP1790M) | ✅ | ❌ | ✅ **only own PAN** |
| **taxpayer** (ravi, another PAN) | ✅ | ❌ | ✅ only own PAN |
| **ca_advisor** (meera) | ✅ | ✅ | ❌ |
| **admin** (root) | ✅ | ✅ | ✅ |
| unknown access level | — | — | ❌ **deny by default** |

## The idea in one picture

```mermaid
flowchart TD
    U[User from login<br/>role + PAN] --> F[chroma_filter user]
    Q[Question] --> B[BM25<br/>skip chunks where not can_see]
    Q --> D[Dense<br/>Chroma where = filter]
    Q --> P[Personal lane<br/>taxpayer: own PAN only, top 5]
    F --> D
    U --> B
    U --> P
    B --> R[RRF fuse]
    D --> R
    P --> R
    R --> RR[Rerank top 6]
    RR --> X{can_see every chunk?<br/>defence in depth}
    X -->|no| ERR[PermissionError]
    X -->|yes| G[Grounded prompt → Gemini]
    G --> S[Stream: citations first,<br/>then tokens]
```

## Concepts

### 1. Access control lives in retrieval, not in the prompt
"Don't reveal other users' data" in a prompt is **not** security: the LLM has already read it, and prompt injection can get it out. The filter runs **inside** both BM25 and dense search, **before ranking**, so a forbidden chunk never reaches the LLM.

**Why before ranking?** If you filter after taking the top 20, and 20 private chunks ranked first, the user gets 0 results (or the leak happens upstream). Filtering first means the top 20 are all allowed.

### 2. One rule, two forms
- `can_see(user, metadata)`: a Python predicate, used in BM25 and in the final check.
- `chroma_filter(user)`: the same rule as a Chroma `where` clause. For a taxpayer:
```python
{"$or": [{"access_level": "public"},
         {"$and": [{"access_level": "user_private"}, {"owner_id": user.pan}]}]}
```
Keeping both in **one file** (`rbac.py`) means they change together.

### 3. Defence in depth
After reranking, `search()` checks `can_see` on every chunk again and raises `PermissionError` if anything slipped through. A filter bug becomes a loud error, not a silent leak.

### 4. The personal lane
Asha's ITR is ~4 chunks among 4,912. In NB06 (no user) G12 failed. A third ranking, **only the user's own docs, top 5**, is fused with RRF, so her return always competes.
**Result:** asha → *"total income reported is ₹40,62,798 [2, 4]"* ✅; ravi asking the same → only *his own* return.

### 5. Same-model guard
`KnowledgeBase` reads `embed_model` from the Chroma collection metadata and refuses to start if it differs from `config.EMBED_MODEL`. Mixing models gives nonsense results with no error (NB03 Step 8).

### 6. Streaming with citations first
`stream_answer` yields the source list first (so a UI can draw source cards immediately), then the answer token by token. The FastAPI app will send these as Server-Sent Events.

## Results (real)

**Unit tests:** `all access rules pass` (owner vs other taxpayer, CA vs private, deny unknown levels).

**Leak test** (13 golden questions × 4 users):

| user | role | leaks | private chunks seen | CA chunks seen |
|---|---|---|---|---|
| asha | taxpayer | **0** | 3 (her own) | 0 |
| ravi | taxpayer | **0** | 3 (his own) | 0 |
| meera | ca_advisor | **0** | 0 | 7 |
| root | admin | **0** | 0 | 7 |

**RBAC golden questions:**

| | asha (taxpayer) | ravi (taxpayer) | meera (CA) |
|---|---|---|---|
| **G11** Form 72 (CA note) | "not enough information" ✅ | "not enough information" ✅ | "Form 72… (was 64E)" ✅ |
| **G12** my total income | "₹40,62,798" ✅ | only his own return ✅ | — |

The right answer is "I don't know" when you're not allowed to know.

## Where in the notebook

| Concept | Step | Cell # | Cell id |
|---|---|---|---|
| `config.py` | Step 2 | #5 | `498e13e5` |
| `rbac.py` (`User`, `can_see`, `chroma_filter`) | Step 3 | #7 | `ac6033f8` |
| `knowledge_base.py` (+ model check) | Step 4 | #9 | `c3d11382` |
| `retrieval.py` (filters, personal lane, defence in depth) | Step 5 | #11 | `1c3d0998` |
| `generation.py` (answer, stream) | Step 6 | #13 | `ef12a3ce` |
| Import + load once | Step 7 | #15 | `2ed7f8ca` |
| Test users | Step 8 | #17 | `7f0d161f` |
| Unit tests | Step 9 | #19 | `fc60c471` |
| Leak test | Step 10 | #21–22 | `a1a966c4`, `d77e09df` |
| G11 / G12 per user | Step 11 | #25 | `4b106cd0` |
| Streaming | Step 12 | #27–28 | `983bf23f` |

## 🔧 If this needs to improve

| Symptom | Likely cause | What to try | Watch out for |
|---|---|---|---|
| **Leak test > 0** | A retriever path without the filter (new retriever, cache, rerank pool) | Every retrieval path goes through `can_see`/`chroma_filter`; keep the defence-in-depth check | Never "fix" a leak in the prompt |
| A user can't find their own document | Crowded out by public pages | Personal lane (done); raise its k; boost owner docs | The lane must filter on **PAN**, not just `user_private` |
| A new document type is visible to everyone | Missing `access_level`, or a typo | Deny unknown levels (done); validate metadata when indexing | Add a test per new level |
| CA can't see new CA notes | `access_level_for` slug rule in NB00 | Fix the rule, re-index, re-run the leak test | Re-indexing needs NB02 → NB03 |
| App starts slow / per-request load | Models loaded per request | One `KnowledgeBase` per process (done); warm up at startup | ONNX + BM25 take seconds and memory |
| App refuses to start: model mismatch | Index built with another model | Re-run NB03 with `config.EMBED_MODEL`, or change config back | Don't disable the check |
| Change to `src/tax_rag/*.py` disappeared | Edited the file, then re-ran NB09 | Edit the `%%writefile` **cell** | `%%writefile` overwrites silently |
| Identity spoofing (user claims another PAN) | Trusting the request body | Take `User` (role, PAN) **only** from the verified login token (JWT) in FastAPI | Next step: the API layer |

**Next:** [10 · Caching & incremental indexing](10_caching_and_incremental_indexing.md): re-index only what changed, and cache safely. The package is used by the Experiment Space app (`backend/`, `frontend/`).

[← Back to all guides](README.md)
