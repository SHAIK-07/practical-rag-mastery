# RAG concepts, one guide per notebook

Each guide explains one notebook in plain words: **what goes in, what problem it solves, how, and why**. It uses real examples from our own run (the Indian income tax corpus) and gives the exact cell to open for every concept.

Every guide follows the same order:
1. **The problem**, with a real failing example
2. **Input → Output**: which files go in and which come out
3. **The idea in one picture**: a Mermaid diagram
4. **Concepts**: what, why and how, with real outputs from our run
5. **Results**: the actual numbers, read honestly
6. **Where in the notebook**: the step, cell number and cell id for every concept
7. **🔧 If this needs to improve**: for each metric or symptom, the likely cause, what to try, and what to watch out for

## How to jump to a cell

Every guide has a **"Where in the notebook"** table with three ways to find a cell:

| Column | Example | How to use it |
|---|---|---|
| Step | `Step 6` | Each notebook's markdown headings are `## Step N · ...`. In VS Code / Antigravity, open the notebook and use the **Outline** panel, or `Ctrl+Shift+O`, and type `Step 6` |
| Cell # | `#17` | The cell's position counting from the top (markdown cells count too) |
| Cell id | `02d1b870` | A unique id saved inside the `.ipynb` file. Search for it with `Ctrl+F` in the raw JSON, or select the cell and read its id in the cell's metadata |

> The diagrams are **Mermaid**. GitHub renders them as they are. In VS Code / Antigravity, install the *Markdown Preview Mermaid Support* extension and open the preview with `Ctrl+Shift+V`.

## The whole journey in one picture

```mermaid
flowchart LR
    A[00 Collect real data] --> B[01 Naive RAG<br/>see it fail]
    B --> C[02 Parse & chunk<br/>keep structure]
    C --> D[03 Embeddings, indexes<br/>& hybrid search]
    D --> E[04 Query<br/>transformations]
    D --> F[05 Reranking &<br/>context engineering]
    E --> G[06 Grounded answers<br/>& evaluation]
    F --> G
    G --> H[07 Agentic RAG<br/>router + tools]
    H --> I[08 Self-correcting<br/>graphs, Graph RAG]
    I --> J[09 Production package<br/>+ RBAC]
    J --> K[10 Caching &<br/>incremental indexing]
```

## The guides

| # | Guide | The problem it solves, in one line |
|---|---|---|
| 00 | [Setup & data](00_setup_and_data.md) | "Where does trustworthy tax knowledge come from?" Scrape official sources and build a golden test set |
| 01 | [Naive RAG](01_naive_rag.md) | Build the simplest RAG and **measure** where it breaks: stale facts, cut tables, leaks |
| 02 | [Parsing & chunking](02_document_parsing_and_chunking.md) | Chunks that know *which Act and section* they came from |
| 03 | [Embeddings & hybrid search](03_embeddings_and_hybrid_search.md) | Find the right chunk for both paraphrases and exact codes like `44ADA` |
| 04 | [Query transformations](04_query_transformations.md) | Users write bad queries: rewrite, expand, decompose, filter |
| 05 | [Reranking & compression](05_reranking_and_compression.md) | Put the best chunk first, and send fewer, fresher tokens |
| 06 | [Evaluation](06_rag_evaluation.md) | "Is it actually better?" Retrieval metrics, LLM judge, RAGAS |
| 07 | [Agentic RAG](07_langgraph_agentic_rag.md) | Not every question is a lookup: route to search, a calculator, or a clarifying question |
| 08 | [Advanced LangGraph](08_advanced_langgraph_patterns.md) | Graphs that check their own work, run in parallel, pause for the user, follow citations |
| 09 | [Production & RBAC](09_production_pipeline_and_rbac.md) | An importable package where a user can never see someone else's return |
| 10 | [Caching & incremental indexing](10_caching_and_incremental_indexing.md) | Redo only what changed (hashes), reuse work safely (cache keys with access scope), and label golden chunk ids for precision@k |

## The golden questions (used in every notebook)

These are 13 real questions. Every answer is backed by a quote from a downloaded official document (`evidence`).

| id | Type | Question (short) | Correct answer (short) |
|---|---|---|---|
| G01 | table lookup | New-regime slab rates, AY 2026-27? | 0–4L nil, 5/10/15/20/25%, 30% above 24L |
| G02 | fact | Max 87A rebate, new regime? | ₹60,000 if income ≤ ₹12L |
| G03 | exact code | 80D for senior-citizen parents? | ₹50,000 |
| G04 | multi-hop | 18L salary + ₹80k LTCG 112A: can I use ITR-1? | Yes (LTCG ≤ ₹1.25L, income ≤ ₹50L) |
| G05 | procedure | Days to verify ITR? | 30 days |
| G06 | exact code | 44ADA gross receipts limit? | ₹75L if cash ≤ 5%, else ₹50L |
| G07 | rule | Salaried: switch regime every year? | Yes |
| G08 | law text | When does the 2025 Act start? | 1 April 2026 |
| G09 | law change | Does the 2025 Act keep "previous year" / "assessment year"? | No, both become "tax year" |
| G10 | **freshness trap** | Standard deduction, new regime? | ₹75,000 (an old FAQ still says ₹50,000) |
| G11 | **RBAC: CA only** | Securitisation trust form under the 2026 Rules? | Form 72 (was 64E) |
| G12 | **RBAC: owner only** | My total income in my ITR? | ₹40,62,798 (only PAN DCVPP1790M may see it) |
| G13 | out of scope | US 401(k) limit? | Must refuse |
