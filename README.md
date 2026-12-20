<img src="frontend/public/favicon.svg" width="56" align="left" alt="TaxLens logo">

# Practical RAG Mastery

**Every major RAG technique, built step by step on one real problem, measured on the same test set, and running in one app where you can watch each step happen.**

The domain is an **Indian Income Tax & ITR filing assistant**. It's a hard domain for RAG:
- Two Income-tax Acts are in force for different years (1961 and 2025, with renumbered sections).
- Many official web pages still show old figures.
- Exact legal codes like `80CCD(1B)` matter.
- Some documents must never reach some users.

Everything runs on **real, official data** scraped from government sites, with local embeddings and Gemini's free tier.

The project has three parts:

| | What it is |
|---|---|
| 📓 **11 notebooks** (`notebooks/`) | One technique per notebook, from naive RAG to agentic RAG with access control, caching and incremental indexing. One function per cell, with little prose. |
| 📖 **11 study guides** (`docs/concepts/`) | For each notebook: the problem, input → output, diagrams, **real results**, and a "🔧 if this metric needs to improve" table. |
| 🔍 **TaxLens**, the RAG Experiment Space (`backend/` + `frontend/`) | A FastAPI + LangGraph + React app. Build a pipeline from blocks, ask questions, and open a **trace of every step**: scores, filters, reranks, tokens and LLM calls. It also has a Data tab (files, chunks, vectors, hashes, caches, golden labels) and a Guide tab with animated labs that run on the real index. |

> Educational project, **not tax advice**. Answers cite their sources; check them against the official documents.

![TaxLens home page: what the app is, the numbers behind it, and a sample answer with its evidence quote](images/home.png)

---

## Why look at this

These are the patterns that matter when RAG leaves the demo stage:

- **One graph, every pipeline.** A single LangGraph `StateGraph` serves all strategies. Each node reads a `PipelineConfig` and skips what is switched off. Ten presets reproduce the notebooks, and a new strategy is one config field, one catalog entry and one step function.
- **Access control inside retrieval, not in the prompt.** The role-based access rules (RBAC) are applied as filters inside BM25 and dense search, *before* ranking, and checked again before the prompt is built. The test: 13 questions × 4 users, **0 leaks**.
- **A golden set you can trust.** 13 questions. Every expected answer quotes a downloaded document, and `verify_evidence` checks that each quote really exists.
- **Numbers pinned by tests.** The app's experiment runner reproduces the notebooks exactly (hybrid MRR 0.449 → 0.61 with rerank). `pytest` fails if a change moves them.
- **Observable by design.** Every step streams a trace event over SSE: tokens kept whole by BM25, RRF ranks, chunks removed by filters, before → after rerank, tokens after each context step, LLM calls per step and per day.
- **Honest results.** Query rewrites did *not* beat the baseline on our questions. Context compression saved 28% of tokens but lost 2 pieces of evidence. Reranking raised MRR but caused one extra refusal. The guides show these trade-offs instead of hiding them.
- **Agents with limits.** A router sends questions to search, a calculator tool, a clarifying question or a polite refusal. Human-in-the-loop uses `interrupt()`, and CRAG / Self-RAG loops have hard stops.
- **Quota-aware.** Embeddings (`bge-small`) and reranking (FlashRank) run locally on the CPU. Only answer generation uses Gemini, and the app shows the expected and actual calls.

---

## The curriculum

| # | Notebook | You learn | A real result from our run |
|---|---|---|---|
| 00 | [Setup & real data](docs/concepts/00_setup_and_data.md) | Scraping sitemaps politely, HTML → Markdown, metadata, a golden set with proven evidence | ~520 official documents, 13 questions with verified quotes |
| 01 | [Naive RAG](docs/concepts/01_naive_rag.md) | Chunk → embed → top-k → answer, and how it fails | A stale FAQ said ₹50,000 while the Act says ₹75,000. CA-only notes leaked to a public user |
| 02 | [Parsing & chunking](docs/concepts/02_document_parsing_and_chunking.md) | Structure-aware splitting, context headers, parent–child chunks | 531 of 536 Act sections found; every chunk knows its section |
| 03 | [Embeddings & hybrid search](docs/concepts/03_embeddings_and_hybrid_search.md) | Choosing an embedding model, HNSW/IVF/PQ, BM25, RRF, filters, MMR | 6 models benchmarked; hybrid@8 finds the evidence for 10 of 12 questions |
| 04 | [Query transformations](docs/concepts/04_query_transformations.md) | Rewrite, multi-query, HyDE, step-back, decomposition, self-query | No rewrite beat the baseline here; LLM-invented filters hurt (shown) |
| 05 | [Reranking & context](docs/concepts/05_reranking_and_compression.md) | Cross-encoders, dedupe, parent expansion, compression, token budget, edge order, freshness | −28% tokens, evidence 10 → 8 of 12: a measured trade-off |
| 06 | [Evaluation](docs/concepts/06_rag_evaluation.md) | Precision/recall/MRR/NDCG from scratch, LLM-as-judge, RAGAS | MRR 0.449 → 0.61 with rerank; RAGAS faithfulness 1.0 |
| 07 | [Agentic RAG](docs/concepts/07_langgraph_agentic_rag.md) | LangGraph state/nodes/edges, a router with structured output, tools | Tax calculator: 14 lakh → ₹81,900 (new regime), constants verified against the source page |
| 08 | [Advanced LangGraph](docs/concepts/08_advanced_langgraph_patterns.md) | CRAG, Self-RAG, `Send` map-reduce, `interrupt()`, Graph RAG | Out-of-corpus question: 0/6 relevant → one rewrite → 0/6 again → a correct refusal (bounded loop) |
| 09 | [Production & RBAC](docs/concepts/09_production_pipeline_and_rbac.md) | Packaging the pipeline, access control in retrieval, the personal lane, streaming | 0 leaks across 13 questions × 4 users |
| 10 | [Caching & incremental indexing](docs/concepts/10_caching_and_incremental_indexing.md) | sha256 manifests, an embedding cache, a record manager for incremental sync, safe cache keys, semantic caching, golden chunk labels | One edited chunk → 1 embedding instead of 4,912. A retrieval cache keyed by the question alone served one taxpayer's return to another |

### Scorecard (notebook 06: 12 answerable golden questions, k = 6)

| Retrieval | Precision | Recall | MRR | NDCG |
|---|---|---|---|---|
| BM25 | 0.194 | 0.678 | 0.364 | 0.435 |
| Dense | 0.167 | 0.617 | 0.417 | 0.431 |
| Hybrid (RRF) | 0.194 | 0.672 | 0.449 | 0.459 |
| **Hybrid + rerank** | **0.222** | **0.706** | **0.610** | **0.594** |

| Answers (13 questions) | Correct / partial / wrong | RAGAS faithfulness | Answer relevancy | Context precision | Context recall |
|---|---|---|---|---|---|
| Hybrid | 10 / 2 / 1 | 1.0 | 0.89 | 0.672 | 0.9 |
| Hybrid + rerank | 9 / 2 / 2 | 1.0 | 0.906 | 0.652 | 0.8 |

---

## Architecture

```mermaid
flowchart LR
    subgraph Data["Notebooks 00–03 (run once)"]
        S[Official sites<br/>e-Filing portal · incometaxindia.gov.in] --> R[data/raw<br/>pages + PDFs + Act]
        R --> C[chunks.jsonl<br/>structured chunks]
        C --> V[(Chroma<br/>bge-small vectors)]
    end
    subgraph Pkg["src/tax_rag (written by notebook 09)"]
        KB[KnowledgeBase · BM25 · FlashRank]
        RB[RBAC rules]
        GEN[Grounded prompt + Gemini]
    end
    subgraph App["TaxLens app"]
        FE[React UI<br/>Chat · Experiments · Data · Guide] <-->|SSE trace| BE[FastAPI]
        BE --> G[One LangGraph graph<br/>config-driven nodes]
        G --> CK[(SQLite checkpoints<br/>sessions & traces)]
    end
    V --> KB
    G --> KB & RB & GEN
```

**One question in the app** goes `cache lookup → router → transform → retrieve (BM25 + dense + personal lane, RBAC filter inside) → fuse → rerank → grade? → context → generate → self-check? → finalize`. Each node is skipped when its strategy is off, and each one emits a trace step. Optional caches (semantic answer, exact LLM, query vectors, retrieval) show up in the trace as ⚡ HIT or MISS.

---

## Quick start

### Prerequisites

- **Python 3.13** and **Node.js 22+** (developed and tested on Windows 11; the macOS/Linux commands below are standard but untested).
- A free **Google Gemini API key** from [Google AI Studio](https://aistudio.google.com/apikey). It's used only for generating answers, within the free tier.
- About **300 MB** for the data, indexes and models, plus the Python and Node packages. The first build needs an internet connection.

### 1. Install

```bash
git clone <this-repo-url> practical-rag && cd practical-rag

python -m venv .venv
# Windows:      .\.venv\Scripts\Activate.ps1
# macOS/Linux:  source .venv/bin/activate
pip install -r requirements.txt

cd frontend && npm install && cd ..
```

Copy `.env.example` to `.env` and set `GOOGLE_API_KEY` (LangSmith tracing is optional). To use another Gemini model or your own limits, uncomment `GEMINI_MODEL`, `GEMINI_REQUESTS_PER_MINUTE` and `GEMINI_DAILY_LIMIT` there and restart the backend.

### 2. Build the data (one time)

The data is **not in the repository**. You scrape it yourself from the official sites into `data/`, which is gitignored. Run these notebooks **in order** from inside `notebooks/`, either in Jupyter or headless:

```bash
cd notebooks
jupyter nbconvert --to notebook --execute --inplace --ExecutePreprocessor.timeout=-1 00_setup_and_data.ipynb
jupyter nbconvert --to notebook --execute --inplace --ExecutePreprocessor.timeout=-1 02_document_parsing_and_chunking.ipynb
jupyter nbconvert --to notebook --execute --inplace --ExecutePreprocessor.timeout=-1 03_embeddings_and_hybrid_search.ipynb
cd ..
```

| Notebook | Builds | Time |
|---|---|---|
| 00 | `data/raw/` (official pages, PDFs, the Act, synthetic ITRs) and the golden set | Several minutes the first time (it fetches politely); ~30 s afterwards (cached) |
| 02 | `data/chunks/chunks.jsonl` | No downloads; local parsing only |
| 03 | `data/chroma_tax/` (the vector index the app uses) | ~6 min the first time (local CPU embedding) |

That's all the app needs. Notebooks 04–08 are lessons. Run notebook 06 too if you want the real scorecard in the Guide tab. Run notebook 10, or just `python scripts/reindex.py`, to write the source manifest, embedding cache and golden labels shown in the Data tab; without them the app works the labels out on the fly. The FlashRank reranker (~30 MB) downloads automatically on first use.

### 3. Run the app

```powershell
# Windows: backend (:8000) in a new window + frontend (:5173)
.\scripts\dev.ps1
```

```bash
# Any OS, two terminals from the repo root
.venv/bin/uvicorn backend.app.main:app --port 8000      # Windows: .\.venv\Scripts\uvicorn ...
cd frontend && npm run dev
```

Open **http://localhost:5173**. The backend takes ~15 s to load the index.

---

## Using TaxLens

Every page has its own link, so you can share one: `http://localhost:5173/#/experiments`, `#/data`, `#/guide/03_embeddings_and_hybrid_search`.

- **Home.** What the app is, how a question flows through the pipeline, and a **live setup check** of your machine: API key, data, index, models and today's Gemini usage, each with the command that fixes it. **Test key** asks Google whether your key works without generating anything. The backend starts even without a key: Home then says what to add, and Data, Guide and retrieval-only runs still work. It also starts on a fresh clone with no data: Chat, Experiments and Data then list the notebooks to run (00, 02, 03) with a Check again button, no restart needed.
- **Chat.** Sessions with a persona (a taxpayer, another taxpayer, a CA advisor, an admin) and a pipeline. Answers stream with citation chips. **What happened** under each answer shows every step with its data. Sessions survive restarts (LangGraph SQLite checkpointer).
- **Experiments.** Named pipelines, each built on a node-based board (React Flow): drag strategy blocks, connect them, and each block lights up as it runs. Run **your own question** on several pipelines to compare them side by side (what differs in their config, their answers, and which top-k chunks they share), or pick **golden questions** (one, several or all 12) to evaluate them on source/evidence hit, precision, recall, MRR and NDCG. Retrieval-only runs cost **0 Gemini calls**. Every run is saved in **Results**, grouped by day like chat sessions, so a pipeline built today can be compared with one from last week. A golden question also gets a **metrics map**: which retrieved chunks match the labelled ones, with each metric worked out on the real numbers.
- **Data.** A step-by-step journey: documents → chunks → embeddings → indexes → hashes → cache → golden set. Each step shows how it is stored, how it is written and how it is read back, with a real record. The **Indexes** step runs one question through Flat kNN, IVF clusters, an HNSW layer graph, PQ, TF-IDF and BM25 on the real vectors, and animates the search path. The same view opens from the Dense/Sparse step of any chat trace. Underneath: every source file (with the original), its sha256 and chunks; each chunk's exact text; its 384-number embedding and neighbours; the manifest diff and duplicate chunks; every cache entry and its hits; and the golden set with the relevant chunk ids.
- **Guide.** All 11 lessons, with **21 visual labs** above each study guide. Each lab is labelled:
  - **LIVE**: runs on the real index, for example the vector-space map, BM25 vs dense, RRF, the rerank reordering, a chunking comparison on a real Act section, the access-control view and the tax calculator.
  - **INTERACTIVE**: you change the inputs, for example scoring a ranking yourself.
  - **ILLUSTRATIVE**: an animation of the idea, using example wording from the real run.

  Every flowchart in the guides is animated: click any step to see what it does, or press ▶ *Walk through*.

### Screenshots

<table>
<tr>
<td width="50%"><img src="images/chat-trace.png" alt="Chat: a cited answer and the trace of every step"><br><b>Chat.</b> A cited answer, and <i>What happened</i>: every step with its timing and data.</td>
<td width="50%"><img src="images/experiments-board.png" alt="Experiments: a named pipeline built from blocks"><br><b>Experiments.</b> A named pipeline built from strategy blocks; each tab is a saved pipeline.</td>
</tr>
<tr>
<td><img src="images/experiments-golden.png" alt="Results: two pipelines scored on the 12 golden questions"><br><b>Evaluate.</b> Two pipelines scored on the 12 golden questions, explained in plain words (hybrid + rerank MRR 0.61 vs dense 0.417).</td>
<td><img src="images/experiments-compare.png" alt="Results: one question run on two pipelines, compared"><br><b>Compare.</b> One question on two pipelines: what differs, both answers, golden metrics, shared chunks.</td>
</tr>
<tr>
<td><img src="images/data-hnsw.png" alt="Data: an HNSW search animated on the real vectors"><br><b>Data → Indexes.</b> One query walks the HNSW layers over the real 4,912 vectors, next to Chroma's own result.</td>
<td><img src="images/guide-lab.png" alt="Guide: an interactive lab for ranking metrics"><br><b>Guide.</b> A lesson per notebook with visual labs; here, scoring a ranking yourself.</td>
</tr>
</table>

**Gemini usage.** The free tier allows about 500 requests a day for `gemini-3.5-flash-lite`. The header shows the calls used today, and the pipeline panel shows the expected calls per question (naive RAG = 1; each query transformation, grader or router adds one).

---

## Repository layout

```
notebooks/          00–10, one technique each (run in order; they share state only through data/)
docs/concepts/      one study guide per notebook (+ README with the whole journey)
src/tax_rag/        the packaged pipeline, written by notebooks 09 and 10: edit the notebook cells, not these files
scripts/reindex.py  hash sources, sync only changed chunks into Chroma, refresh golden labels (--dry-run to only report)
backend/app/        FastAPI + LangGraph app
  pipeline/         config.py (PipelineConfig, CATALOG, PRESETS), graph.py, steps/, runner.py, trace.py
  routers/          chat (SSE), sessions, experiments, chunks, catalog, lab (Guide-page data), data (Data tab), setup (Home checks)
  keys.py           lets the app start without a Gemini key (Home explains what to add)
  indexes.py        Flat / IVF / PQ / HNSW-mirror / TF-IDF / BM25 index lab for the Data tab
backend/tests/      31 tests, ~100 s, no Gemini calls (a fake LLM)
frontend/src/       React 19 + Vite + Tailwind v4 (Home, Chat, Experiments board + metrics map, Data, Guide + labs, live diagrams)
scripts/dev.ps1     starts both servers on Windows
data/               created by the notebooks (gitignored)
```

## Tests

```bash
python -m pytest backend/tests -q              # whole suite, no API calls
python -m pytest backend/tests/test_units.py   # fast subset, no data needed
cd frontend && npm run build                   # type-check + production build
```

`test_retrieval.py` pins the notebook numbers: hybrid@8 evidence 10/12, hybrid MRR 0.449, rerank MRR 0.61 / NDCG 0.594. It also runs the access-leak test for every persona.

---

## Data sources

- **[e-Filing portal](https://www.incometax.gov.in) help pages**: FAQs, user manuals, slab tables (~207 pages from the portal's sitemap).
- **[incometaxindia.gov.in](https://www.incometaxindia.gov.in) PDFs**: CBDT transition FAQs and the form FAQs and guidance notes for the Income-tax Rules, 2026 (306 PDFs from the sitemap).
- **The Income-tax Act, 2025**, as amended by the Finance Act, 2026 (official PDF, 686 pages).
- **Private tier**: *synthetic* ITRs from the Hugging Face dataset [`AgamiAI/Indian-Income-Tax-Returns`](https://huggingface.co/datasets/AgamiAI/Indian-Income-Tax-Returns), because real returns are personal data. See its dataset card for terms.

The scraper waits between requests and takes the two websites' pages from their own sitemaps. Nothing scraped is redistributed in this repository. Many portal pages are older than the current assessment year: the pipeline tracks `latest_ay` per document, and lesson 05 shows why that matters.

## Built with

LangChain · LangGraph · Chroma · rank-bm25 · fastembed (`BAAI/bge-small-en-v1.5`) · FlashRank (`ms-marco-MiniLM-L-12-v2`) · Gemini (`gemini-3.5-flash-lite`) · RAGAS · FastAPI · React · Vite · Tailwind CSS · React Flow · Mermaid
