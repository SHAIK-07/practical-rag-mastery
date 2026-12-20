# 04 · Query transformations

**Notebook:** [04_query_transformations.ipynb](../../notebooks/04_query_transformations.ipynb) · **LLM calls:** ~1 per question per technique (~90 for the full scoring run)

## The problem

Retrieval only sees the query, and users write bad queries:
- **Follow-ups** that only make sense with the chat history: *"And if I also have an 80,000 gain from equity mutual funds?"*
- **Their own words** instead of the document's: "change regime" vs "opt out of section 115BAC".
- **Several questions in one** (multi-hop): G04 needs the ITR-1 income limit **and** the LTCG exclusion **and** the 112A threshold.
- **Implicit filters:** "What does the *2025 Act* say…" should restrict the search, not just add words.

**Fix:** let an LLM **rewrite the question before retrieval**.

## Input → Output

| Input | Output |
|---|---|
| The question (+ chat history) | One or more better search queries, or a metadata filter |
| `hybrid_search` from NB03 (baseline: source 9/12, evidence 10/12) | A scoreboard: which rewrite helps on our golden set |

## The idea in one picture

```mermaid
flowchart TD
    Q[User question] --> W{Which transformation?}
    W -->|follow-up| RW[Conversational rewrite<br/>→ standalone question]
    W -->|vocabulary gap| MQ[Multi-query<br/>→ 3 rephrasings]
    W -->|Q looks unlike docs| HY[HyDE<br/>→ fake answer to search with]
    W -->|too specific| SB[Step-back<br/>→ + a broader question]
    W -->|multi-hop| DC[Decomposition<br/>→ 2-4 sub-questions]
    W -->|names a source| SQ[Self-query<br/>→ query + filter]
    RW & MQ & HY & SB & DC --> S[hybrid search<br/>each query]
    SQ --> F[filtered search]
    S --> R[RRF fuse] --> K[top-k]
    F --> K
```

## Concepts with real examples

### 1. Conversational rewrite
History: *"I'm salaried with 18 lakh. Can I file ITR-1?"* → follow-up *"And if I also have an 80,000 gain from equity mutual funds?"*
- **Raw follow-up** retrieves `income_tax_act_2025.pdf`, `deductions-on-which…` ❌
- **Rewritten:** *"Can a salaried individual with an income of 18 lakh and an 80,000 gain from equity mutual funds file ITR-1 for AY 2026-27?"* → `individual__return-applicable-1.md` ✅

**This one isn't optional** in a chat product.

### 2. Multi-query
"Can I switch regimes every year?" → `['can salaried individual switch between old and new tax regime every year', 'section 115BAC switch frequency…', 'opt in and opt out rules…']`. Search each and fuse with RRF.

### 3. HyDE (Hypothetical Document Embeddings)
Questions and answers look different. Ask the LLM to **write a fake FAQ answer**, then embed *that*. It looks like the docs we want. The fake text may contain wrong numbers ("Income Tax Act, 1961"…). That's fine: it is only used for searching and never shown.

### 4. Step-back
*"I earn 18 lakh and 80,000 LTCG. Can I use ITR-1?"* → *"What are the eligibility criteria and restrictions for filing ITR-1 regarding income sources and capital gains?"* Search both.

### 5. Decomposition (multi-hop)
G04 → three sub-questions:
- What are the eligibility conditions to file ITR-1 for AY 2026-27?
- Is a salaried individual with total income of Rs. 18 lakh eligible?
- Does LTCG under section 112A disqualify an individual from ITR-1?

### 6. Self-query: words → metadata filter
*"What does the Income-tax Act, 2025 itself say about the standard deduction?"* → `query='standard deduction on salary'`, filter `{act: ITA_2025, source_type: law}` ✅

**The danger** (real output): the LLM invents filters nobody asked for:

| Q | LLM's filter | Answer actually lives in |
|---|---|---|
| G01 slabs "AY 2026-27" | `act = ITA_2025` | an e-Filing FAQ (no act tag) ❌ |
| G02 87A rebate | `ITA_2025 AND law` | an e-Filing FAQ ❌ |
| G03 "section 80D" | `ITA_1961 AND law` | an e-Filing page ❌ |

A filter runs **before** ranking, so once the right page is filtered out nothing can bring it back. **Guard:** keep a filter only if the user's own words name it ("2025" + "Act").

## Results (real, k = 8, out of 12)

| Technique | source | evidence |
|---|---|---|
| **hybrid (baseline)** | 9 | **10** |
| multi-query | 8 | 8 |
| HyDE | 8 | 9 |
| step-back | 8 | 8 |
| decomposition | **11** | 9 |
| self-query | 3 | 4 |
| self-query (guarded) | 6 | 8 |

**Honest reading:** on our questions **no rewrite beat the baseline on evidence**. Our golden questions already use the documents' words. Decomposition found the right *document* most often. Rewrites pay off when users' words differ from the docs'. Also, LLM output varies between runs, so ±1 is noise.

```mermaid
quadrantChart
    title Cost vs benefit on our golden set
    x-axis Low extra cost --> High extra cost
    y-axis Hurts --> Helps
    quadrant-1 Worth it when needed
    quadrant-2 Use always
    quadrant-3 Avoid
    quadrant-4 Avoid unless proven
    Follow-up rewrite: [0.2, 0.9]
    Decomposition: [0.55, 0.6]
    HyDE: [0.45, 0.4]
    Multi-query: [0.6, 0.3]
    Step-back: [0.5, 0.3]
    Self-query unguarded: [0.4, 0.05]
    Self-query guarded: [0.45, 0.4]
```

## Where in the notebook

| Concept | Step | Cell # | Cell id |
|---|---|---|---|
| Shared setup (BM25, dense, RRF, LLM, scoring) | Setup | #3–9 | `c0491df4`, `cb693003`, `c56fba20` |
| Baseline | Step 1 | #11 | `00f0666e` |
| `ask_llm` helper | Step 2 | #13 | `174ecbaf` |
| Conversational rewrite | Step 3 | #15–16 | `5c8a3347`, `7573b84d` |
| Multi-query | Step 4 | #18–20 | `16274a7e`, `90821086` |
| HyDE | Step 5 | #22–23 | `f284e5c9` |
| Step-back | Step 6 | #25–26 | `3b269dfd` |
| Decomposition | Step 7 | #28–30 | `9551aec6`, `b4eb387e` |
| Self-query (`SearchPlan`, `to_where`) | Step 8 | #32–35 | `e9a59ca8`, `8f6a9b95` |
| The danger + `guard` | Step 8 | #37–40 | `3f05a4a1`, `f450e57f` |
| Scoreboard | Step 9 | #42–43 | `cfa050fb` |

## 🔧 If this needs to improve

| Symptom | Likely cause | What to try | Watch out for |
|---|---|---|---|
| Follow-up questions retrieve junk | No standalone rewrite | Always rewrite when there is history | Rewriting a question that was already standalone can drop details: keep the original query too |
| Rewrites make recall **worse** | Rewrites drift from the user's intent and add noise to RRF | Always include the original query in the fusion; give it more weight | That's what happened here: measure before adopting |
| Multi-hop questions (G04) fail | A single query can't match 2–3 facts | Decomposition; or answer sub-questions in parallel (NB08 `Send`) | More calls and latency; cap at 2–4 parts |
| Self-query removes the right page | The LLM invents filters | `guard()` (keep only filters named in the user's words); fall back to no filter if results are empty | Never run a filter you can't explain to the user |
| HyDE retrieves the wrong year | The fake answer uses the LLM's (old) knowledge | Combine with BM25 on the original question (as done); add the year to the prompt | Never show the HyDE text to the user |
| Cost / latency too high | One extra LLM call per technique per question | Apply rewrites **only** when the first retrieval looks weak (graded, NB08), or use a router (NB07) | Free tier: 10/min, 500/day |
| Scores jump between runs | LLM non-determinism | Run 2–3 times and average; a bigger golden set | Don't pick a winner on ±1 out of 12 |

**Next →** [05 · Reranking & compression](05_reranking_and_compression.md)
