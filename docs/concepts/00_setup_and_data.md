# 00 · Setup & real data

**Notebook:** [00_setup_and_data.ipynb](../../notebooks/00_setup_and_data.ipynb) · **Runs:** ~30 s (everything is cached after the first run) · **LLM calls:** 1

## The problem

A tax bot is only as good as its knowledge. If we write the content ourselves, the bot repeats our mistakes. If we copy random blogs, it repeats theirs. And tax facts **change every year**: the standard deduction under the new regime was ₹50,000 for AY 2024-25 and is ₹75,000 now.

So we need:
1. **Real, official** documents only (government sites, the Act itself).
2. For every document, **where it came from, which year it talks about, and who may see it**.
3. A **test set** whose answers we can prove from those documents. Otherwise we can never say whether a change "made it better".

## Input → Output

| Input (from the internet) | Output (on disk, used by every later notebook) |
|---|---|
| incometax.gov.in e-Filing help sitemap | `data/raw/efiling_help/*.md`, about 207 FAQ / user-manual pages, HTML→Markdown |
| incometaxindia.gov.in sitemap | `data/raw/itd_pdfs/*.pdf`, 306 PDFs (CBDT FAQs, form guidance notes) |
| India Code / the department | `data/raw/law/income_tax_act_2025.pdf` (686 pages) |
| Hugging Face `AgamiAI/Indian-Income-Tax-Returns` | `data/raw/private_itrs/`, 5 **synthetic** ITRs (real returns are personal data) |
| Written by hand, verified against the files | `data/eval/golden_qa.json`, 13 questions |
| — | `data/raw/corpus_index.json`: **one index of all 514 documents** |

```mermaid
flowchart TD
    S1[e-Filing sitemap.xml] -->|select help pages| H[polite_get<br/>wait before each request]
    S2[ITD sitemap] -->|select PDFs| H
    H --> M[HTML → Markdown<br/>headings + tables kept]
    H --> P[PDF saved as is]
    M --> META[metadata per doc:<br/>source_url, retrieved_on,<br/>act, assessment_years,<br/>latest_ay, access_level]
    P --> META
    LAW[Income-tax Act 2025 PDF] --> META
    META --> IDX[(corpus_index.json)]
    HF[Synthetic ITRs] --> PRIV[(private_itrs/<br/>owner_id = PAN)]
    IDX --> G[Golden set<br/>13 Q + evidence quote]
    PRIV --> G
    G --> V{verify_evidence:<br/>is every quote really<br/>in its file?}
```

## Concepts

### 1. Polite, parallel scraping
**What:** `polite_get` is the only function that touches the network. It waits before every request. `run_in_parallel` runs a few workers at once and **records failures instead of crashing**.
**Why:** government sites block aggressive crawlers, and one bad page out of 300 shouldn't kill the run.
**Real example:** the PDF step downloads 306 files. Any that fail are listed in `pdf_failures`, and the rest carry on.

### 2. Use the sitemap, don't guess URLs
**What:** a sitemap is an XML list of a site's pages, published for crawlers. We read it and keep only help pages.
**Why:** it is complete and official, and it doesn't break when the site's menus change.

### 3. HTML → Markdown, keeping structure
**What:** keep only the content `<div>`, and turn `<h2>/<h3>` into `##`/`###` and `<table>` into Markdown tables. Each FAQ question becomes a `###` heading.
**Why:** notebook 02 splits on these headings. If we flattened the page to plain text here, the structure would be lost for good.

### 4. Metadata is a feature
Every document records:

| Field | Example | Used later for |
|---|---|---|
| `act` | `ITA_2025` | "What does the **new** Act say?" (NB04 self-query) |
| `assessment_years` / `latest_ay` | `AY 2024-25` | Freshness: demote stale pages (NB03, NB05) |
| `access_level` | `public` / `ca_advisor` / `user_private` | RBAC (NB03 filters, NB09 enforcement) |
| `owner_id` | `DCVPP1790M` | Only the owner sees their return (NB09) |
| `source_url`, `retrieved_on` | — | Citations, audits |

**Real example:** only about 15 of the ~207 help pages mention AY 2026-27. Many still show old slabs, and `latest_ay` is how later notebooks spot them.

### 5. Golden set with *proven* answers
**What:** each question has an `answer`, an exact `evidence` sentence and the `evidence_path` file. `verify_evidence` asserts that the quote really exists in that file.
**Why:** if the expected answer were made up or out of date, every evaluation would measure against a mistake. The set deliberately includes **traps**: G10 (stale page), G11/G12 (access control), G13 (must refuse).

## Where in the notebook

| Concept | Step | Cell # | Cell id |
|---|---|---|---|
| Paths & settings | Step 1 | #3 | `f3e92c0f` |
| `polite_get` | Step 1 | #5 | `3cb3e33b` |
| `run_in_parallel` | Step 1 | #7 | `43e49a54` |
| Check Gemini works | Step 2 | #9–10 | `16a6999d` |
| Sitemap → help pages | Step 3 | #12–14 | `0c32afc5` |
| HTML → Markdown | Step 4 | #16–18 | `5a54960a` |
| `detect_assessment_years` | Step 4 | #20 | `dab7be8b` |
| Crawl all pages | Step 5 | #24–27 | `8964d144` |
| How fresh are the pages? | Step 5 | #29 | `57e43bae` |
| ITD PDFs + `access_level_for` | Step 6 | #31–36 | `d554ef83` |
| The Act | Step 7 | #38 | `61c4f9d6` |
| Save `corpus_index.json` | Step 8 | #40 | `8a9645f5` |
| Synthetic private ITRs | Step 9 | #42–43 | `0be7ab4b` |
| Golden set + `verify_evidence` | Step 10 | #45–48 | `40b14318` |
| Summary | Step 11 | #50 | `1e179633` |

## 🔧 If this needs to improve

| Symptom | Likely cause | What to try | Watch out for |
|---|---|---|---|
| The bot answers with old numbers | Stale pages in the corpus, `latest_ay` missing or wrong | Improve `detect_assessment_years` (also match "FY 2025-26", "tax year 2026-27"), and add newer official sources (Finance Act 2026, CBDT circulars) | Pages with **no** year (like the Act) are not stale. Don't drop them |
| A topic is never answered | That page was never scraped | Check `select_help_pages` filters and `web_failures`/`pdf_failures`, then add the URL pattern | Don't add blogs or news. Keep it official only |
| Tables come out garbled | HTML table with merged cells | Fix `html_table_to_markdown` for `rowspan`/`colspan` | Check G01 (the slab table) still passes |
| A CA-only doc is visible to taxpayers | `access_level_for` slug rule missed it | Add the slug pattern, re-run, and check NB09's leak test = 0 | RBAC bugs are silent: always re-run the leak test |
| An eval number jumps for no reason | A golden quote no longer matches after a re-scrape (the page changed) | `verify_evidence` fails, so update `evidence` from the new page | Never "fix" a golden answer from memory. Quote the file |
| The golden set feels too easy | Only 13 questions | Add questions per failure type (multi-hop, tables, freshness), each with evidence | Keep a balance: don't tune the system to 13 questions |

**Next →** [01 · Naive RAG](01_naive_rag.md)
