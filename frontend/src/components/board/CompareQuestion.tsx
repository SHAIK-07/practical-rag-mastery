import { useState } from "react";
import type { ChunkRow, Config, GoldenMetrics, Pipeline, Step } from "../../types";
import { Icon } from "../Icon";
import { Markdown } from "../Markdown";
import { MetricsCard } from "../metrics/MetricsMap";
import { AccessBadge, ChunkLink, Spinner, YearBadge, fmtMs } from "../ui";
import { configDiff, sameConfig } from "./blocks";
import type { EvalTarget } from "./live";
import { RunTrace } from "./RunTrace";
import { pipelineText } from "./Results";

/** One question run as a comparison column: a saved run, or a live one while it streams. */
export type QuestionColumn = {
  id: string;
  name: string;
  pipelineId: string | null;
  question: string;
  persona: string;
  config: Config;
  running: boolean;
  loading?: boolean;                 // saved, full result not fetched yet
  error: string | null;
  answer: string;
  llm?: number;
  ms?: number;
  top?: ChunkRow[];
  steps: Step[];
  metrics: GoldenMetrics | null;
};

function pipelineTag(c: QuestionColumn, pipelines: Pipeline[]) {
  if (!c.pipelineId) return null;
  const p = pipelines.find((x) => x.id === c.pipelineId);
  if (!p) return { text: "pipeline deleted", help: "this run keeps the settings it ran with" };
  if (!c.running && !sameConfig(p.config, c.config)) return { text: "changed since", help: "the pipeline has been edited since this run; the run shows the settings it ran with" };
  return null;
}

/** Your own question can only compare pipelines; this runs the golden questions on them so they can be evaluated too. */
function EvaluatePanel({ columns, busy, onEvaluate }: { columns: QuestionColumn[]; busy?: boolean; onEvaluate: (t: EvalTarget[]) => void }) {
  const unique = columns.filter((c, i) => columns.findIndex((o) => (o.pipelineId ?? o.name) === (c.pipelineId ?? c.name)) === i);
  const [off, setOff] = useState<string[]>([]);
  const keyOf = (c: QuestionColumn) => c.pipelineId ?? c.name;
  const chosen = unique.filter((c) => !off.includes(keyOf(c)));
  const golden = columns.some((c) => c.metrics);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl bg-accent/[0.05] px-3 py-2 ring-1 ring-accent/15">
      <Icon name="flag" className="size-4 shrink-0 text-accent" />
      <div className="min-w-0 flex-1 text-xs text-stone-700">
        <b>{golden ? "Evaluate on all the golden questions" : "Evaluate these pipelines"}</b>
        <span className="text-stone-500"> · {golden ? "one question says little: score retrieval on all 12" : "your own question has no known answer, so this run only compares them. Score them on the 12 golden questions to see which retrieves better"}</span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {unique.length > 1 && unique.map((c) => (
          <label key={keyOf(c)} className="flex cursor-pointer items-center gap-1 text-2xs text-stone-700">
            <input type="checkbox" className="accent-accent" checked={!off.includes(keyOf(c))}
              onChange={() => setOff((o) => (o.includes(keyOf(c)) ? o.filter((x) => x !== keyOf(c)) : [...o, keyOf(c)]))} />
            {c.name}
          </label>
        ))}
        <button type="button" disabled={busy || !chosen.length}
          onClick={() => onEvaluate(chosen.map((c) => ({ pipeline_id: c.pipelineId, name: c.name, config: c.config })))}
          className="btn-primary rounded-lg px-3 py-1 text-xs font-semibold disabled:opacity-40">
          Run the golden questions{chosen.length > 1 ? ` on ${chosen.length}` : ""}
        </button>
      </div>
    </div>
  );
}

export function CompareQuestion({ columns, pipelines, onOpenMap, onEvaluate, busy }: {
  columns: QuestionColumn[]; pipelines: Pipeline[]; onOpenMap: (m: GoldenMetrics) => void;
  onEvaluate?: (t: EvalTarget[]) => void; busy?: boolean;
}) {
  const [trace, setTrace] = useState<QuestionColumn | null>(null);
  if (!columns.length) return null;
  const questions = [...new Set(columns.map((c) => c.question.trim()))];
  const personas = [...new Set(columns.map((c) => c.persona))];
  const first = columns[0];
  const diffs = columns.slice(1).flatMap((c) => configDiff(first.config, c.config, [first.name, c.name]));
  // where every chunk sits in each column, for the "shared" tags
  const rankIn = columns.map((c) => new Map((c.top ?? []).map((t, i) => [t.id, i + 1])));
  const k = Math.max(...columns.map((c) => c.top?.length ?? 0));
  const sharedByAll = k ? (columns[0].top ?? []).filter((t) => rankIn.every((m) => m.has(t.id))).length : 0;

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        {questions.length > 1 ? (
          <div className="flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900 ring-1 ring-amber-200">
            <Icon name="alert" className="mt-px size-3.5 shrink-0" />
            <span>These runs asked <b>different questions</b>, so their chunks and answers are not directly comparable.</span>
          </div>
        ) : (
          <div className="text-small text-stone-800"><span className="mr-1.5 text-2xs font-semibold tracking-wider text-stone-500 uppercase">Question</span>{questions[0]}</div>
        )}
        {personas.length > 1 && <div className="text-2xs text-amber-700">Asked as different personas ({personas.join(", ")}): access rules differ, so the chunks they may see differ too.</div>}
        {columns.length > 1 && (
          <div className="rounded-xl bg-white/50 px-3 py-2 text-xs text-stone-700 ring-1 ring-stone-200">
            <div className="mb-0.5 text-2xs font-semibold tracking-wider text-stone-500 uppercase">What differs</div>
            {diffs.length ? <ul className="space-y-0.5">{[...new Set(diffs)].map((d) => <li key={d}>{d}</li>)}</ul> : <div>Nothing: the pipelines have the same settings.</div>}
            {k > 0 && !columns.some((c) => c.running || c.loading) && (
              <div className="mt-1 text-2xs text-stone-500">{sharedByAll} of the top {k} chunks are returned by every run.</div>
            )}
          </div>
        )}
      </div>

      {onEvaluate && !columns.some((c) => c.running) && <EvaluatePanel columns={columns} busy={busy} onEvaluate={onEvaluate} />}

      <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(17rem, 1fr))` }}>
        {columns.map((c, ci) => {
          const tag = pipelineTag(c, pipelines);
          return (
            <article key={c.id} className="card flex min-w-0 flex-col gap-2.5 rounded-xl p-3 ring-1 ring-stone-200">
              <header className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className={`size-2 shrink-0 rounded-full ${c.running ? "animate-pulse bg-accent" : c.error ? "bg-red-500" : "bg-emerald-500"}`} />
                  <h4 className="min-w-0 flex-1 truncate text-small font-semibold text-stone-900" title={c.name}>{c.name}</h4>
                  {tag && <span title={tag.help} className="rounded bg-amber-50 px-1.5 text-2xs text-amber-800 ring-1 ring-amber-200">{tag.text}</span>}
                </div>
                <div className="truncate text-2xs text-stone-500" title={pipelineText(c.config)}>{pipelineText(c.config)} · top {String(c.config.top_k)}</div>
                <div className="flex flex-wrap items-center gap-1.5 text-2xs">
                  {c.ms !== undefined && <span className="rounded bg-stone-100 px-1.5 py-px font-mono text-stone-600">{fmtMs(c.ms)}</span>}
                  {c.llm !== undefined && <span className="rounded-full bg-violet-50 px-1.5 py-px text-violet-700">{c.llm} LLM call{c.llm === 1 ? "" : "s"}</span>}
                  {c.steps.length > 0 && (
                    <button type="button" onClick={() => setTrace(c)} className="ml-auto flex items-center gap-1 rounded px-1.5 py-px text-accent hover:bg-accent/[0.06]">
                      <Icon name="layers" className="size-3" />Trace
                    </button>
                  )}
                </div>
              </header>

              {c.error && <div className="rounded-lg bg-red-50 px-2.5 py-1.5 text-xs text-red-700 ring-1 ring-red-200">{c.error}</div>}

              <section>
                <div className="mb-1 text-2xs font-semibold tracking-wider text-stone-500 uppercase">Answer</div>
                {c.answer ? (
                  <div className={`prose-answer max-h-56 overflow-y-auto rounded-lg bg-white/60 px-2.5 py-2 text-xs ring-1 ring-stone-200 ${c.running ? "caret" : ""}`}>
                    <Markdown text={c.answer} />
                  </div>
                ) : c.running ? (
                  <div className="flex items-center gap-2 text-xs text-stone-500"><Spinner />running…</div>
                ) : <div className="text-xs text-stone-500">No answer.</div>}
              </section>

              {c.metrics && <MetricsCard m={c.metrics} onOpen={() => onOpenMap(c.metrics!)} />}

              <section>
                <div className="mb-1 text-2xs font-semibold tracking-wider text-stone-500 uppercase">Top chunks</div>
                {c.top?.length ? (
                  <ol className="space-y-1">
                    {c.top.map((t, i) => {
                      const elsewhere = columns.map((o, oi) => (oi === ci ? null : rankIn[oi].get(t.id) ? { name: o.name, rank: rankIn[oi].get(t.id)! } : null)).filter(Boolean) as { name: string; rank: number }[];
                      const right = c.metrics?.ranked?.find((r) => r.id === t.id)?.relevant;
                      return (
                        <li key={t.id} className={`rounded-md px-1.5 py-1 text-2xs ${right ? "bg-emerald-50 ring-1 ring-emerald-200" : ""}`}>
                          <div className="flex flex-wrap items-center gap-1">
                            <span className="font-mono text-stone-500">#{i + 1}</span>
                            <ChunkLink id={t.id}>{t.file}</ChunkLink>
                            {t.section ? <span className="text-stone-500">S{String(t.section)}</span> : null}
                            <YearBadge year={t.year} /><AccessBadge access={t.access} />
                            {right && <span className="rounded bg-emerald-600 px-1 font-semibold text-white">right chunk</span>}
                          </div>
                          <div className="line-clamp-2 text-stone-500">{t.snippet}</div>
                          {columns.length > 1 && (
                            <div className={`mt-0.5 ${elsewhere.length ? "text-stone-600" : "text-accent"}`}>
                              {elsewhere.length ? `shared · ${elsewhere.map((e) => `#${e.rank} in ${e.name}`).join(", ")}` : "only here"}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ol>
                ) : c.running || c.loading ? (
                  <div className="text-xs text-stone-500">The chunks appear when the run finishes.</div>
                ) : <div className="text-xs text-stone-500">No chunks.</div>}
              </section>
            </article>
          );
        })}
      </div>
      {trace && <RunTrace title={`${trace.name} · trace`} steps={trace.steps} onClose={() => setTrace(null)} />}
    </div>
  );
}
