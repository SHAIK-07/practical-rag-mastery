# 08 · Advanced LangGraph patterns

**Notebook:** [08_advanced_langgraph_patterns.ipynb](../../notebooks/08_advanced_langgraph_patterns.ipynb) · **LLM calls:** ~40

## The problem

NB07's graph runs straight through: **if retrieval is bad, the answer is bad**, and nobody notices. Real assistants must:
1. **Check their own work:** were the chunks relevant? Is the answer grounded? (CRAG, Self-RAG)
2. **Do independent work in parallel:** a multi-hop question has independent parts. (`Send`, map-reduce)
3. **Pause and ask the user** when information is missing, then **resume**. (`interrupt` + checkpointer)
4. **Follow links** that similarity can't see: section 19 only makes sense with section 202. (Graph RAG)

## Input → Output

| Input | Output |
|---|---|
| `hybrid_search`, the rate-limited LLM | Three graders (structured output): chunk relevance, groundedness, usefulness |
| | A self-correcting graph (CRAG + Self-RAG) |
| | A fan-out graph using `Send` |
| | A pausable graph using `interrupt` + `InMemorySaver` |
| Act chunks (`section` metadata) | A `networkx` graph of the Act's cross-references (Graph RAG) |

## 1. CRAG + Self-RAG: a graph that checks itself

```mermaid
flowchart TD
    S([START]) --> RET[retrieve<br/>hybrid top 6]
    RET --> GR{grade<br/>which chunks are relevant?}
    GR -->|some relevant| GEN[generate]
    GR -->|none & attempts < 2| RW[rewrite query]
    GR -->|none & attempts = 2| GU[give up:<br/>'not enough information']
    RW --> RET
    GEN --> CHK{Self-RAG checks}
    CHK -->|not grounded & gens < 2| GEN
    CHK -->|grounded but doesn't<br/>answer & attempts < 2| RW
    CHK -->|ok| E([END])
    GU --> E
```

- **CRAG (Corrective RAG):** grade the *retrieval*. If nothing is relevant, rewrite the query and search again.
- **Self-RAG:** grade the *answer*. Is it grounded in the chunks (hallucination check)? Does it answer the question (usefulness check)?
- `generate → generate` is the Self-RAG retry.
- **Every loop has a hard stop:** `MAX_SEARCHES = 2`, `MAX_GENERATIONS = 2`.

**Real traces:**
```
Q: verify deadline?                      ← vague on purpose
   retrieve → grade: 3/6 relevant → generate → ✅ (7 days for ERI requests, 30 days for ITR …)

Q: What is the 2025 US IRS 401(k) contribution limit?
   retrieve → grade: 0/6 relevant
   rewrite → "income tax India provident fund contribution limit section 80C 2025"
   retrieve → grade: 0/6 relevant
   give up → "I don't have enough information…"   ✅ correct refusal, bounded loop
```

## 2. Parallel sub-queries with `Send` (map-reduce)

```mermaid
flowchart LR
    S([START]) --> P[plan<br/>split into sub-questions]
    P -->|Send| A1[answer_part 1]
    P -->|Send| A2[answer_part 2]
    P -->|Send| A3[answer_part …]
    A1 --> C[combine<br/>reducer: operator.add]
    A2 --> C
    A3 --> C
    C --> E([END])
```

- `Send(node, state)` launches one copy of a node **per item**, with a dynamic count.
- A **reducer** (`Annotated[list, operator.add]`) merges the parallel results instead of overwriting them.

**Real example, G04** (18L salary + ₹80k LTCG: ITR-1?), split into:
1. *What are the eligibility criteria for filing ITR-1 regarding total income and salary?*
2. *Does LTCG under section 112A disqualify a taxpayer from ITR-1?*

→ **"Yes, you can file ITR-1… LTCG is ₹80,000, which does not exceed the ₹1,25,000 threshold."** ✅ This is the multi-hop question that plain RAG failed in NB01–NB06.

## 3. Human-in-the-loop with `interrupt`

```mermaid
sequenceDiagram
    participant U as User
    participant G as Graph (thread "user-42")
    participant CP as Checkpointer
    U->>G: How much tax will I pay under the new regime?
    G->>G: extract_income → no salary found
    G->>CP: save state
    G-->>U: PAUSED: "What is your gross annual salary?"
    U->>G: Command(resume="about 14 lakh a year")
    CP-->>G: restore state
    G-->>U: New regime tax on Rs. 1,400,000: Rs. 81,900
```

- `interrupt(question)` stops the graph and returns the question to the caller.
- The **checkpointer** saves the state under a `thread_id`.
- `Command(resume=answer)` on the **same thread_id** continues from exactly that point.
- In the web app, this is what turns "I need more information" into a conversation instead of a dead end.

## 4. Graph RAG: follow the Act's cross-references

Sections cite each other ("computed under section 202(1)"). Similarity search can't see that link, but a graph can.

```mermaid
flowchart LR
    Q[standard deduction<br/>section 19?] --> D[dense search<br/>law only]
    D --> S19[Section 19<br/>Deductions from salaries]
    S19 -->|cites| S202[Section 202<br/>New tax regime]
    S19 -->|cites| S4[Section 4<br/>Charge of income-tax]
    S19 -->|cites| S157[Section 157<br/>Relief, salary in arrears]
    S19 -->|cites| S3[Section 3]
```

**Real numbers:** 547 sections + schedules; the graph has **479 sections with 1,479 references**. Most-cited: s.2 (definitions, 72), s.263 (65), s.3 (28).
`graph_expand` adds the cited sections (s.202, s.4, s.157) to the three section-19 chunks. Section 202 is what tells the LLM *which* regime the ₹75,000 applies to.

**Graph RAG in general:** build entities and relations (here, sections and "cites"), then retrieve by similarity **and** by following edges. It's useful for law, policies and codebases, anywhere documents reference each other.

## Where in the notebook

| Concept | Step | Cell # | Cell id |
|---|---|---|---|
| Graders (`RelevantChunks`, `YesNo`) | Step 1 | #11–13 | `af407de3`, `61d88815` |
| State + loop limits | Step 2 | #15–16 | `4b0606c9`, `05bcf897` |
| Nodes: retrieve, grade, rewrite, generate, give_up | Step 2 | #18–20 | `829ba055`, `857c6ce3`, `496399c0` |
| Conditional edges | Step 2 | #22–23 | `da17323d`, `d569622b` |
| Build CRAG / Self-RAG | Step 2 | #24–25 | `8dd903e9` |
| Watch it self-correct | Step 3 | #27–28 | `b5c300a6` |
| `Send` fan-out | Step 4 | #30–34 | `24e473c5`, `b2c32bf6` |
| `interrupt` + resume | Step 5 | #36–41 | `3dd8a04a`, `04fe60a9` |
| Reference graph | Step 6 | #43–45 | `7c534667` |
| `graph_expand` demo | Step 6 | #46–47 | `36a3ad31`, `e6a20916` |

> These ids are for the rebuilt notebook that is being re-run. If a cell id isn't found, use the Step heading.

## 🔧 If this needs to improve

| Symptom | Likely cause | What to try | Watch out for |
|---|---|---|---|
| Grader marks good chunks irrelevant → needless rewrites | Strict grader prompt; tiny model | Give the grader the question + the "why"; allow "partially relevant"; batch-grade 6 chunks in one call (as done) | Each grader call costs quota; log grader decisions |
| Endless or long loops | No / high limits | Hard caps (2 searches, 2 generations), and a `give_up` path | Always test with an out-of-scope question (401k) |
| Self-RAG says "not grounded" for correct answers | Paraphrase vs strict check | Ask for claim-level support (as in NB06), not exact wording | A false "not grounded" causes a regenerate → more cost |
| Fan-out answers contradict each other | Sub-questions answered in isolation | The combine step must reconcile and cite; pass the original question to every part | Too many parts → rate limits (10/min) |
| HITL loses context after resume | A different `thread_id`, or no checkpointer | Same `thread_id` per conversation; a persistent checkpointer (SQLite/Postgres) in the app | `InMemorySaver` forgets on restart |
| Graph RAG adds irrelevant sections | Very common hubs (s.2 definitions, cited 72×) | Skip hub nodes, cap `max_extra`, rank neighbours by similarity to the question | Expanded text eats the token budget (NB05) |
| References missed | Regex only catches "section N" | Also parse "sub-section", "clause", "Schedule", ranges ("sections 10 to 12") | Check the edge count after each regex change |

**Next →** [09 · Production & RBAC](09_production_pipeline_and_rbac.md)
