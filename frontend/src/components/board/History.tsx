import { useEffect, useMemo, useState, type ReactNode } from "react";
import { api } from "../../api";
import type { ExperimentRun, GoldenMetrics, Pipeline, RunFull, RunLight } from "../../types";
import { fmtNum } from "../DataView";
import { Icon } from "../Icon";
import { CompareQuestion, type QuestionColumn } from "./CompareQuestion";
import type { EvalTarget, LiveRun } from "./live";
import { Compare, HowToRead, ago } from "./Results";

/** One entry of the history: a saved run, or a question run still streaming. */
type Item = {
  id: string;
  group: string;
  kind: "question" | "golden";
  name: string;
  question: string | null;
  created: string;
  status: "running" | "done" | "error";
  light?: RunLight;
  live?: LiveRun;
};

function items(history: RunLight[], live: LiveRun[]): Item[] {
  const saved = new Set(history.map((h) => h.id));
  const streaming: Item[] = live.filter((r) => !(r.saved && saved.has(r.saved.id))).map((r) => ({
    id: r.key, group: r.groupId, kind: "question", name: r.name, question: r.question, created: r.startedAt,
    status: r.running ? "running" : r.error ? "error" : "done", live: r,
  }));
  return [...streaming, ...history.map((h): Item => ({
    id: h.id, group: h.group_id, kind: h.kind, name: h.pipeline_name, question: h.question, created: h.created_at,
    status: h.kind === "question" && h.summary.error ? "error" : "done", light: h,
  }))];
}

function day(iso: string) {
  const d = new Date(iso), today = new Date();
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(today) - start(d)) / 86400000);
  return diff <= 0 ? "Today" : diff === 1 ? "Yesterday" : "Earlier";
}

function itemLine(i: Item) {
  if (i.status === "running") return "running…";
  if (i.status === "error") return "error";
  if (i.kind === "golden" && i.light?.kind === "golden") return `${i.light.summary["evidence@k"]}/${i.light.summary.questions} found · MRR ${fmtNum(i.light.summary.MRR)}`;
  if (i.light?.kind === "question") {
    const s = i.light.summary;
    const rank = s.metrics?.first_relevant_rank;
    return [`${(s.ms / 1000).toFixed(1)} s`, s.llm_calls ? `${s.llm_calls} LLM` : "", s.metrics ? (rank && rank <= s.top_ids.length ? `right chunk #${rank}` : "right chunk missed") : ""].filter(Boolean).join(" · ");
  }
  return "";
}

const DOT = { running: "animate-pulse bg-accent", done: "bg-emerald-500", error: "bg-red-500" };

/** The Results sheet: every run on the left (grouped like chat sessions), the comparison of the picked ones on the right. */
export function RunHistory({ history, live, pipelines, openGroup, onOpenGroup, onDeletedGroup, onOpenMap, onEvaluate, busy, progress, k }: {
  history: RunLight[];
  live: LiveRun[];
  pipelines: Pipeline[];
  openGroup: string | null;
  onOpenGroup: (gid: string) => void;
  onDeletedGroup: (gid: string) => void;
  onOpenMap: (m: GoldenMetrics) => void;
  onEvaluate: (t: EvalTarget[]) => void;
  busy: boolean;
  progress?: ReactNode;
  k: number;
}) {
  const all = useMemo(() => items(history, live), [history, live]);
  const [picked, setPicked] = useState<string[] | null>(null);         // null = every run of the open group
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [full, setFull] = useState<Record<string, RunFull>>({});
  useEffect(() => { setPicked(null); if (openGroup) setExpanded((e) => new Set(e).add(openGroup)); }, [openGroup]);

  const groups = useMemo(() => {
    const out: { id: string; items: Item[] }[] = [];
    for (const i of all) {
      const g = out.find((x) => x.id === i.group);
      if (g) g.items.push(i); else out.push({ id: i.group, items: [i] });
    }
    return out;
  }, [all]);
  const selected = picked ? all.filter((i) => picked.includes(i.id)) : all.filter((i) => i.group === openGroup);

  // fetch the full result of every picked saved run once
  useEffect(() => {
    for (const i of selected) {
      if (!i.light || full[i.id]) continue;
      api.boardRun(i.id).then((r) => setFull((f) => ({ ...f, [r.id]: r }))).catch(() => {});
    }
  }, [selected.map((i) => i.id).join(",")]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (id: string) => {
    const base = picked ?? all.filter((i) => i.group === openGroup).map((i) => i.id);
    setPicked(base.includes(id) ? base.filter((x) => x !== id) : [...base, id]);
  };
  const removeGroup = async (gid: string) => {
    if (!window.confirm("Delete these runs from the history?")) return;
    await api.deleteRunGroup(gid).catch(() => {});
    onDeletedGroup(gid);
  };

  const liveBySaved = new Map(live.filter((r) => r.saved).map((r) => [r.saved!.id, r]));
  const questionCols: QuestionColumn[] = selected.filter((i) => i.kind === "question").map((i) => {
    const f = full[i.id];
    const l = i.live ?? liveBySaved.get(i.id);
    if (f && f.kind === "question") {
      return { id: i.id, name: f.pipeline_name, pipelineId: f.pipeline_id, question: f.question, persona: f.persona, config: f.config,
        running: false, error: f.result.error, answer: f.result.answer, llm: f.result.llm_calls, ms: f.result.ms, top: f.result.top,
        steps: f.result.steps, metrics: f.result.metrics };
    }
    if (l) {
      return { id: i.id, name: l.name, pipelineId: l.pipelineId, question: l.question, persona: l.persona, config: l.config,
        running: l.running, loading: !l.running, error: l.error, answer: l.answer, llm: l.llm, ms: l.ms, steps: l.steps, metrics: l.metrics };
    }
    const h = i.light!;
    return { id: i.id, name: h.pipeline_name, pipelineId: h.pipeline_id, question: h.question ?? "", persona: h.persona, config: h.config,
      running: false, loading: true, error: null, answer: "", steps: [], metrics: null };
  });
  const goldenRuns: ExperimentRun[] = selected.filter((i) => i.kind === "golden").flatMap((i) => {
    const f = full[i.id];
    return f && f.kind === "golden"
      ? [{ id: f.id, name: f.pipeline_name, persona: f.persona, config: f.config, summary: f.result.summary, rows: f.result.rows, created_at: f.created_at }]
      : [];
  });
  const goldenLoading = selected.some((i) => i.kind === "golden" && !full[i.id]);

  return (
    <div className="flex min-h-0 flex-1">
      <aside className="w-64 shrink-0 overflow-y-auto border-r border-stone-200 p-3 xl:w-72">
        {groups.length === 0 && <div className="px-1 text-xs leading-relaxed text-stone-500">No runs yet. Type your own question (to compare pipelines) or pick <b>Golden</b> questions (to evaluate them), then press <b>Run</b>.</div>}
        {(["Today", "Yesterday", "Earlier"] as const).map((label) => {
          const inDay = groups.filter((g) => day(g.items[0].created) === label);
          if (!inDay.length) return null;
          return (
            <div key={label} className="mb-3">
              <div className="mb-1 px-1 text-2xs font-semibold tracking-wider text-stone-500 uppercase">{label}</div>
              <ul className="space-y-1">
                {inDay.map((g) => {
                  const head = g.items[0];
                  const open = g.id === openGroup && !picked;
                  const isExpanded = expanded.has(g.id);
                  const title = head.kind === "golden" ? `Golden set · ${head.light?.kind === "golden" ? head.light.summary.questions : 12} questions` : head.question;
                  return (
                    <li key={g.id} className={`rounded-xl ring-1 transition ${open ? "card ring-2 ring-accent/50" : "ring-transparent hover:bg-white/60"}`}>
                      <div className="flex items-start gap-1 p-2">
                        <button type="button" aria-label={isExpanded ? "hide its runs" : "show its runs"} aria-expanded={isExpanded}
                          onClick={() => setExpanded((e) => { const n = new Set(e); if (n.has(g.id)) n.delete(g.id); else n.add(g.id); return n; })}
                          className="mt-0.5 rounded p-0.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700">
                          <Icon name="chevron" className={`size-3 transition-transform ${isExpanded ? "rotate-90" : ""}`} />
                        </button>
                        <button type="button" onClick={() => { setPicked(null); onOpenGroup(g.id); }} className="min-w-0 flex-1 text-left">
                          <div className="line-clamp-2 text-xs font-semibold text-stone-900">{title}</div>
                          <div className="mt-1 flex flex-wrap items-center gap-1">
                            {g.items.map((i) => (
                              <span key={i.id} className="flex max-w-full items-center gap-1 rounded bg-stone-900/[0.05] px-1.5 py-px text-2xs text-stone-600">
                                <span className={`size-1.5 shrink-0 rounded-full ${DOT[i.status]}`} /><span className="truncate">{i.name}</span>
                              </span>
                            ))}
                          </div>
                          <div className="mt-1 text-2xs text-stone-500">{ago(head.created)}</div>
                        </button>
                        <button type="button" aria-label="delete these runs" title="delete" onClick={() => removeGroup(g.id)}
                          className="rounded p-0.5 text-stone-400 hover:bg-red-50 hover:text-red-600"><Icon name="x" className="size-3" /></button>
                      </div>
                      {isExpanded && (
                        <ul className="space-y-0.5 border-t border-stone-200/70 px-2 py-1.5">
                          {g.items.map((i) => (
                            <li key={i.id}>
                              <label className="flex cursor-pointer items-center gap-2 rounded-md px-1 py-0.5 text-2xs hover:bg-white/70">
                                <input type="checkbox" className="accent-accent" checked={selected.some((x) => x.id === i.id)} onChange={() => toggle(i.id)} />
                                <span className="min-w-0 flex-1 truncate font-medium text-stone-800">{i.name}</span>
                                <span className="shrink-0 text-stone-500">{itemLine(i)}</span>
                              </label>
                            </li>
                          ))}
                        </ul>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </aside>

      <div className="min-w-0 flex-1 space-y-6 overflow-y-auto px-5 py-4">
        {progress}
        {selected.length === 0 ? (
          <div className="rounded-xl bg-white/50 px-4 py-8 text-center text-sm text-stone-500 ring-1 ring-stone-200">
            Open a run on the left. Tick runs from different entries to compare them side by side.
          </div>
        ) : (
          <>
            {picked && <div className="text-2xs text-stone-500">Comparing {selected.length} picked run{selected.length === 1 ? "" : "s"} · <button type="button" className="text-accent hover:underline" onClick={() => setPicked(null)}>back to the open entry</button></div>}
            {questionCols.length > 0 && (
              <section className="space-y-2">
                {goldenRuns.length + (goldenLoading ? 1 : 0) > 0 && <h3 className="text-sm font-semibold text-stone-900">Question runs</h3>}
                <CompareQuestion columns={questionCols} pipelines={pipelines} onOpenMap={onOpenMap} onEvaluate={onEvaluate} busy={busy} />
              </section>
            )}
            {(goldenRuns.length > 0 || goldenLoading) && (
              <section className="space-y-4">
                {questionCols.length > 0 && <h3 className="text-sm font-semibold text-stone-900">Golden set runs</h3>}
                <HowToRead k={goldenRuns[0]?.summary.k ?? k} n={goldenRuns[0]?.summary.questions ?? 12} />
                {goldenLoading && !goldenRuns.length ? <div className="text-xs text-stone-500">Loading…</div> : <Compare runs={goldenRuns} onOpen={onOpenMap} />}
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}

