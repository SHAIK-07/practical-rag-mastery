# Experiments: named pipelines, saved runs, compare anything — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Named pipelines saved on the backend, every board run (question or golden set) saved with a config snapshot, run on several pipelines at once, and a Results history that compares any runs.

**Architecture:**
- Two new SQLite tables in `store.py` (`pipelines`, `runs`), with a one-time copy of `experiment_runs` into `runs`.
- New router `routers/runs.py` for pipeline CRUD and run history.
- `routers/experiments.py` saves each board/golden run when it finishes and streams a `saved` event.
- Frontend: pipeline tabs + "Run on" picker in `Experiments.tsx`; the Results sheet becomes History (left) + Compare (right).

**Tech Stack:** FastAPI, sqlite3, LangGraph (InMemorySaver for board runs); React 19, Tailwind v4, @xyflow/react 13.

**Spec:** `docs/superpowers/specs/2026-12-20-experiments-pipelines-design.md`

## Global Constraints

- **No change to retrieval, scoring or the LLM counter.** `backend/tests/test_retrieval.py` must still pass with its pinned numbers.
- **Every existing backend test must still pass:** `.\.venv\Scripts\python -m pytest backend/tests -q`.
- **Board runs are still not Chat sessions.** `test_board_run_retrieval_only_costs_nothing` checks this.
- **A run stores the config and pipeline name it ran with.** It never reads the current pipeline to show old results.
- **The UI follows CLAUDE.md "Frontend look":**
  - `card` / `glass-strong` / `btn-primary` / `btn-secondary`;
  - icons from `components/Icon.tsx`, no emoji;
  - dropdowns use `components/Select.tsx`, never a native `<select>`.
- **Old session/pipeline configs are filled with `PipelineConfig` defaults on read**, as `store._session` does.

## Review Focus

1. **Two pipelines run in parallel on one question.** Both runs are saved with the same `group_id`, and each column streams on its own.
2. **A run whose graph errors (e.g. a Gemini 429).** It is still saved, with `result.error`, and shows the error in its column instead of vanishing.
3. **A pipeline edited after its run.** The run shows its own snapshot plus the "changed since" tag. A deleted pipeline's runs still open.
4. **Comparing runs of different questions, or a golden run with a question run.** A warning appears, or the comparison splits into two sections. Nothing is silently mixed.
5. **First load with no pipelines.** The `rag-board-v1` board becomes "My pipeline". The migration runs twice without duplicating runs.

---

### Task 1: Storage: `pipelines` and `runs` tables + migration

**Files:**
- Modify: `backend/app/store.py`
- Test: `backend/tests/test_units.py` (fast, no data loading)

**Interfaces — Produces (all in `store`):**
- `create_pipeline(name: str, board: dict, config: dict) -> dict`
- `list_pipelines() -> list[dict]`
- `get_pipeline(pid) -> dict | None`
- `update_pipeline(pid, **fields) -> dict | None` (fields: `name`, `board`, `config`)
- `delete_pipeline(pid) -> None`
- A pipeline dict is `{id, name, board, config, created_at, updated_at}`; `config` is filled with `PipelineConfig` defaults.
- `save_board_run(*, kind: str, group_id: str, pipeline_id: str | None, pipeline_name: str, persona: str, question: str | None, config: dict, result: dict) -> dict`, where `kind` is `"question"` or `"golden"`. Returns the run (full).
- `list_board_runs() -> list[dict]` returns light rows: no `result`, plus `summary` (see below), newest first.
- `get_board_run(rid) -> dict | None` returns the full run, including `result`.
- `delete_board_run(rid) -> None`
- `delete_run_group(group_id) -> int`
- `migrate_experiment_runs() -> int` returns the number of rows copied (0 on a second call).
- A light run's `summary`:
  - question run: `{answer_preview, llm_calls, ms, error, top_ids, metrics}`, where `top_ids` is the list of top-k chunk ids and `metrics` is the golden `metrics` dict or null;
  - golden run: the golden `summary` dict.

- [ ] **Step 1: Write the failing tests** in `test_units.py`:
  - `test_pipeline_crud`: create → list contains it → update name and config `{"rerank": True}` → `get_pipeline(...)["config"]["top_k"]` equals the `PipelineConfig` default → delete → `get_pipeline` is None.
  - `test_board_run_roundtrip`: `save_board_run(kind="question", ...)` with `result={"answer": "x", "top": [{"id": "a"}], "steps": [{}], "llm_calls": 1, "ms": 5}`. Then `list_board_runs()[0]` has no `"result"` and has `summary["top_ids"] == ["a"]`, and `get_board_run(id)["result"]["steps"] == [{}]`. `delete_run_group(group_id) == 1`.
  - `test_migrate_experiment_runs_once`: insert one legacy row with `save_run(...)`. The first `migrate_experiment_runs()` returns ≥ 1, the second returns 0, and the migrated run has `kind == "golden"`.
- [ ] **Step 2:** `.\.venv\Scripts\python -m pytest backend/tests/test_units.py -q` → the 3 new tests FAIL.
- [ ] **Step 3:** Implement in `store.py`:
  - add the `CREATE TABLE IF NOT EXISTS` statements for `pipelines` and `runs`, with the columns as in the spec;
  - store `board`, `config` and `result` as JSON text;
  - store the light `summary` in its own `summary_json` column, computed at save time, so the history list never parses `result`;
  - migration uses `INSERT OR IGNORE`, with `group_id = id`, `pipeline_id = NULL` and `pipeline_name = name`.
- [ ] **Step 4:** Re-run → PASS.
- [ ] **Step 5:** Commit: `feat(store): pipelines and saved runs tables`.

### Task 2: API: pipelines CRUD, run history, save every board/golden run

**Files:**
- Create: `backend/app/routers/runs.py` (`/api/pipelines`, `/api/runs`)
- Modify: `backend/app/main.py` (include the router; call `store.migrate_experiment_runs()` in the lifespan)
- Modify: `backend/app/routers/experiments.py`
- Modify: `backend/app/pipeline/runner.py` (`run(...)` takes `group_id`, `pipeline_id`, `pipeline_name`, and saves through `store.save_board_run`; it keeps the old `save_run` call too, so `GET /api/experiments` still works)
- Test: `backend/tests/test_api.py`

**Interfaces — Produces:**
- `GET /api/pipelines`; `POST /api/pipelines` with `{name, board, config}`; `PATCH /api/pipelines/{id}` with any of those; `DELETE /api/pipelines/{id}`.
- `GET /api/runs` (light rows); `GET /api/runs/{id}` (full); `DELETE /api/runs/{id}`; `DELETE /api/runs/group/{group_id}`.
- `POST /api/experiments/run` and `/resume`: the body gains optional `pipeline_id`, `pipeline_name` (default `"Untitled"`) and `group_id` (default: a new id). `/resume` needs these too; pass them again from the client.
- When the graph finishes, or errors, the stream sends `{"type":"saved","run":<light run>}` before closing.
- The question run's `result` is `{answer, citations, steps (this turn only), top: [engine.describe(id, 120)...], metrics (golden or null), llm_calls, ms, route, error}`. `top` comes from the citations' ids on a cache hit, otherwise `state["retrieved"]`, as `golden_metrics` does today.
- `POST /api/experiments` (golden): the body gains the same three fields. Its final `done` event adds `"saved": <light run>`.

- [ ] **Step 1: Write the failing tests** in `test_api.py`:
  - `test_pipelines_crud_api`: POST → GET lists it → PATCH name → DELETE → GET no longer lists it.
  - `test_board_run_is_saved`: take the `test_board_run_retrieval_only_costs_nothing` config, POST `/api/experiments/run` with `pipeline_name="A"` and `group_id="g1"`. Then:
    - the second-to-last or the last event is `saved`;
    - `GET /api/runs` has a run with `group_id == "g1"`, `kind == "question"` and `pipeline_name == "A"`;
    - `GET /api/runs/{id}` has `result.top` non-empty and `result.steps` non-empty;
    - the session count is unchanged.
  - `test_golden_run_is_saved`: POST `/api/experiments` with `ids=["G01"]` and `group_id="g2"`. The `done` event carries `saved`, and `GET /api/runs` has `kind == "golden"`.
- [ ] **Step 2:** Run these tests → FAIL.
- [ ] **Step 3:** Implement. In `_board_events`, collect the error message when an SSE chunk's event has `type == "error"`. After the stream:
  - if `state.next` is set (paused), save nothing;
  - otherwise build the result from `state.values`, using the latest `turns` entry if its `turn` equals `state.values["turn"]`, else the error;
  - save it and yield `saved`.

  The board-run save is `asyncio.to_thread`. A failed save yields `saved_error` and never breaks the run.
- [ ] **Step 4:** Run the full suite `.\.venv\Scripts\python -m pytest backend/tests -q` → all pass, including `test_retrieval.py`.
- [ ] **Step 5:** Commit: `feat(api): pipelines and saved board runs`.

### Task 3: Frontend data layer: types, api, pipeline helpers

**Files:**
- Modify: `frontend/src/types.ts`, `frontend/src/api.ts`
- Create: `frontend/src/components/board/pipelines.ts`

**Interfaces — Produces:**
- types:
  - `Pipeline = {id, name, board: {nodes: SavedNode[], edges: {source: string; target: string}[]}, config: Config, created_at, updated_at}`
  - `RunKind = "question" | "golden"`
  - `RunLight = {id, group_id, kind, pipeline_id: string | null, pipeline_name, persona, question: string | null, config: Config, summary: QuestionSummary | ExperimentSummary, created_at}`
  - `RunFull = RunLight & {result: QuestionResult | {summary: ExperimentSummary; rows: ExperimentRow[]}}`
  - `QuestionResult = {answer, citations, steps: Step[], top: ChunkRow[], metrics: GoldenMetrics | null, llm_calls, ms, route, error}`
  - `StreamEvent` gains `{type: "saved"; run: RunLight}`.
- api: `pipelines()`, `createPipeline(body)`, `updatePipeline(id, body)`, `deletePipeline(id)`, `boardRuns()`, `boardRun(id)`, `deleteBoardRun(id)`, `deleteRunGroup(gid)`.
- `pipelines.ts`:
  - `toBoard(nodes, edges)`, the same shape `rag-board-v1` saves;
  - `fromBoard(board, defaults)`: `{nodes, edges}`, the logic moved out of `loadBoard` in `Experiments.tsx`;
  - `configDiff(a: Config, b: Config, names: [string, string]): string[]`, one line per strategy key that differs, using `BLOCK` labels, e.g. `"Cross-encoder rerank: on in A, off in B"`, `"top_k: 6 in A, 8 in B"`;
  - `sameConfig(a, b): boolean`.

- [ ] **Step 1:** Write `configDiff` and check it with `node --experimental-strip-types`. Use a scratch script in the scratchpad: two presets, assert that the rerank line appears for naive vs hybrid_rerank, and that identical configs give `[]`.
- [ ] **Step 2:** `npx tsc --noEmit -p .` → no errors.
- [ ] **Step 3:** Commit: `feat(frontend): pipeline and run types, api, config diff`.

### Task 4: Pipeline tabs + "Run on" + group runs on the board

**Files:**
- Create: `frontend/src/components/board/PipelineTabs.tsx`
- Modify: `frontend/src/components/Experiments.tsx`

**Interfaces:**
- Consumes: Task 3.
- Produces: `Board` state `pipelines: Pipeline[]`, `activeId`, `runOn: string[]`. A function `startGroup(kind: RunKind)` creates a `group_id` and opens the Results sheet on it. `liveRuns: Record<runKey, LiveRun>` is passed to the sheet, where `LiveRun = {pipelineId, name, question, answer, top?, steps: Step[], running, error?, saved?: RunLight, metrics?}`.

- [ ] **Step 1:** `PipelineTabs`:
  - tabs show the name; the active tab is raised;
  - double-click or the menu renames (inline input; Enter saves, Esc cancels);
  - the menu has Duplicate and Delete (delete asks to confirm and is disabled on the last pipeline);
  - `+ New` opens a `Select` of "Blank (Question → Answer)", "Copy of <active>" and each preset.
- [ ] **Step 2:** Load the pipelines on mount. If there are none, create one from `rag-board-v1` ("My pipeline") or else from the hybrid_rerank preset ("Pipeline 1"). Switching tabs loads the pipeline's board with `fromBoard`. Board edits PATCH the active pipeline, debounced 500 ms (replacing the `localStorage` save).
- [ ] **Step 3:** Toolbar:
  - the "Run on" multi-pick (pipelines, default `[activeId]`; a `Select`-styled popover with checkboxes);
  - Run shows the summed LLM estimate;
  - Run streams one `/api/experiments/run` per chosen pipeline, in parallel, with the shared `group_id`;
  - the active pipeline's stream still drives the board's node statuses;
  - Golden set runs the chosen pipelines one after another with the shared `group_id`;
  - when more than one pipeline is chosen, the Results sheet opens on the group;
  - `/resume` passes `pipeline_id`, `pipeline_name` and `group_id` again.
- [ ] **Step 4:** `tsc` + `npm run build` pass. Preset round-trip check: `node --experimental-strip-types` on the scratchpad `roundtrip.mts` → 11/11 OK.
- [ ] **Step 5:** Commit: `feat(experiments): named pipelines as tabs, run on several`.

### Task 5: Results sheet = History + Compare

**Files:**
- Create: `frontend/src/components/board/History.tsx`, `frontend/src/components/board/CompareQuestion.tsx`, `frontend/src/components/board/RunTrace.tsx`
- Modify: `frontend/src/components/board/Results.tsx` (keep `Compare`, `HowToRead`, `outcome`, `pipelineText`, `CLASSICS`; `Compare` takes golden runs from `RunFull` instead of `ExperimentRun`; drop `RunList`)
- Modify: `frontend/src/components/Experiments.tsx` (sheet markup)

**Interfaces:**
- Consumes: Tasks 3–4.
- `History({runs, live, selected, onOpenGroup, onToggle, onDeleteGroup})`:
  - groups by `group_id`, then by day (Today / Yesterday / Earlier);
  - an entry is titled by its question or "Golden set · N questions", with pipeline-name chips, a status dot per run, its age and delete;
  - expanding an entry shows its runs with checkboxes;
  - live (unsaved) runs appear at the top while running.
- `CompareQuestion({runs, pipelines})`, where `runs` are full or live question runs:
  - a warning when the questions differ;
  - `configDiff` lines for each pair against the first run;
  - one column per run, showing:
    - the name, with "changed since" / "pipeline deleted" from comparing to `pipelines`;
    - status, time, LLM calls;
    - the answer (`Markdown`);
    - golden metrics via `MetricsCard` when present;
    - top-k chunks rank by rank, each tagged "shared · #n in B" or "only here";
    - a Trace button.
- `RunTrace({steps, onClose})`: a `Drawer` listing `StepCard`s.

- [ ] **Step 1:** Build History + selection state in the sheet. Opening a group selects all its runs. Ticking adds runs from other groups.
- [ ] **Step 2:** Build `CompareQuestion` and `RunTrace`. Wire golden selections to `Compare` (fetch full runs with `api.boardRun` and cache them in state). A mixed selection shows two sections.
- [ ] **Step 3:** `tsc` + build pass.
- [ ] **Step 4:** Render check at 1440 and 1024 with the scratchpad CDP script:
  - two pipelines, one question (a 2-column comparison with shared/unique tags);
  - the golden comparison;
  - an old migrated golden run opening from history.
- [ ] **Step 5:** Commit: `feat(experiments): results history and comparison`.

### Task 6: Docs

**Files:** `CLAUDE.md` ("Experiment board" and "Golden metrics" bullets), the docstring at the top of `routers/experiments.py`.

- [ ] **Step 1:** Describe pipelines/runs storage, the `saved` event, `group_id`, and the History/Compare sheet.
- [ ] **Step 2:** Full backend suite + `npm run build` once more. Commit: `docs: experiments pipelines and run history`.
