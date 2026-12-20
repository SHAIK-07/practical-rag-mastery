# 03 · Embeddings, vector indexes & hybrid search

**Notebook:** [03_embeddings_and_hybrid_search.ipynb](../../notebooks/03_embeddings_and_hybrid_search.ipynb) · **LLM calls:** 0 · **First run:** ~6 min (embedding), then cached

## The problem

Retrieval has to work for two very different kinds of question:
- **Paraphrases:** "Can I change regimes yearly?" vs the doc's "option to opt out of the new tax regime". Same meaning, different words. **Dense (vector) search** handles this.
- **Exact codes:** `44ADA`, `80CCD(1B)`, `Form 72`. To an embedding model these are just short, rare tokens. **Sparse (keyword, BM25) search** handles this.

We also need the search to **respect access and freshness**, and not to return five copies of the same FAQ.

## Input → Output

| Input | Output |
|---|---|
| `data/chunks/chunks.jsonl` (4,912 chunks from NB02) | `data/embeddings/BAAI__bge-small-en-v1.5__<texts hash>.npy`, a 4,912 × 384 matrix (cache; the name holds a hash of the chunk texts, so edited chunks are never served stale vectors: see notebook 10) |
| | `data/chroma_tax/`, collection `tax_chunks`, with `embed_model` recorded in its metadata |
| | `dense_search`, `bm25_search`, `rrf_fuse`, `hybrid_search`, which NB04–09 copy |

## The idea in one picture

```mermaid
flowchart LR
    Q[Question] --> T[tokenize<br/>keeps 80ccd 1b whole]
    Q --> E[embed query<br/>bge-small]
    T --> B[BM25<br/>exact words]
    E --> D[Dense<br/>Chroma HNSW]
    F{{Filters BEFORE ranking:<br/>access_level, freshness, act}} -.-> B
    F -.-> D
    B --> R[RRF fusion<br/>1/60+rank]
    D --> R
    R --> M[MMR<br/>drop near-copies] --> K[top-k chunks]
```

## Concepts

### 1. Why a local embedding model?
Gemini free tier: every chunk = 1 request, 100/min, ~1,000/day → **4,912 chunks ≈ 4.9 days** of quota (computed in cell #8), paid again on every re-chunk. Locally: **347 s**, free, no network.

### 2. Choosing the model (benchmarked once)
Six models, 5,788 chunks, 12 golden questions:

| Model | chunks/s | source@4 | source@10 | evidence@4 |
|---|---|---|---|---|
| potion-retrieval-32M | 12,799 | 6 | 8 | 4 |
| arctic-embed-s | 33.6 | 6 | 9 | 3 |
| **bge-small-en-v1.5 ✅** | 25.8 | **8** | **10** | **7** |
| granite-small-r2 | 18.3 | 8 | 10 | 7 |
| arctic-embed-m | 8.1 | 4 | 8 | 0 |
| embeddinggemma-300m | 6.0 | 8 | 10 | 8 |

bge-small is the best quality per second: almost the quality of the 300M model at 4× the speed.

### 3. Similarity: cosine vs dot vs Euclidean
Real output:
```
cosine    | normalised: same top 5 as cosine = True | un-normalised: same = True
dot       | normalised: same top 5 as cosine = True | un-normalised: same = False
euclidean | normalised: same top 5 as cosine = True | un-normalised: same = False
cosine top 3            : income_tax_act_2025.pdf, deductions-on-which-i-get..., individual__return-applicable-1.md
dot, un-normalised top 3: individual__return-applicable-2.md, income_tax_act_2025.pdf, ...
```
On **normalised** vectors all three give the same ranking. Without normalisation, the dot product favours long vectors and the ranking changes. **Rule:** normalise, then use cosine.

### 4. The same-model rule
A query embedded by a *different* 384-d model "fits" the stored vectors, but the results are nonsense. The numbers live in a different space. That's why Chroma records `embed_model`, and NB09's `KnowledgeBase` **refuses to start** on a mismatch.

### 5. Vector indexes: Flat, IVF, HNSW, PQ

```mermaid
flowchart TD
    FL["Flat: compare with all 4,912<br/>exact, 0.36 ms/query"]
    IVF["IVF: k-means into 64 clusters,<br/>search only nprobe nearest"]
    HN["HNSW: layered neighbour graph<br/>walk greedily, keep ef candidates"]
    PQ["PQ: compress each vector<br/>1,536 bytes → 8 bytes"]
```

| Index | Knob | Real result on our data |
|---|---|---|
| Flat | — | recall 1.0, 0.36 ms/query |
| IVF | `nprobe` 1 → 16 | recall **0.629 → 0.997** (compares 109 → 1,566 vectors) |
| HNSW (Chroma) | `ef_search` 2 → 50 | recall **0.953 → 0.996**, 0.14 → 0.20 ms |
| PQ | 8 sub-vectors | **192× smaller**, recall 0.561 (real systems re-rank the PQ shortlist) |

**Takeaway:** at 5k chunks any index is fine. The choice matters at millions of vectors.

### 6. BM25 (sparse search)
Scores by how often the **exact** query words appear, discounting common words. Our `tokenize` keeps legal codes whole:
`"deduction u/s 80CCD(1B) and section 44ADA"` → `['deduction','u','s','80ccd(1b)','and','section','44ada', …]`

### 7. Hybrid search: RRF and weighted fusion
- **RRF:** each list adds `1 / (60 + rank)`. It uses ranks only, so BM25 scores and cosine scores never have to be comparable. No tuning.
- **Weighted:** normalise both to 0–1, then `alpha·dense + (1−alpha)·bm25`. Needs tuning.

**Real results** (k = 8, out of 12):

| Retriever | source@8 | evidence@8 | Missed (evidence) |
|---|---|---|---|
| BM25 | 9 | 9 | G04, **G10**, G12 |
| dense | 9 | 9 | G04, **G07**, G12 |
| **hybrid (RRF)** | 9 | **10** | G04, G12 |
| weighted α=0.3 | 9 | 9 | |
| weighted α=0.7 | **11** | 10 | |

BM25 and dense fail on **different** questions, so fusing them wins. α=0.7 looks best, but it was tuned on 12 questions, so it may not hold up on new questions.

### 8. Metadata filtering (before ranking)
- **Access:** a taxpayer asking G11 gets only `public` chunks; the CA also gets `comprehensive-note-on-form-73.pdf`.
- **Freshness:** "Is the standard deduction 50,000?" Unfiltered, the top hit is the **AY 2024-25** FAQ stating ₹50,000. With `fresh_filter` it's gone, but none of the 4 remaining chunks states ₹75,000 either. A filter removes *wrong* answers; it can't add the *right* one (that's the Act's section 19; see NB05 4f).
- **Law only:** `act=ITA_2025, source_type=law` → section 19 chunks only.

### 9. MMR (Maximal Marginal Relevance)
Each pick = `λ·relevance − (1−λ)·similarity to the already-picked chunks`. With λ=1.0, "Which ITR should a salaried individual file?" returns the same page twice. With λ=0.5 the five chunks come from different pages.

## Where in the notebook

| Concept | Step | Cell # | Cell id |
|---|---|---|---|
| Load chunks | Step 2 | #5–6 | `a6d56e2b` |
| API quota maths | Step 3 | #8 | `a7328f2a` |
| Local model | Step 4 | #11–13 | `92f348ad` |
| Benchmark table | Step 5 | #14 | `11b4da92` |
| Embed the corpus (cached) | Step 6 | #16–18 | `1592cd2b` |
| Golden quality of dense | Step 6 | #20–23 | `97baf6b8` |
| Cosine / dot / Euclidean | Step 7 | #25–26 | `7a657fd6` |
| Same-model rule | Step 8 | #28–29 | `3ab1f3a3` |
| Flat | 9a | #34–36 | `d3f496c1` |
| IVF (k-means) | 9b | #38–40 | `48483442` |
| HNSW | 9c | #42–43 | `e7a9d6e0` |
| PQ | 9d | #45–47 | `3bb6aafd` |
| Build the Chroma collection | Step 10 | #50–53 | `5e2ddbdf`, `e6fa4992` |
| BM25 + tokenizer | Step 11 | #55–57 | `d9215f74`, `bde4189b` |
| Dense vs sparse | Step 12 | #59–60 | `4274cccf` |
| RRF / weighted / hybrid | Step 13 | #62–65 | `8cf62790`, `7a85801e` |
| Score all retrievers | Step 14 | #67–69 | `91182fd5`, `5d7be672` |
| `EnsembleRetriever` | Step 15 | #71–72 | `48a5a158` |
| Filters (access, fresh, law) | Step 16 | #74–79 | `f802ab26`, `f8984b93` |
| MMR | Step 17 | #81–82 | `b6f81494` |

## 🔧 If this needs to improve

| Metric / symptom | Likely cause | What to try | Watch out for |
|---|---|---|---|
| **recall@k / source@k low** | The right chunk is ranked beyond k | Raise k for the first pass (20–50), then rerank down (NB05); hybrid instead of a single retriever | Larger k → more noise to the LLM unless you rerank |
| Exact codes missed (`44ADA`, `Form 72`) | The tokenizer splits codes; dense blurs them | Check `tokenize` keeps codes whole; give BM25 more weight | Over-weighting BM25 hurts paraphrase questions |
| Paraphrases missed | Vocabulary gap | Better embedding model; multi-query / HyDE (NB04) | A new model = **re-embed everything** + update `embed_model` |
| Recall of ANN < exact search | Index knobs too low | Raise `ef_search` (HNSW) / `nprobe` (IVF) | Latency rises; measure recall vs flat as in Step 9 |
| Memory too big at scale | float32 vectors | PQ / scalar quantisation + re-rank the shortlist with full vectors | PQ alone dropped recall to 0.56 |
| Top-k full of near-duplicates | The portal repeats FAQs | MMR (λ ≈ 0.5–0.7) or dedupe (NB05) | Too low λ → irrelevant but "diverse" chunks |
| Stale answers | Similarity ignores dates | `fresh_filter` or demotion by `latest_ay` | A hard filter removed valid G07 evidence in NB05: prefer demotion |
| Wrong user sees a doc | Filter applied after ranking, or forgotten in one retriever | Filter inside **both** BM25 and dense, before ranking (NB09) | Test with a leak test for every role |
| Weighted fusion "wins" | Tuned on 12 questions | Prefer RRF until there is a larger eval set | That's overfitting the golden set |

**Next →** [04 · Query transformations](04_query_transformations.md)
