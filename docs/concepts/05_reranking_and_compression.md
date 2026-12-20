# 05 · Reranking & context engineering

**Notebook:** [05_reranking_and_compression.ipynb](../../notebooks/05_reranking_and_compression.ipynb) · **LLM calls:** 0 (the reranker is a small local model)

## The problem

Hybrid search is **fast but rough**: it scores the query and each chunk *separately*, so its scores are bunched together and the best chunk is often not first. Then we send the LLM 8 chunks, around 2,600 tokens per question, with duplicates, long irrelevant FAQ pages and **stale pages**.

Two questions:
1. **Ranking:** can we put the truly best chunk at #1, so we can send fewer?
2. **Context engineering:** what exactly should the LLM read, in what order, within what budget?

## Input → Output

| Input | Output |
|---|---|
| 20 candidates from `hybrid_search` | Top-k **reranked** (FlashRank cross-encoder, local, model cached in `data/models/`) |
| | `build_context(question)` = rerank (stale demoted) → dedupe → parent expansion → compress → token budget → edge order |

## Bi-encoder vs cross-encoder

```mermaid
flowchart LR
    subgraph Bi [Bi-encoder · our embeddings · fast]
        Q1[query] --> E1[embed]
        D1[chunk] --> E2[embed<br/>pre-computed]
        E1 --> C1((cosine))
        E2 --> C1
    end
    subgraph Cross [Cross-encoder · reranker · accurate]
        Q2[query + chunk<br/>read TOGETHER] --> M[transformer] --> S[relevance 0..1]
    end
```

- **Bi-encoder:** chunks are embedded once, ahead of time. Millions per second, but the query and chunk never "see" each other.
- **Cross-encoder:** reads `(query, chunk)` together, word against word. Much more accurate, but it can't be pre-computed, so use it only on the **top 20**.

**Real example** (44ADA, the same 20 candidates):
```
FIRST PASS (cosine): all 20 between 0.638 .. 0.861   → bunched, no clear cut-off
AFTER CROSS-ENCODER:
  was #2  -> 1.000 | ITR-4 FAQs > 13. Who can opt for presumptive taxation...
  was #3  -> 0.999 | ITR-4 FAQs > 10. What is the Threshold limit...
  ...
  was #18 -> 0.065 | FAQs on Interplay and Transition...
  was #19 -> 0.001 | e-Proceedings FAQ - Credit for TDS...
```
The cross-encoder pushes relevant chunks to ~1.0 and irrelevant ones to ~0.0, so where to cut is obvious.

## The pipeline: `build_context`

```mermaid
flowchart LR
    H[hybrid top 20] --> R[rerank_fresh<br/>cross-encoder,<br/>stale × 0.5]
    R --> D[dedupe<br/>cosine > 0.95]
    D --> P[expand to parent<br/>if section ≤ 1,200 tokens]
    P --> C[compress<br/>keep query-similar sentences]
    C --> B[token budget<br/>2,500]
    B --> O[edge order<br/>best first & last]
    O --> LLM
```

## Concepts with real examples

### 1. Reranking: does it help? (real, evidence out of 12)

| k (chunks sent) | 3 | 5 | 8 |
|---|---|---|---|
| hybrid | 7 | 8 | **10** |
| hybrid + rerank | **8** | **9** | 9 |

**Reading:** reranking wins at **small k**: we can send 3–5 chunks instead of 8 and keep the same quality. At k=8 everything is in anyway.

### 2. Deduplicate
The portal repeats the same FAQ on several pages. "Which ITR should a salaried individual file?" gives **10 → 9** chunks after removing pairs with cosine > 0.95.

### 3. Expand to the parent section
A matching Act chunk may be one slice of a section. Swap it for the whole section: **section 19: 1,561 → 12,895 chars**; section 29: 1,566 → 3,920. Only when it fits (≤ 1,200 tokens), otherwise one section would eat the whole budget.

### 4. Compress
Long FAQ pages contain many unrelated questions. Keep only the sentences most similar to the query: **1,578 → 1,238 chars**. An LLM can do this too (`LLMChainExtractor`), but that's one extra call per chunk; embedding-based compression is free.

### 5. Token budget
`tiktoken` counts tokens (close enough for Gemini). Chunks are added until the budget is full; a chunk that doesn't fit is **skipped**, and the next smaller one is tried.

### 6. "Lost in the middle" → edge order
LLMs pay most attention to the **start and end** of a long prompt. Order: `#1, #3, #5, #4, #2`, best first, second-best last. LangChain's `LongContextReorder` gives the same order.

### 7. Freshness: relevant ≠ current ⚠️
Real output for G10 (standard deduction):
```
reranker      0.995  AY 2024-25  new-tax-vs-old-tax-regime-faqs.md  | standard deduction: Rs. 50,000  ← stale, WRONG
              0.922  AY 2024-25  new-tax-vs-old-tax-regime-faqs.md  | doesn't mention it
              0.788  AY 2026-27  individual__return-applicable-1.md | doesn't mention it
              Act section 19 (Rs. 75,000) is at position 14 of 20

rerank_fresh  0.788  AY 2026-27  individual__return-applicable-1.md | doesn't mention it
              0.555  AY 2025-26  how-to-file-itr1-form-sahaj.md     | doesn't mention it
              Act section 19 (Rs. 75,000) is at position 13 of 20
```
Two lessons:
1. The cross-encoder measures **relevance**, not **truth**: the stale page is *very* relevant. So **demote** stale pages (score − 0.5) rather than filter them out, because a hard filter also deleted G07's valid (older but still true) evidence.
2. **Freshness fixes "wrong", not "missing".** The wrong ₹50,000 is gone from the top, but the right answer (the Act's legal wording) is still ranked low by a reranker trained on web-style text. That's why G10 is lost in `build_context`.

## Result of the full pipeline (real)

| | naive top-8 | `build_context` |
|---|---|---|
| Tokens (all 12 questions) | 31,022 | **22,379** (−28%) |
| Evidence in context | 10 / 12 | **8 / 12** (lost G07, G10) |

**Honest reading:** context engineering is a **trade-off**. We saved 28% of tokens but cut 2 pieces of evidence. Each step (compression, budget, the stale penalty) can remove something useful, so measure each knob.

## Where in the notebook

| Concept | Step | Cell # | Cell id |
|---|---|---|---|
| Bi- vs cross-encoder, `rerank` | Step 1 | #10–13 | `40951183`, `be81a752` |
| Does reranking help (k = 3/5/8) | Step 2 | #16–17 | `e0df940d`, `67713b05` |
| LangChain `ContextualCompressionRetriever` | Step 3 | #19–20 | `af158051` |
| Dedupe | 4a | #22–24 | `df8d9a35` |
| Parent expansion | 4b | #26–28 | `98f54b37`, `e4baad63` |
| Sentence compression | 4c | #30–31 | `dde5e61c` |
| Token budget | 4d | #34 | `4c69557a` |
| Edge order / LongContextReorder | 4e | #36–37 | `84868a78` |
| Freshness: `is_fresh`, `rerank_fresh` | 4f | #39–41 | `98d387f3`, `2b0adaeb` |
| `build_context` + comparison | Step 5 | #43–44 | `7bebdb3c`, `d87802b7` |

## 🔧 If this needs to improve

| Metric / symptom | Likely cause | What to try | Watch out for |
|---|---|---|---|
| **MRR / NDCG low** (right chunk found, but not first) | The first-pass ranking is rough | Cross-encoder rerank on top 20–50 | Reranking can't fix **recall**: if it isn't in the 20, it's lost (widen the pool) |
| Reranker picks stale pages | Relevance ≠ freshness | Freshness penalty / boost by `latest_ay` | Too strong a penalty drops old-but-valid rules (G07) |
| Reranker ranks the law low (G10: s.19 at 14 of 20) | The model was trained on web Q&A, not legal text | Boost `source_type=law` chunks, or always keep the top law chunk (a "law lane" like NB09's personal lane); try a stronger reranker | Boosting law everywhere can bury the plain-language FAQs users understand better |
| Answers miss details after compression | Compression cut the key sentence | Keep more sentences (`keep` ratio), or skip compression for short chunks | Measure evidence-in-context **before vs after** each step |
| Context too long / expensive | Parents too big, duplicates | Dedupe, parent expansion only if small, token budget | Budget too small → evidence dropped (we lost 2) |
| LLM ignores a chunk in the middle | Lost in the middle | Edge ordering; send fewer, better chunks | Order matters less for short contexts |
| Reranker too slow | Big model, big pool | Smaller model (MiniLM), smaller pool (20), batch | Run time grows as pool × chunk length |
| Rerank helps at k=3 but not k=8 | Expected: everything fits at k=8 | Pick k from the curve (the smallest k that holds quality) | Don't conclude "rerank is useless" from large k |

**Next →** [06 · Evaluation](06_rag_evaluation.md)
