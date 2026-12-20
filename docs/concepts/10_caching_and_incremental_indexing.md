# 10 · Caching & incremental indexing

**Notebook:** [10_caching_and_incremental_indexing.ipynb](../../notebooks/10_caching_and_incremental_indexing.ipynb) · **Writes:** [src/tax_rag/caching.py](../../src/tax_rag/caching.py), [scripts/reindex.py](../../scripts/reindex.py), `data/cache/`, `data/eval/golden_labels.json` · **LLM calls:** 1

## The problem

1. **Everything is redone every time.** Re-running notebooks 00–03 re-parses 524 files and could re-embed 4,912 chunks, even when one page changed.
2. **A stale cache is worse than no cache.** Notebook 03 cached its vectors as `<model>.npy`. Edit one chunk and that file is still "found": old vectors, served silently.
3. **A cache key can leak data.** Cache retrieval results by the question alone, and the next person who asks the same thing gets the first person's results, **private tax return included**.
4. **"Similar" is not "the same".** "Maximum deduction under 80C?" and "…under 80D?" are 0.962 similar, but the answers differ.
5. **precision@k needs to know which chunks are right.** The golden set had evidence quotes, not chunk ids.

## Input → Output

| Input | Output |
|---|---|
| `data/raw/` (524 files) | `data/cache/manifest.json`: sha256 + size per file, and a diff (unchanged / changed / new / deleted) |
| Chroma `tax_chunks` (4,912 vectors) | `data/cache/embeddings.sqlite`: 4,902 vectors keyed by (model, kind, sha256(text)), seeded from Chroma with **0 embeddings** |
| `chunks.jsonl` | `data/cache/index_records.sqlite`: chunk id → text hash, so a sync writes only what changed |
| `golden_qa.json` + chunks | `data/eval/golden_labels.json`: the relevant chunk ids of every golden question, tied to the chunk set (`index_version`) |
| All of the above | `scripts/reindex.py`: one command, `--dry-run` to only report |

```
src/tax_rag/caching.py
├── hashing             sha256_text, sha256_file, stable_key, index_version
├── manifest            build_manifest, diff_manifest, find_duplicates
├── EmbeddingCache      (model, kind, sha256(text)) → float32 vector, in SQLite
├── IndexRecords        chunk id → text hash per collection; plan_sync, sync_collection
├── KVCache             namespaced key → JSON value, with hits and an optional TTL
├── SemanticCache       question vector → answer, only within the same access scope
└── label_golden        relevant chunk ids per golden question
```

## The idea in one picture

**At indexing time**, hashes decide what to redo:

```mermaid
flowchart TD
    SRC[Source files<br/>data/raw] --> H[sha256 manifest]
    H --> DIFF{Changed since<br/>last run?}
    DIFF -->|unchanged| SKIP[Skip: nothing to redo]
    DIFF -->|new or changed| PARSE[Parse + chunk again<br/>notebooks 00 and 02]
    PARSE --> EC{Text hash in the<br/>embedding cache?}
    EC -->|yes| REUSE[Reuse the stored vector]
    EC -->|no| EMB[Embed only this text]
    REUSE --> SYNC[Record manager sync<br/>add / update / delete]
    EMB --> SYNC
    SYNC --> CHROMA[(Chroma index)]
```

**At question time**, four caches can skip work, and every key says exactly what a hit depends on:

```mermaid
flowchart LR
    Q[Question] --> SC{Semantic cache<br/>cosine ≥ 0.95 and terms match?}
    SC -->|hit| ANS[Stored answer<br/>0 LLM calls]
    SC -->|miss| QV[Query vector cache]
    QV --> RC{Retrieval cache<br/>key has the access scope}
    RC -->|hit| CAND[Cached candidates]
    RC -->|miss| SEARCH[BM25 + dense search]
    SEARCH --> CAND
    CAND --> LC{Exact LLM cache<br/>same prompt?}
    LC -->|hit| ANS
    LC -->|miss| GEN[Gemini writes the answer]
    GEN --> STORE[Store for next time]
```

## Concepts

### 1. Hash the inputs, not the timestamps
A sha256 changes when even one byte changes, and never otherwise. Modification times lie (a re-download touches the file without changing it). Hashing all 524 files takes **0.7 s**, so it is cheap enough to do on every run.

The manifest diff gives four classes, and each has one action:

| Class | Action |
|---|---|
| unchanged | skip |
| changed | re-parse, re-chunk, then sync |
| new | parse, chunk, embed, add |
| deleted | delete its chunks from the index |

### 2. Duplicates
- **Files:** 0 groups. Every source file is unique.
- **Chunks:** 10 groups of identical texts. `FileITR-2Online.md` and `how-to-file-itr2-form.md` publish the same steps, so near-copies can take two slots in the top-k. The embedding cache stores each text once (4,902 vectors for 4,912 chunks).

### 3. The cache key must hold everything the value depends on
That is the whole lesson, applied four times:

| Cache | Key | Forgetting a part of it means… |
|---|---|---|
| NB03 vector file | model **+ hash of the texts** | edited chunks get old vectors (the bug fixed in NB03) |
| Embedding cache | model + kind (query / passage) + sha256(text) | bge embeds questions and passages differently: mixing them is wrong |
| Retrieval cache | queries + retrieval settings + **index version** + **access scope** | stale results after a re-index; **another user's private chunks** |
| LLM cache | model + full prompt (context included) | an answer built on old chunks is reused |

The **index version** is a hash of every chunk id and text. When any chunk changes, every key changes with it, so old entries simply stop matching: no manual invalidation.

### 4. Incremental index sync (a record manager)
Chroma can't tell which chunks changed. A small table can: `chunk id → text hash`.

`plan_sync` compares it with `chunks.jsonl`:
- **add**: an id it has never seen;
- **update**: the same id, but a different hash;
- **delete**: an id that is gone;
- **unchanged**: everything else.

Vectors come through the embedding cache, so only texts that are truly new are embedded. On the scratch copy of 50 chunks (1 edited, 1 added, 1 removed), the sync wrote 3 records and embedded 1 text.

### 5. The retrieval-cache leak
Asha asks about her own return. Her results (her ITR chunks, via the personal lane) are cached. Ravi asks the same question.

- **Key = question only:** Ravi is served 3 chunks of Asha's return, and so is Meera. For the CA-only form (G11), Asha and Ravi are served 6 CA-only chunks.
- **Key = question + access scope** (role, plus the PAN for a taxpayer): 0 leaks.

```mermaid
flowchart LR
    A[Asha asks about her return] --> K1[Key = question only]
    K1 --> C[(Cache holds Asha's ITR chunks)]
    R[Ravi asks the same question] --> K2[Key = question only]
    K2 --> C
    C --> LEAK[Ravi receives Asha's return]
    R --> K3[Key = question + access scope]
    K3 --> OWN[Ravi gets his own search]
```

The scope is what decides access, not the user's name. Two CA advisors may share entries; two taxpayers may not.

### 6. Exact LLM cache
Same model + same prompt → the stored reply. The prompt includes the retrieved context, so a re-indexed chunk changes the key by itself.

In the notebook, the first ask made 1 Gemini call (11.1 s) and the second made none. Its 3.4 s were retrieval, which still runs to build the prompt.

### 7. Semantic cache, and why it needs a guard

| Pair | Cosine |
|---|---|
| "what's the maximum deduction under section 80C" (a rewording) | 0.996 |
| Real rewordings ("How much can I claim at most under 80C?" etc.) | 0.867–0.925 |
| **80C vs 80D** | **0.962** |
| **AY 2026-27 vs AY 2025-26** | **0.962** |
| **new vs old regime** | **0.960** |
| ITR-1 vs ITR-4 | 0.921 |
| individuals vs companies | 0.943 |

**The wrong pairs score higher than real rewordings**: one changed code barely moves a 384-number vector. So similarity alone cannot tell them apart.

The guard requires the "terms that change the answer" to match: tokens with digits (`80c`, `2026`, `44ada`) and a few words such as old/new. In the notebook's cache test, a lower-case rewording was a hit at 0.994. Asking about **44AD** instead of **44ADA** scored 0.978 and was refused, because the guard terms `44ad` ≠ `44ada`.

It blocks 4 of the 5 wrong pairs. The fifth (individuals vs companies, 0.943) is blocked only by a threshold of 0.95.

At 0.95 the cache catches near-identical wording only. That is the honest trade-off: **use the exact cache first, and a semantic cache only with a high threshold and a guard.**

### 8. Golden labels: relevant chunk ids
A chunk is relevant if its text contains the golden evidence quote (spaces and case ignored). This is the same rule notebook 06 used, now frozen into `golden_labels.json` with the `index_version` it was made from:

- G05 has 6 relevant chunks, G03 has 5, G11 has 2, and the rest have 1.
- G13 has none: the right answer is a refusal.

If the chunk set changes, the version no longer matches. The app then recomputes the labels live, and `reindex.py` writes them again.

## Results (real)

| Check | Result |
|---|---|
| Hash 524 source files | 0.7 s; second run: 524 unchanged |
| Seed the embedding cache from Chroma | 4,902 vectors, 0 embedded, cached vector == Chroma vector |
| Embed all chunks through the cache | 4,902 hits, 0 misses (0.36 s) |
| …after editing one chunk | 4,901 hits, **1 miss** |
| Dry-run sync of the real index | 4,912 unchanged, 0 writes |
| Retrieval cache, key without scope | G12: Ravi and Meera get 3 of Asha's chunks; G11: Asha and Ravi get 6 CA-only chunks |
| Retrieval cache, key with scope | 0 leaks |
| Exact LLM cache | 1 call, then 0 |
| Precision/recall by hand (G05, hybrid + rerank) | k=3: P 1.0, R 0.5 · k=6: P 0.667, R 0.667 · k=12: P 0.417, R 0.833 |

## In the app

- **Experiments board:** four cache blocks (semantic, exact LLM, query vectors, retrieval) and the preset **Cached (NB10)**. Ask a question twice and the trace shows ⚡ HIT steps with 0 LLM calls. Turn off *access scope in the cache key*, ask as Asha and then as Ravi, and the step turns red: **LEAK**.
- **Golden metrics:** run a golden question on the board and a metrics card appears (P@k, R@k, MRR, NDCG). *Open metrics map* shows, metric by metric, which part of the run is compared with which part of the golden set, with the real numbers.
- **Data tab:**
  - Files (originals, sha256, chunks);
  - Chunks (exact text and hash);
  - Embeddings (the 384 numbers as a heatmap, where they are stored, neighbours);
  - Hashes (manifest diff, duplicates, records);
  - Cache (every entry and its hits);
  - Golden set (questions, evidence, relevant chunk ids, and the JSON on disk).

## Where in the notebook

| Concept | Step | Cell # | Cell id |
|---|---|---|---|
| Settings, load chunks + golden | Step 1 | #3–5 | `b347f1d0`, `10d59568` |
| Hashing + manifest (`%%writefile`) | Step 2 | #7–9 | `2b7232e2`, `15abba62`, `58597588` |
| Diff since last run, simulated edits | Step 3 | #11–14 | `14c7c9b9`, `92bd2c35`, `979125a3` |
| Duplicate files and chunks | Step 4 | #16 | `ab59804f` |
| The NB03 cache bug | Step 5 | #18–19 | `c247a7cb`, `467dc12c` |
| Embedding cache (`%%writefile`), seed from Chroma | Step 6 | #21–24 | `be163516`, `51791df9` |
| One edit = one embedding | Step 6 | #26–28 | `f83c2144`, `a624430c` |
| Record manager, plan + scratch sync | Step 7 | #30–35 | `941475be`, `dadc8fe6`, `19eee275`, `02677353` |
| Retrieval cache leak test | Step 8 | #37–41 | `a9cf094e`, `09f69bfb`, `04fc0192`, `bc7bda0e` |
| Exact LLM cache | Step 9 | #43–45 | `0b9bd1eb`, `c518232d` |
| Semantic cache: similarity table, guard | Step 10 | #47–53 | `0be3e4ed`, `24a476ae`, `432f9e57`, `8ae4833d` |
| Golden labels | Step 11 | #55–56 | `11f33212`, `cc5ac45f` |
| Precision/recall by hand | Step 11 | #58–59 | `b2634cad`, `6817d8da` |
| `scripts/reindex.py` | Step 12 | #61–62 | `39dbf46d`, `2a7ce554` |

## 🔧 If this needs to improve

| Symptom | Likely cause | What to try | Watch out for |
|---|---|---|---|
| **A cached result shows chunks the user may not see** (red LEAK step) | Key without the access scope | Keep `cache_scope` on; key on role + PAN, not the user name | Also re-check access on every hit (defence in depth) |
| Old answers after re-indexing | Index version not in the key | Every key holds `index_version` (done) | A TTL alone is not enough: it only shortens the window |
| Semantic cache gives a wrong answer | Threshold too low; the guard misses a word | Raise the threshold; add the word to `GUARD_WORDS`; prefer the exact cache | Lower thresholds look better on paraphrases and quietly break on codes |
| Semantic cache never hits | 0.95 is strict; rewordings score 0.87–0.93 | Normalise questions (case, punctuation) before hashing; cache query rewrites | Measure false hits on pairs like 80C/80D before lowering |
| Re-index embeds everything | Embedding cache empty, or the text changed (e.g. the context header) | Seed from Chroma (`seed_from_collection`); keep chunk headers stable | A model change must change the key (it does: model is in it) |
| Sync says "update" for everything | Records written for a different chunk set, or NB03 rebuilt the collection | Run `reindex.py`; it re-records what it writes | Upserts of unchanged texts are harmless but slow |
| Golden metrics shift after re-chunking | Labels made from the old chunk set | `reindex.py` re-labels; the app recomputes when versions differ | Check that evidence quotes still sit inside one chunk |
| The cache grows forever | No eviction | `KVCache.clear(ns)`; add a TTL (`get(..., ttl=)`) or an LRU by `last_hit` | Never cache refusals caused by an outage |

**Next:** this is the last notebook. Back to the [whole journey](README.md).

[← Back to all guides](README.md)
