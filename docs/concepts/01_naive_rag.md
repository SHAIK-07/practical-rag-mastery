# 01 · Naive RAG (the baseline)

**Notebook:** [01_naive_rag.ipynb](../../notebooks/01_naive_rag.ipynb) · **LLM calls:** ~14 (one per golden question + one demo)

## The problem

An LLM on its own doesn't know AY 2026-27 rules (they're newer than its training data) and makes up section numbers. **RAG** = *Retrieval-Augmented Generation*: find the relevant official text first, then let the LLM answer **only from that text**.

This notebook builds the **simplest possible** RAG on purpose. It's the baseline: every later notebook has to beat its numbers, and its failures show us what to fix.

## Input → Output

| Input | Output |
|---|---|
| `corpus_index.json` → 227 docs (211 public, 11 CA, 5 private) | `data/chroma_naive/`, collection `naive_tax_rag` |
| | 5,788 chunks of ~800 characters, embedded with `bge-small` (384 numbers each) |
| `golden_qa.json` | A results table: `source_hit` / `evidence_in_context` per question |

## The idea in one picture

```mermaid
flowchart LR
    subgraph Indexing [Indexing · once]
        D[227 documents] --> L[Load text<br/>pypdf / markdown]
        L --> S[Split every<br/>800 chars]
        S --> E[Embed<br/>bge-small, 384-d]
        E --> C[(Chroma)]
    end
    subgraph Query [Answering · every question]
        Q[Question] --> QE[Embed question]
        QE --> R[Top-k nearest<br/>chunks]
        C --> R
        R --> P[Prompt:<br/>numbered context + question]
        P --> LLM[Gemini] --> A[Answer with 1,2 citations]
    end
```

## Concepts

### 1. Chunking (the naive way)
**What:** `RecursiveCharacterTextSplitter` cuts the text every ~800 characters. It tries to break at a paragraph, then a line, then a space.
**Why:** an embedding of a whole 686-page Act would mean nothing, and the LLM can't read everything. Small pieces can be matched precisely.
**The catch:** it knows nothing about tables or legal sections. A chunk from section 19 doesn't say "section 19" or "Income-tax Act 2025".

### 2. Embeddings
**What:** a model turns text into a list of numbers (a vector) so that similar *meanings* end up close together. We use `BAAI/bge-small-en-v1.5`, which gives **384 numbers** per text and runs locally on the CPU.
**Why local:** Gemini's free embedding API allows only 100 requests per minute and about 1,000 per day. The corpus would take days. Locally it took **332 s**, for free.
On a re-run the notebook prints `0 chunks to embed`: `index_chunks` skips chunks already stored in Chroma, unless the embedding model changed, in which case `open_collection` rebuilds the store.

### 3. Vector store + top-k search
**What:** Chroma stores each vector with its text and metadata. A question is embedded **with the same model**, and the k nearest chunks come back.
**Real example** ("What is the standard deduction for salaried employees?"). A lower score means closer:
```
0.225  efiling_help/tax-payer__individual__deductions-on-which-i-get-tax-benefit.md
0.230  law/income_tax_act_2025.pdf | page 46
0.251  law/income_tax_act_2025.pdf | page 47
```

### 4. Grounded generation with citations
**What:** the chunks are numbered `[1] [2] …` in the prompt, and the LLM must cite them.
**Real example:** "Can I switch between the old and new regime every year? I am salaried." → *"Yes… can switch… every year… within the due date as per section 139(1) [1, 3]."*

### 5. Two cheap evaluation checks (no LLM judge)
- `source_hit`: did a chunk from the **right file** come back?
- `evidence_in_context`: is the **exact evidence sentence** inside the retrieved text?

## What we saw (real results)

| id | Type | source_hit | evidence_in_context | Reading |
|---|---|---|---|---|
| G01–G03, G07, G08 | lookups | ✅ | ✅ | Easy cases work |
| G04 | multi-hop | ❌ | ❌ | Needs 2 facts at once |
| G05 | procedure | ❌ | ✅ | Evidence came from a *different* page: check both metrics |
| G06, G09 | code / law change | ✅ | ❌ | Right doc, but the sentence was cut across chunks |
| **G10** | freshness | ❌ | ❌ | **Wrong answer:** an old AY 2024-25 FAQ said ₹50,000; the law says ₹75,000 |
| **G11** | CA only | ✅ | ✅ | **Leak!** CA notes were returned to a public user |
| G12 | private | ❌ | ❌ | Didn't leak only by luck: nothing stopped it |
| G13 | out of scope | — | — | Correctly said it doesn't know ✅ |

```mermaid
flowchart LR
    Q["G10: standard deduction,<br/>new regime?"] --> V[Vector search]
    V --> OLD["AY 2024-25 FAQ<br/>'Rs. 50,000' ❌ stale"]
    V -.ranked lower.-> NEW["Act 2025 s.19<br/>'Rs. 75,000' ✅"]
    OLD --> A["Answer: Rs. 50,000 ❌"]
```

Every failure here becomes a later notebook: **structure** → 02, **exact codes and recall** → 03, **multi-hop** → 04, **freshness** → 05, **leaks** → 09.

## Where in the notebook

| Concept | Step | Cell # | Cell id |
|---|---|---|---|
| Pick documents | Step 2 | #5–6 | `63f70403` |
| Load text the naive way | Step 3 | #8–10 | `f5ad6c45` |
| Split every 800 chars | Step 4 | #12–13 | `0023fd68` |
| Embedding model | Step 5 | #15 | `c0bd6642` |
| Open the Chroma collection (same-model check) | Step 6 | #17–18 | `02d1b870` |
| `index_chunks` | Step 6 | #19–20 | `e14777c3` |
| `retrieve` top-k | Step 7 | #22–23 | `9d2400e3` |
| LCEL chain + `ask` | Step 8 | #25–27 | `a9faf376`, `bd432ef0` |
| Golden checks | Step 9 | #29–33 | `5167c695` |
| Leak test | Step 10 | #35–36 | `cdd9f15b` |
| What we saw | — | #37 | `83ce3259` |

## 🔧 If this needs to improve

| Metric / symptom | Likely cause | What to try | Watch out for |
|---|---|---|---|
| `source_hit` low | The query doesn't look like the chunk; exact codes like `44ADA` get lost in vectors | Hybrid search with BM25 (NB03), multi-query or HyDE (NB04) | More retrieval → more tokens and noise |
| `source_hit` ✅ but `evidence_in_context` ❌ | The chunk boundary cut the sentence or table | Structure-aware chunking (NB02), overlap, parent expansion (NB05) | Bigger chunks = blurrier embeddings |
| Right evidence, wrong answer | The LLM ignored it, or a stale chunk was ranked above it | Rerank + freshness (NB05), stricter prompt (NB06) | Check `faithfulness` too |
| Stale answer (G10) | Similarity has no idea of dates | Metadata filter or demotion by `latest_ay` (NB03, NB05) | A hard filter can drop valid pages (NB05 found this) |
| Leak (G11/G12) | No access filter at all | Filter **before** ranking (NB03), enforce in code (NB09) | Filtering *after* the LLM is too late: the LLM has already read it |
| Answer without citations | Weak prompt | "Cite [n]; if the context is silent, say you don't know" | Check that citations point to chunks actually sent (NB06) |
| Slow indexing | Big batches on a busy CPU | `batch_size`, cache vectors (NB03 caches `.npy`) | Changing the model means re-embedding **everything** |
| 429 / quota errors | Gemini free tier: 10/min, 500/day | Rate limiter, fewer re-runs, local embeddings | Re-running whole notebooks burns the daily quota |

**Next →** [02 · Parsing & chunking](02_document_parsing_and_chunking.md)
