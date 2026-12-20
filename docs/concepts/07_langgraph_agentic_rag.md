# 07 · Agentic RAG with LangGraph

**Notebook:** [07_langgraph_agentic_rag.ipynb](../../notebooks/07_langgraph_agentic_rag.ipynb) · **LLM calls:** ~15

## The problem

Not every question is a document lookup:

| Question | What it really needs |
|---|---|
| "What are the new regime slab rates?" | **Search** the documents |
| "My salary is 14 lakh. How much tax in the new regime?" | **Arithmetic.** LLMs are bad at it, and a wrong number is a disaster in tax |
| "How much tax do I need to pay?" | **A clarifying question.** We don't know the income |
| "What is the US 401(k) limit?" | **A polite refusal** (out of scope) |
| "Old or new regime for me, with 80C and a home loan?" | **Several steps:** look up the rules, compute twice, compare |

A single "retrieve → generate" pipeline handles only the first row. We need **routing** and **tools**.

## Input → Output

| Input | Output |
|---|---|
| The question | A route: `knowledge_base` / `calculator` / `clarify` / `out_of_scope` |
| Tax rules from `individual__return-applicable-1.md` + Act s.19 | `compute_tax()`: deterministic Python, every constant traced to a source |
| `hybrid_search` (NB03) | Two LangChain **tools**: `search_tax_documents`, `calculate_income_tax` |
| | A compiled **LangGraph** app + a **ReAct agent** (`create_agent`) |

## Two designs side by side

```mermaid
flowchart TD
    subgraph G [StateGraph · fixed, inspectable flow]
        S([START]) --> R{router<br/>structured output}
        R -->|knowledge_base| RET[retrieve] --> GEN[generate] --> E([END])
        R -->|calculator| CAL[calculator<br/>extract income → compute_tax] --> E
        R -->|clarify| CLA[ask for salary,<br/>regime, deductions] --> E
        R -->|out_of_scope| OOS[polite refusal] --> E
    end
```

```mermaid
sequenceDiagram
    participant U as User
    participant A as Agent (LLM)
    participant S as search_tax_documents
    participant C as calculate_income_tax
    U->>A: 14L salary, 1.5L 80C, 2L home-loan interest. Which regime?
    A->>S: "standard deduction salary AY 2026-27"
    S-->>A: [1] individual-business-profession.md ...
    A->>S: "standard deduction new tax regime AY 2026-27"
    S-->>A: [1] individual__return-applicable-2.md ...
    A->>C: salary=14L, deductions=3.5L, regime=old
    C-->>A: total_tax 1,17,000
    A->>C: salary=14L, regime=new
    C-->>A: total_tax 81,900
    A->>U: New regime saves ₹35,100
```

- **StateGraph:** you decide the path, and each step is a node you can test, log and stream.
- **Agent (ReAct):** the LLM decides which tool to call next, in a loop, until it can answer. Flexible, but less predictable.
- **Real systems mix both:** a fixed graph, with an agent inside one node.

## Concepts with real examples

### 1. Tax rules as data, each with its source
Slabs, the 87A rebate and 4% cess come from the official AY 2026-27 page. The standard deduction (₹75,000 new / ₹50,000 old) comes from Act 2025 section 19. `verify_rules_against_source()` checks the exact phrases exist in the files:
```
'Up to ₹ 4,00,000 | Nil': True
'₹ 60,000 | Taxable income shall not exceed 12,00,000': True
'Health & Education cess @ 4%': True
```
Scope: resident individuals below 60 with income up to ₹50L. Surcharge and marginal relief are not modelled.

### 2. The calculator (real output, new regime)

| Salary | Taxable (−₹75k) | Slab tax | 87A rebate | Cess 4% | **Total** |
|---|---|---|---|---|---|
| 12,00,000 | 11,25,000 | 52,500 | −52,500 | 0 | **0** |
| 12,75,000 | 12,00,000 | 60,000 | −60,000 | 0 | **0** |
| 14,00,000 | 13,25,000 | 78,750 | 0 | 3,150 | **81,900** |
| 25,00,000 | 24,25,000 | 3,07,500 | 0 | 12,300 | **3,19,800** |

Worked example for 13.25L: 4–8L @5% = 20,000; 8–12L @10% = 40,000; 12–13.25L @15% = 18,750 → **78,750** + 4% cess = **81,900**.
Old regime (14L − 50k − 3.5L deductions = 10L taxable): 12,500 + 1,00,000 = 1,12,500 + cess → **1,17,000**.

### 3. Tools
A tool = a typed Python function + a **docstring the LLM reads** to decide when and how to call it. `calculate_income_tax.invoke({"salary": 1_400_000})` → `{'total_tax': 81900, …}`.

### 4. Router with structured output
`llm.with_structured_output(Route)` returns a typed choice, with no string parsing. Real results: slabs → `knowledge_base`, 14 lakh → `calculator`, "How much tax?" → `clarify`, 401(k) → `out_of_scope`. ✅ 4/4.

### 5. State, nodes, edges
- **State:** a shared `TypedDict`. Each node returns only the keys it changes.
- **Conditional edge:** reads the state (`route`) to pick the next node.
- **Streaming:** `app.stream(...)` shows each node as it runs: `[router] route` → `[calculator] tax_result, answer`.

## Where in the notebook

| Concept | Step | Cell # | Cell id |
|---|---|---|---|
| Rules as data + verification | Step 1 | #9–10 | `08af555c`, `6b0fb768` |
| `slab_tax`, `compute_tax` | Step 1 | #11–14 | `7aefe76f` |
| Tools | Step 2 | #16–18 | `1f742120`, `ab46feaf` |
| Router | Step 3 | #20–22 | `aa0eeec1`, `6b1c0b93` |
| State | Step 4 | #24 | `2b558b02` |
| Nodes | Step 4 | #26–29 | `9717fb3d`, `35a58422`, `1697ccdf` |
| Build the graph + Mermaid | Step 4 | #31–32 | `c1ad5dbf` |
| Run & stream | Step 5 | #35–36 | `d13625f9` |
| ReAct agent + trace | Step 6 | #38–40 | `23953279`, `140a72ca` |

## 🔧 If this needs to improve

| Symptom | Likely cause | What to try | Watch out for |
|---|---|---|---|
| Wrong route (a tax question sent to search) | Vague route descriptions | Improve the `Route` field descriptions; add few-shot examples; log routes and build a small routing test set | Measure **routing accuracy** separately from answer quality |
| Tax amount wrong | A rule changed or is out of scope (surcharge, senior citizen) | Update the constants **from the source file**, re-run `verify_rules_against_source`, add unit tests per slab edge (12L, 12.75L…) | Never let the LLM do the arithmetic itself |
| Income extracted wrongly ("14 lakh" → 14) | Parsing units | A typed `TaxInput` with clear descriptions; validate the range; ask when unsure | Lakh / crore / comma formats |
| Agent loops or calls tools too often | Open-ended ReAct | Cap iterations; give clearer tool docstrings; move the fixed parts into the graph | Every tool call = an LLM call = quota |
| Agent does arithmetic itself | The prompt allows it | System prompt: "always use calculate_income_tax"; check the trace | Hard to guarantee: prefer graph nodes for critical steps |
| Too many clarifying questions | Router too cautious | Tune the clarify criteria; carry known facts in the state | Asking is better than guessing in tax |
| Out-of-scope answered anyway | No refusal route or a weak prompt | Explicit `out_of_scope` route + grounded prompt | Test with G13-style questions |

**Next →** [08 · Advanced LangGraph patterns](08_advanced_langgraph_patterns.md)
