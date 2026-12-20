# 02 · Document parsing & chunking

**Notebook:** [02_document_parsing_and_chunking.ipynb](../../notebooks/02_document_parsing_and_chunking.ipynb) · **LLM calls:** 0

## The problem

Most RAG failures happen **before** the LLM is called. Two causes:
1. **Bad text extraction:** tables come out as one value per line, and invisible soft hyphens break words (`infrastruc-ture`).
2. **Chunks without context:** in NB01, a chunk from section 19 held "₹75,000", but never said *"Income-tax Act 2025, Section 19, Deductions from salaries"*. A question about the "standard deduction" has little to match, and the answer can't cite the section.

## Input → Output

| Input | Output |
|---|---|
| `corpus_index.json` (514 docs) + 5 private returns | `data/chunks/chunks.jsonl`: **4,912 structured chunks** |
| The Act PDF (686 pages) | 531 sections + 16 schedules → 1,488 chunks |
| 207 web pages | 1,275 chunks, one per FAQ question / heading |
| Department PDFs | 2,129 chunks; private ITRs: 20 |

Each chunk is `{"id", "text", "metadata"}`, and **every text starts with a context header**.

## The idea in one picture

```mermaid
flowchart TD
    subgraph Web [e-Filing page · Markdown]
        W[## ITR-2 FAQs<br/>### 3. What are the tax rates...] --> WH[MarkdownHeaderTextSplitter<br/>cut at headings]
        WH --> WC["ITR-2 FAQs > 3. What are the tax rates...<br/>Upto Rs. 4,00,000 - Nil ..."]
    end
    subgraph Law [Income-tax Act 2025 · PDF]
        L[686 pages] --> CL[clean_text<br/>soft hyphens, tabs]
        CL --> SEC[find section starts:<br/>margin heading + 'N.']
        SEC --> SP[long section → 1,500-char pieces]
        SP --> LC["Income-tax Act, 2025 - Section 19:<br/>Deductions from salaries.<br/>...Rs. 75,000..."]
    end
    WC --> J[(chunks.jsonl)]
    LC --> J
```

**The key idea: compare the same evidence in two chunks.**

| Naive chunk (NB01) | Structured chunk (NB02) |
|---|---|
| `after making the deductions in respect of sums of the nature mentioned in column B of the following Table…` | `Income-tax Act, 2025 - Section 19: Deductions from salaries.`<br/>`19. (1) The income chargeable under the head "Salaries"…` |
| Which Act? Which section? Unknown | Act, section, heading, page and `parent_id` are all in the text and the metadata |

## Concepts

### 1. Choosing a PDF parser
**What:** the same page parsed three ways: `pypdf`, `pymupdf` and `pdfplumber` (tables).
**Real example:** the "salient features" PDF has a 1961-vs-2025 table. `pymupdf` flattens it to one value per line (`Chapters 47 23 Sections 819 536…`), while `pdfplumber` returns real rows → Markdown table.
**Speed** (686-page Act): pypdf **6.4 s**, pymupdf **1.2 s**.
**Rule of thumb:** use a fast parser for body text and a table-aware parser for table pages.

### 2. Cleaning
`clean_text` removes `\u00ad` (soft hyphen), tabs and broken line wraps. **Why:** `infrastruc-ture` is not the same token as `infrastructure` for BM25 or for embeddings.

### 3. Structure-aware splitting
- **Web pages:** split at `##`/`###`. Each FAQ question becomes one chunk, prefixed with its **heading path** (`ITR-2 FAQs > 3. What are the tax rates…`).
- **The Act:** a section starts with a margin heading line, then `19.` followed by a tab. This finds **531 of 536** sections. The 6 with unusual layouts (194, 207, 352, 440, 473, 474) stay inside the previous section, so no text is lost.
- **Long sections:** some are huge (max 60,853 chars, median 1,584). They are split into 1,500-char pieces with 200 overlap, and **each piece repeats the header**.

### 4. Did chunking keep the evidence together?
For all 13 golden questions, the evidence sentence sat inside one chunk with **both** strategies (they are short sentences). So the gain is not "keeping the sentence" but **context**: the structured chunk says where it came from.

### 5. Semantic chunking
**What:** embed each sentence, and start a new chunk where neighbouring sentences are **less similar than 0.75** (the topic changed).
**Why:** cuts follow meaning, not character counts.
**Cost:** one embedding per sentence at index time, and the threshold needs tuning.

### 6. Small-to-big (parent–child)
**What:** index **small children** (400 chars) for precise matching, but return the **whole parent section** to the LLM.
**Real example:** "standard deduction … new regime" matches a small child, and the LLM gets *Section 19: Deductions from salaries (10,900 chars)*.

```mermaid
flowchart LR
    Q[question] --> C1[child 19-3<br/>400 chars] & C2[child 19-4]
    C1 -->|parent_id| P[Section 19<br/>whole text]
    C2 -->|parent_id| P
    P --> LLM
```

## Chunk size by source (real)

| Source | Chunks | Median chars | Max |
|---|---|---|---|
| Act (law) | 1,488 | 1,520 | 1,664 |
| Department PDFs | 2,129 | 1,223 | 1,322 |
| Web pages | 1,275 | 1,364 | 1,490 |

## Where in the notebook

| Concept | Step | Cell # | Cell id |
|---|---|---|---|
| Three PDF parsers | Step 2 | #6–8 | `06bac7c6`, `2a048c0f` |
| Parser speed | Step 2 | #10 | `859fcaa5` |
| `clean_text` | Step 3 | #12–13 | `6d998558` |
| Why fixed-size chunks fail | Step 4 | #15–16 | `d907f0dd` |
| Split web pages on headings | Step 5 | #19–21 | `b72370e7` |
| Find Act sections | Step 6 | #24–26 | `932356a1` |
| Section → chunks with header | Step 6 | #32–33 | `5a7ceaa2` |
| Schedules | Step 6 | #35–36 | `03d2e170` |
| Department PDFs + private returns | Step 7 | #38–39 | `3bf56766` |
| Evidence kept together? | Step 8 | #41–44 | `cf56f40e`, `49098b99` |
| Semantic chunking | Step 9 | #48–49 | `c18b644b`, `574bb396` |
| Parent–child retrieval | Step 10 | #51–54 | `93153af1` |
| Save `chunks.jsonl` | Step 11 | #56–57 | `5f33d577` |

## 🔧 If this needs to improve

| Symptom | Likely cause | What to try | Watch out for |
|---|---|---|---|
| Right doc retrieved, but the answer is missing a row of a table | The table was split or flattened | Table-aware parsing (pdfplumber / pymupdf `find_tables`); keep a whole table in one chunk | Very large tables → one huge chunk; split by row groups and repeat the header row |
| Chunks too vague, so retrieval is noisy | Chunks too big (one embedding averages many topics) | Smaller chunks + parent expansion (small-to-big) | Too small → no context; always keep the header |
| Retrieval finds the chunk, but the LLM lacks surrounding rules | Chunks too small | Raise `chunk_size`, add overlap, or expand to the parent (NB05) | More tokens per question = cost + "lost in the middle" |
| A section of the Act is missing or merged | The section-start regex missed an unusual layout | Inspect "numbers not found" (194, 207…), widen the regex | Test that 531 sections are still found and nothing is lost |
| Words broken or tokens odd | Hyphenation, ligatures, tabs | Extend `clean_text` | Re-run NB03 afterwards: chunks changed → **re-embed** |
| Semantic chunks too short or too long | Threshold not tuned | Change `threshold` (0.75), or use a percentile of the similarities | Costs one embedding per sentence |
| Cannot cite the page or section | Metadata lost during splitting | Carry `section`, `page`, `parent_id` through every splitter | Chroma metadata must be flat (strings/numbers) |

> **Any change here invalidates the vectors.** Run NB03 again to re-embed, then re-run the evals (NB03/NB06) to confirm it really helped.

**Next →** [03 · Embeddings & hybrid search](03_embeddings_and_hybrid_search.md)
