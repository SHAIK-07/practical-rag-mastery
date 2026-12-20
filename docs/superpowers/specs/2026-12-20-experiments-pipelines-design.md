# Experiments: named pipelines, saved runs, compare anything

Date: 2026-12-20 · Status: draft for approval

## Why

The Experiments tab exists to compare two or more RAG pipelines. Today it can't do that well:

- The board holds one unnamed pipeline, kept only in this browser (`localStorage` key `rag-board-v1`).
- **Run question** is never saved (`/api/experiments/run` runs on an `InMemorySaver` and forgets).
- Only golden-set runs are saved (`experiment_runs`), under a name made from the blocks.

The user wants to name pipelines, run the same question on them and compare what came back (chunks, ranks, answer, cost). They also want to run the golden set on the same pipelines and compare the evals. Every past run should stay in a history list, like Chat sessions.

They want both ways of working:

- **Over time:** build one pipeline today and run it. Build another tomorrow and run it. Then pick the two runs from history and compare them.
- **Side by side:** build several pipelines, tick them, run one question (or the golden set) on all of them at once, and see the comparison straight away.

## Goals

1. **Named pipelines** saved on the backend. You can create, rename, duplicate and delete them, and switch between them as tabs above the board. Editing the board edits the active pipeline, with autosave.
2. **Every run is saved:** question runs and golden-set runs alike. A run keeps a snapshot of the pipeline's config and name as they were at run time.
3. **Run on several pipelines at once.** The toolbar has a "Run on" picker (default: the active pipeline). Runs launched together share a `group_id` and reopen together.
4. **History** of all runs in the Results sheet. It is grouped by day (Today / Yesterday / Earlier, like the session list), one entry per group. An entry is titled by its question (or "Golden set") and lists its pipelines.
5. **Compare any runs:** a group opens as a comparison. Ticking runs from different groups compares them too.
   - **Question runs:** one column per run, showing:
     - the answer;
     - the top-k chunks rank by rank, each marked shared (with its rank in the other runs) or unique to this run;
     - time and LLM calls;
     - golden metrics, when the question is a golden one;
     - a "trace" button that opens the run's steps.
   - **Golden runs:** the scoreboard and question-by-question grid that exist today (`board/Results.tsx`).
6. **"Pipeline changed since" tag** on a run whose snapshot no longer matches its pipeline. A run whose pipeline was deleted shows "pipeline deleted" and still opens.

## Non-goals

- No change to retrieval, scoring or the LLM call counter. The numbers `test_retrieval.py` pins must not move.
- No multi-turn conversations per pipeline. If the clarify route pauses a run, it is saved when it finishes after the reply.
- No editing of past runs and no sharing.
- No merging of Chat sessions with experiment runs.

## Anti-goals (it fails even if it works)

- A comparison that mixes runs of different questions without saying so.
- Old runs that silently show the current pipeline instead of the config they actually ran.
- Running N pipelines that quietly spends N× the Gemini calls. The Run button shows the summed estimate, as it does today for one pipeline.
- The candy look: follow the refined-glass rules in CLAUDE.md.

## Approaches considered

1. **Backend tables for pipelines and runs (chosen).** Two new tables in `data/app/app.sqlite`. History survives browser resets and matches how Chat sessions are stored.
2. **Everything in `localStorage`.** Less backend work, but history disappears with browser data, which is the opposite of "go back tomorrow and compare". Rejected.
3. **Reuse Chat sessions (one per pipeline).** Sessions already have a config and trace, but golden runs and cross-pipeline comparison don't fit a conversation, and experiments would mix into the Chat list. Rejected.

## Design

### Storage (`backend/app/store.py`)

```
pipelines(id, name, board_json, config_json, created_at, updated_at)
runs(id, group_id, kind, pipeline_id, pipeline_name, persona, question, config_json, result_json, created_at)
```

- **`board_json`** holds the nodes and edges in the same shape as `rag-board-v1` today, so the board round-trips exactly.
- **`config_json`** is the compiled `PipelineConfig`. The server fills it with defaults on read, as `store._session` does.
- **`kind`** is `question` or `golden`. `question` is NULL for golden runs.
- **`result_json`:**
  - question run: `{answer, citations, steps, top, metrics?, llm_calls, ms, error?}`. `top` holds the final top-k chunk rows (`engine.describe`). `steps` is the full trace, so the run can be replayed in the trace view.
  - golden run: `{summary, rows}`, as `experiment_runs` stores them today.
- **Migration:** on startup, copy every `experiment_runs` row into `runs` (`kind='golden'`, `pipeline_id` NULL, `group_id` = its own id) with `INSERT OR IGNORE`. The old table stays untouched, so rolling back loses nothing.

### API (`backend/app/routers/experiments.py`)

- **`GET/POST /api/pipelines`** and **`PATCH/DELETE /api/pipelines/{id}`**. PATCH saves the name, board and config.
- **`POST /api/experiments/run`** gains optional `pipeline_id`, `pipeline_name` and `group_id`. When the graph finishes (not paused), the server saves the run and sends `{"type":"saved","run":…}` before closing the stream. `/resume` saves the same way. Without `pipeline_name` it still runs and saves under "Untitled", so existing tests keep passing.
- **`POST /api/experiments`** (golden) gains `pipeline_id`, `pipeline_name` and `group_id`, and saves into `runs`.
- **`GET /api/runs`** returns the history: lightweight rows (no `steps` or `rows`). **`GET /api/runs/{id}`** returns the full run. **`DELETE /api/runs/{id}`** and **`DELETE /api/runs/group/{group_id}`** delete.

### Frontend

- **Pipeline tabs** above the board, in the board panel:
  ```
  [● Hybrid + Rerank] [Dense] [+ New]
  ```
  - Double-click a tab (or use its menu) to rename it. The menu also has duplicate and delete.
  - **+ New** starts from a preset or from a copy of the current pipeline.
  - Autosave is debounced at 500 ms.
  - First load with no pipelines on the server: the current `rag-board-v1` board becomes "My pipeline". Otherwise the "Hybrid + Rerank" preset becomes "Pipeline 1".
- **Toolbar:**
  ```
  [persona] [question…] Run on: [☑ Hybrid+Rerank ☑ Dense ▾] [Run · 2 LLM] [Golden set] [Results (n)]
  ```
  - **Run** streams one `/run` per chosen pipeline, in parallel, all with one `group_id`.
  - The board shows the live trace of the active pipeline's run, as today. When more than one pipeline runs, the Results sheet opens on that group and fills in as the streams arrive.
  - **Golden set** runs the chosen pipelines one after another (the reranker is CPU-heavy), all in one group.
- **Results sheet** (replaces today's runs list):
  - **Left:** history grouped by day, one entry per group.
    - Each entry is titled by its question, or "Golden set · 12 questions".
    - It lists its pipelines, a status dot per run (running / done / error), its age, and a delete button.
    - Expanding an entry shows its runs, each with a checkbox for cross-group comparison.
  - **Right:** the comparison.
    - **Question runs:** a column per run (described in Goals). A header line names the blocks that differ between the pipelines, e.g. "Rerank: on in A, off in B". A warning shows when the questions differ.
    - **Golden runs:** today's `Compare`.
    - **Mixed selection:** two sections, question runs and golden runs.
- **Trace view:** a drawer listing the run's steps with the existing `StepCard`, so an old run can be inspected without re-running it.

### Tests

- **Backend:**
  - pipeline CRUD;
  - a board run saves a `question` run with `top` and `steps`;
  - a golden run saves into `runs`;
  - migration copies `experiment_runs` once (twice = no duplicates);
  - `GET /api/runs` omits the heavy fields.
- **Existing suites** must still pass, including `test_retrieval.py`'s pinned numbers.
- **Frontend:**
  - `tsc` and build;
  - presets still round-trip through `fromConfig` → `compile`;
  - screenshots of the tabs, a two-pipeline question comparison and a golden comparison at 1440px and 1024px.

## Left to the builder

- Exact component split under `components/board/`. Suggested: `PipelineTabs.tsx`, `History.tsx`, `CompareQuestion.tsx`; keep golden `Compare` in `Results.tsx`.
- How the "differs" line is worded. Derive it from the two compiled configs; never hand-write it.
- Whether the history list paginates (not needed below a few hundred runs).
- Update CLAUDE.md's "Experiment board" bullet when done.
