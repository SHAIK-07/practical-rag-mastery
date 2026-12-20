import { Fragment, useState } from "react";
import type { ExperimentRow, ExperimentRun, GoldenMetrics } from "../../types";
import { fmtNum } from "../DataView";
import { Icon } from "../Icon";
import { AccessBadge, ChunkLink, YearBadge, fmtMs } from "../ui";

export const CLASSICS = ["naive", "sparse", "hybrid", "hybrid_rerank"];
const DEPTH = 20; // runner.RANK_DEPTH: ranks are read from the first 20

// ------------------------------------------------------------------ what happened to one question

type Tone = "top" | "found" | "late" | "file" | "miss" | "error";
type Outcome = { tone: Tone; label: string; help: string };

export function outcome(r: ExperimentRow | undefined, k: number): Outcome {
  if (!r) return { tone: "miss", label: "—", help: "not in this run" };
  if (r.error) return { tone: "error", label: "error", help: r.error };
  const n = r.first_relevant_rank;
  if (n && n <= k) return n === 1
    ? { tone: "top", label: "#1", help: "the right chunk is the very first result" }
    : { tone: "found", label: `#${n}`, help: `the first right chunk is result ${n} of ${k}` };
  if (r.evidence) return { tone: "found", label: "found", help: `the evidence sentence is in the top ${k}, split across chunks` };
  if (n) return { tone: "late", label: `#${n}`, help: `found at result ${n}: below the top ${k}, so the answer step never sees it` };
  if (r.source) return { tone: "file", label: "right doc", help: "a top chunk comes from the right document, but not the part that holds the answer" };
  return { tone: "miss", label: "missed", help: `no right chunk in the first ${DEPTH} results` };
}

const PILL: Record<Tone, string> = {
  top: "bg-emerald-600 text-white ring-emerald-600",
  found: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  late: "bg-amber-50 text-amber-800 ring-amber-200",
  file: "bg-amber-50 text-amber-800 ring-amber-200",
  miss: "bg-stone-100 text-stone-500 ring-stone-200",
  error: "bg-red-50 text-red-700 ring-red-200",
};
const DOT: Record<Tone, string> = {
  top: "bg-emerald-600", found: "bg-emerald-300", late: "bg-amber-300", file: "bg-amber-300", miss: "bg-stone-200", error: "bg-red-400",
};

function Pill({ o }: { o: Outcome }) {
  return <span title={o.help} className={`inline-flex min-w-11 justify-center rounded-md px-1.5 py-0.5 font-mono text-2xs font-semibold ring-1 ${PILL[o.tone]}`}>{o.label}</span>;
}

function Legend({ k }: { k: number }) {
  const items: [Outcome, string][] = [
    [{ tone: "top", label: "#1", help: "" }, "right chunk ranked first"],
    [{ tone: "found", label: "#3", help: "" }, `right chunk in the top ${k}`],
    [{ tone: "late", label: "#14", help: "" }, `found, but below the top ${k}`],
    [{ tone: "file", label: "right doc", help: "" }, "right document, wrong part"],
    [{ tone: "miss", label: "missed", help: "" }, `not in the first ${DEPTH}`],
  ];
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-2xs text-stone-600">
      {items.map(([o, text]) => <span key={o.tone} className="flex items-center gap-1.5"><Pill o={o} />{text}</span>)}
    </div>
  );
}

// ------------------------------------------------------------------ what each number means

type Summary = ExperimentRun["summary"];
type Metric = {
  key: keyof Summary;
  name: string;
  asks: string;
  formula: string;
  show: (v: number, s: Summary) => string;
  bar: (v: number, s: Summary, max: number) => number;
  lowerIsBetter?: boolean;
};
const GROUPS: { title: string; note?: string; metrics: Metric[] }[] = [
  {
    title: "Did it find the answer?",
    metrics: [
      { key: "evidence@k", name: "Answer found", asks: "Is the golden evidence sentence somewhere in the top k chunks?",
        formula: "evidence@k · questions whose top-k text contains the evidence quote (notebook 03)",
        show: (v, s) => `${v} of ${s.questions}`, bar: (v, s) => v / (s.questions || 1) },
      { key: "source@k", name: "Right document", asks: "Does at least one top-k chunk come from the document that holds the answer?",
        formula: "source@k · questions with a top-k chunk from the evidence file (notebook 03)",
        show: (v, s) => `${v} of ${s.questions}`, bar: (v, s) => v / (s.questions || 1) },
      { key: "hit@k", name: "Hit rate", asks: "Share of questions with at least one right chunk in the top k.",
        formula: "hit@k · a chunk is right when it contains the evidence quote (notebook 06)",
        show: (v, s) => `${Math.round(v * s.questions)} of ${s.questions}`, bar: (v) => v },
    ],
  },
  {
    title: "How high did it rank it?",
    note: "The answer step reads the top chunks first, so higher is better even when the answer is found.",
    metrics: [
      { key: "MRR", name: "First right chunk", asks: "How near the top is the first right chunk? 1 = always first, 0.5 = second on average, 0 = never found.",
        formula: `MRR · mean of 1 ÷ rank of the first right chunk, read from the first ${DEPTH} results`,
        show: (v) => fmtNum(v), bar: (v) => v },
      { key: "NDCG@k", name: "Order quality", asks: "How close is the order of the top k to the best possible order? 1 = every right chunk on top.",
        formula: "NDCG@k · each right chunk counts 1 ÷ log2(rank + 1), divided by the best possible score",
        show: (v) => fmtNum(v), bar: (v) => v },
    ],
  },
  {
    title: "How much of what it returns is useful?",
    note: "Most questions have only one or two right chunks in the whole corpus, so precision stays low even for a good pipeline.",
    metrics: [
      { key: "precision@k", name: "Useful share", asks: "Of the k chunks returned, how many are right ones?",
        formula: "precision@k · right chunks in the top k ÷ k, averaged over questions",
        show: (v, s) => `${(v * s.k).toFixed(1)} of ${s.k} chunks`, bar: (v) => v },
      { key: "recall@k", name: "Coverage", asks: "Of all the right chunks in the corpus, what share made the top k?",
        formula: "recall@k · right chunks in the top k ÷ right chunks in the corpus, averaged over questions",
        show: (v) => `${Math.round(v * 100)}%`, bar: (v) => v },
    ],
  },
  {
    title: "What did it cost?",
    metrics: [
      { key: "llm_calls", name: "Gemini calls", asks: "LLM calls made by query rewrites (multi-query, HyDE, …). Search itself is local and free.",
        formula: "llm_calls · counted against the daily Gemini limit", lowerIsBetter: true,
        show: (v) => (v ? String(v) : "0 · free"), bar: (v, _s, max) => (max ? v / max : 0) },
      { key: "seconds", name: "Time", asks: "Wall time for all the questions. The reranker is a model that runs on this CPU, so it is the slow step.",
        formula: "seconds · sum of the time per question", lowerIsBetter: true,
        show: (v) => `${fmtNum(v)} s`, bar: (v, _s, max) => (max ? v / max : 0) },
    ],
  },
];

// ------------------------------------------------------------------ the pipeline a run used, in words

export function pipelineText(c: ExperimentRun["config"]): string {
  const queries = ([["multi_query", "Multi-query"], ["hyde", "HyDE"], ["step_back", "Step-back"], ["decompose", "Decomposition"], ["self_query", "Self-query"]] as const)
    .filter(([key]) => c[key]).map(([, label]) => label);
  const lanes = ([["sparse", "BM25"], ["dense", "Dense"], ["personal_lane", "Personal"]] as const).filter(([key]) => c[key]).map(([, label]) => label);
  const parts = [queries.join(" + "), (c.fresh_filter ? "Fresh only · " : "") + lanes.join(" + ")];
  if (lanes.length > 1 || queries.length) parts.push(c.fusion === "weighted" ? "Weighted" : "RRF");
  if (c.mmr) parts.push("MMR");
  parts.push(c.rerank ? "Rerank" : "");
  return parts.filter(Boolean).join(" → ") || "—";
}

function ago(iso?: string) {
  if (!iso) return "";
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (!Number.isFinite(s)) return "";
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

const sameScores = (a: ExperimentRun, b: ExperimentRun) =>
  a.name === b.name && GROUPS.every((g) => g.metrics.every((m) => m.key === "seconds" || a.summary[m.key] === b.summary[m.key]));

// ------------------------------------------------------------------ left rail: one card per saved run

export function RunList({ runs, chosen, onToggle, onDelete }: {
  runs: ExperimentRun[]; chosen: string[]; onToggle: (id: string) => void; onDelete: (id: string) => void;
}) {
  if (!runs.length) return <div className="px-1 text-xs leading-relaxed text-stone-500">No runs yet. Press <b>Golden set</b> to score the board, or run the classics.</div>;
  return (
    <ul className="space-y-2">
      {runs.map((run, i) => {
        const on = chosen.includes(run.id);
        const repeat = runs.slice(0, i).some((r) => sameScores(r, run));
        const k = run.summary.k;
        return (
          <li key={run.id}>
            <label className={`card group block cursor-pointer rounded-xl p-2.5 ring-1 transition ${on ? "ring-2 ring-accent/50" : "ring-stone-200"}`}>
              <div className="flex items-start gap-2">
                <input type="checkbox" className="mt-0.5 accent-accent" checked={on} onChange={() => onToggle(run.id)} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-small font-semibold text-stone-900" title={run.name}>{run.name}</div>
                  <div className="truncate text-2xs text-stone-500" title={pipelineText(run.config)}>{pipelineText(run.config)} · top {k}</div>
                </div>
                <button type="button" aria-label={`delete run ${run.name}`} title="delete run"
                  onClick={(e) => { e.preventDefault(); onDelete(run.id); }}
                  className="rounded p-0.5 text-stone-400 opacity-0 transition group-hover:opacity-100 hover:bg-red-50 hover:text-red-600 focus-visible:opacity-100">
                  <Icon name="x" className="size-3.5" />
                </button>
              </div>
              <div className="mt-2 flex gap-[3px]" aria-hidden>
                {run.rows.map((r) => { const o = outcome(r, k); return <span key={r.id} title={`${r.id}: ${o.help}`} className={`h-2 flex-1 rounded-sm ${DOT[o.tone]}`} />; })}
              </div>
              <div className="mt-1.5 flex flex-wrap items-baseline gap-x-2 text-2xs whitespace-nowrap text-stone-600">
                <span><b className="text-stone-900">{run.summary["evidence@k"]}/{run.summary.questions}</b> found</span>
                <span>MRR <b className="tabular text-stone-900">{fmtNum(run.summary.MRR)}</b></span>
                <span className="tabular">{fmtNum(run.summary.seconds)} s</span>
                <span className="ml-auto text-stone-500">{repeat ? "repeat · " : ""}{ago(run.created_at)}</span>
              </div>
            </label>
          </li>
        );
      })}
    </ul>
  );
}

// ------------------------------------------------------------------ how to read the sheet

export function HowToRead({ k }: { k: number }) {
  const [open, setOpen] = useState(() => localStorage.getItem("taxlens.results.howto") !== "0");
  const toggle = () => { localStorage.setItem("taxlens.results.howto", open ? "0" : "1"); setOpen(!open); };
  const steps = [
    ["flag", "12 questions with a known answer", "Each golden question has an evidence quote copied from a real document. A chunk is right when it contains that quote."],
    ["search", `Each pipeline returns its top ${k}`, "Only the search half runs: no answer is written and nothing goes to Gemini unless a query rewrite is on. Persona root, so access rules hide nothing."],
    ["target", "We score where the right chunk landed", "Whether it was found, how high it ranked and what it cost. The same numbers as notebooks 03 and 06."],
  ] as const;
  return (
    <section>
      <button type="button" onClick={toggle} className="flex items-center gap-1.5 text-2xs font-semibold tracking-wider text-stone-500 uppercase hover:text-stone-800">
        <Icon name="chevron" className={`size-3 transition-transform ${open ? "rotate-90" : ""}`} />How to read this
      </button>
      {open && (
        <ol className="mt-2 grid gap-2 md:grid-cols-3">
          {steps.map(([icon, title, text], i) => (
            <li key={title} className="flex gap-2.5 rounded-xl bg-white/50 p-3 ring-1 ring-stone-200">
              <span className="tile flex size-7 shrink-0 items-center justify-center rounded-lg bg-white text-accent ring-1 ring-stone-200"><Icon name={icon} className="size-3.5" /></span>
              <div>
                <div className="text-small font-semibold text-stone-900"><span className="mr-1 text-stone-400">{i + 1}.</span>{title}</div>
                <p className="mt-0.5 text-xs leading-relaxed text-stone-600">{text}</p>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

// ------------------------------------------------------------------ live progress of the run in flight

export function RowsTable({ rows, total, onOpen }: { rows: ExperimentRow[]; total: number; onOpen?: (m: GoldenMetrics) => void }) {
  const k = 6;
  return (
    <div className="card overflow-hidden rounded-xl ring-1 ring-stone-200">
      <div className="h-1 bg-stone-900/5"><div className="h-1 bg-accent transition-all duration-500" style={{ width: `${(rows.length / (total || 1)) * 100}%` }} /></div>
      <ul className="divide-y divide-stone-200/70">
        {rows.map((r) => (
          <li key={r.id} className="flex items-center gap-3 px-3 py-1.5 text-xs">
            <span className="w-8 shrink-0 font-mono text-stone-500">{r.id}</span>
            <span className="min-w-0 flex-1 truncate text-stone-700" title={r.question}>{r.error ? <span className="text-red-600">{r.error}</span> : r.question}</span>
            <Pill o={outcome(r, r.map?.k ?? k)} />
            <span className="w-14 shrink-0 text-right font-mono text-stone-500">{fmtMs(r.ms)}</span>
            {r.map && onOpen && (
              <button type="button" onClick={() => onOpen(r.map!)} title="metrics map for this question"
                className="btn-secondary rounded-md px-2 py-px text-2xs font-medium text-accent ring-1 ring-stone-300">map</button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

// ------------------------------------------------------------------ comparison of the ticked runs

function takeaways(runs: ExperimentRun[]): string[] {
  const out: string[] = [];
  const q = runs[0].summary.questions;
  const found = runs.map((r) => r.summary["evidence@k"]);
  if (runs.length === 1) {
    const r = runs[0];
    out.push(`Finds the answer for ${r.summary["evidence@k"]} of ${q} questions, and puts the right chunk first for ${r.rows.filter((x) => x.first_relevant_rank === 1).length}.`);
  } else if (new Set(found).size === 1) {
    out.push(`Every run finds the answer for ${found[0]} of ${q} questions, so what differs is how high the right chunk is ranked, not whether it is found.`);
  } else {
    const best = runs[found.indexOf(Math.max(...found))];
    const others = runs.filter((r) => r !== best).map((r) => r.summary["evidence@k"]);
    const range = Math.min(...others) === Math.max(...others) ? `${others[0]}` : `${Math.min(...others)}–${Math.max(...others)}`;
    out.push(`${best.name} finds the answer most often: ${best.summary["evidence@k"]} of ${q} questions, against ${range} for the others.`);
  }
  if (runs.length > 1) {
    const mrr = runs.map((r) => r.summary.MRR);
    const top = runs[mrr.indexOf(Math.max(...mrr))];
    const firsts = top.rows.filter((x) => x.first_relevant_rank === 1).length;
    const rest = runs.filter((r) => r !== top).map((r) => r.summary.MRR);
    out.push(`${top.name} ranks the right chunk highest: MRR ${fmtNum(top.summary.MRR)} against ${fmtNum(Math.min(...rest))}–${fmtNum(Math.max(...rest))}, with the right chunk first for ${firsts} of ${q} questions.`);
    const secs = runs.map((r) => r.summary.seconds);
    const slow = runs[secs.indexOf(Math.max(...secs))];
    const fast = runs[secs.indexOf(Math.min(...secs))];
    if (slow !== fast && slow.summary.seconds > 3 * fast.summary.seconds && slow.summary.seconds - fast.summary.seconds >= 5)
      out.push(`${slow.name} is the slowest (${fmtNum(slow.summary.seconds)} s for all questions, ${fast.name} takes ${fmtNum(fast.summary.seconds)} s).`);
  }
  const ids = runs[0].rows.map((r) => r.id);
  const missed = ids.filter((id) => runs.every((run) => { const r = run.rows.find((x) => x.id === id); return !r?.evidence && !(r?.first_relevant_rank && r.first_relevant_rank <= run.summary.k); }));
  if (missed.length) out.push(`${missed.join(", ")} ${missed.length === 1 ? "is" : "are"} missed by ${runs.length === 1 ? "this run" : "every run"}: open ${missed.length === 1 ? "it" : "them"} below to see what came back instead.`);
  return out;
}

export function Compare({ runs, onOpen }: { runs: ExperimentRun[]; onOpen?: (m: GoldenMetrics) => void }) {
  const [question, setQuestion] = useState<string | null>(null);
  if (!runs.length) return <div className="rounded-xl bg-white/50 px-4 py-6 text-center text-sm text-stone-500 ring-1 ring-stone-200">Tick a run on the left to see its scores. Tick two or more to compare them.</div>;
  const ids = runs[0].rows.map((r) => r.id);
  const k = runs[0].summary.k;
  const cols = `minmax(14rem, 1.3fr) repeat(${runs.length}, minmax(8.5rem, 1fr))`;

  return (
    <div className="space-y-6">
      {/* takeaways */}
      <section>
        <h3 className="mb-2 text-2xs font-semibold tracking-wider text-stone-500 uppercase">In short</h3>
        <ul className="space-y-1.5">
          {takeaways(runs).map((t) => (
            <li key={t} className="flex gap-2 text-sm leading-relaxed text-stone-700"><span className="mt-2 size-1.5 shrink-0 rounded-full bg-accent" />{t}</li>
          ))}
        </ul>
      </section>

      {/* scoreboard */}
      <section>
        <h3 className="mb-2 text-2xs font-semibold tracking-wider text-stone-500 uppercase">Scores · hover a metric for its formula</h3>
        <div className="card overflow-x-auto rounded-xl ring-1 ring-stone-200">
          <div className="min-w-fit">
            <div className="grid border-b border-stone-200 bg-stone-900/[0.03]" style={{ gridTemplateColumns: cols }}>
              <div className="px-3 py-2 text-2xs font-medium text-stone-500">What it tells you</div>
              {runs.map((r) => (
                <div key={r.id} className="border-l border-stone-200 px-3 py-2">
                  <div className="truncate text-xs font-semibold text-stone-900" title={r.name}>{r.name}</div>
                  <div className="truncate text-2xs text-stone-500" title={pipelineText(r.config)}>{pipelineText(r.config)}</div>
                </div>
              ))}
            </div>
            {GROUPS.map((g) => (
              <Fragment key={g.title}>
                <div className="border-b border-stone-200 bg-white/40 px-3 pt-3 pb-1.5">
                  <div className="text-small font-semibold text-stone-900">{g.title}</div>
                  {g.note && <div className="text-2xs text-stone-500">{g.note}</div>}
                </div>
                {g.metrics.map((m) => {
                  const vals = runs.map((r) => Number(r.summary[m.key]));
                  const max = Math.max(...vals);
                  const best = m.lowerIsBetter ? Math.min(...vals) : max;
                  const tie = vals.every((v) => v === best);
                  return (
                    <div key={m.key} className="grid border-b border-stone-200/70 last:border-b-0" style={{ gridTemplateColumns: cols }}>
                      <div className="px-3 py-2" title={m.formula}>
                        <div className="flex items-baseline gap-2">
                          <span className="text-xs font-semibold text-stone-800">{m.name}</span>
                          <span className="font-mono text-2xs text-stone-500">{m.formula.split(" · ")[0]}</span>
                          <span className="ml-auto text-2xs text-stone-400">{m.lowerIsBetter ? "lower is better" : "higher is better"}</span>
                        </div>
                        <div className="mt-0.5 text-2xs leading-snug text-stone-500">{m.asks}</div>
                      </div>
                      {runs.map((r, i) => {
                        const v = vals[i];
                        const isBest = runs.length > 1 && !tie && v === best;
                        const w = Math.max(0, Math.min(1, m.bar(v, r.summary, max)));
                        return (
                          <div key={r.id} className={`flex flex-col justify-center gap-1 border-l border-stone-200 px-3 py-2 ${isBest ? "bg-emerald-50/70" : ""}`}>
                            <div className="flex items-baseline gap-1.5">
                              <span className={`tabular text-sm font-semibold ${isBest ? "text-emerald-700" : "text-stone-800"}`}>{m.show(v, r.summary)}</span>
                              {isBest && <span className="rounded bg-emerald-600 px-1 text-2xs font-semibold text-white">best</span>}
                            </div>
                            <div className="h-1 rounded-full bg-stone-900/[0.06]">
                              <div className={`h-1 rounded-full ${m.lowerIsBetter ? "bg-stone-400" : isBest ? "bg-emerald-500" : "bg-accent/70"}`} style={{ width: `${w * 100}%` }} />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
              </Fragment>
            ))}
          </div>
        </div>
      </section>

      {/* per question */}
      <section>
        <h3 className="mb-1 text-2xs font-semibold tracking-wider text-stone-500 uppercase">Question by question · click a row to see what came back</h3>
        <div className="mb-2"><Legend k={k} /></div>
        <div className="card overflow-x-auto rounded-xl ring-1 ring-stone-200">
          <table className="w-full min-w-fit text-xs">
            <thead className="bg-stone-900/[0.03] text-2xs text-stone-500">
              <tr>
                <th className="px-3 py-2 text-left font-medium">Question</th>
                {runs.map((r) => <th key={r.id} className="max-w-36 truncate border-l border-stone-200 px-3 py-2 text-center font-medium" title={r.name}>{r.name}</th>)}
              </tr>
            </thead>
            <tbody>
              {ids.map((id) => {
                const q = runs[0].rows.find((r) => r.id === id)!;
                const open = question === id;
                return (
                  <Fragment key={id}>
                    <tr onClick={() => setQuestion(open ? null : id)} aria-expanded={open}
                      className={`cursor-pointer border-t border-stone-200 transition-colors hover:bg-white/60 ${open ? "bg-accent/[0.06]" : ""}`}>
                      <td className="px-3 py-1.5">
                        <div className="flex items-center gap-2">
                          <Icon name="chevron" className={`size-3 shrink-0 text-stone-400 transition-transform ${open ? "rotate-90" : ""}`} />
                          <span className="w-7 shrink-0 font-mono text-stone-500">{id}</span>
                          <span className="max-w-[28rem] truncate text-stone-700" title={q.question}>{q.question}</span>
                        </div>
                      </td>
                      {runs.map((run) => <td key={run.id} className="border-l border-stone-200 px-3 py-1.5 text-center"><Pill o={outcome(run.rows.find((x) => x.id === id), run.summary.k)} /></td>)}
                    </tr>
                    {open && (
                      <tr className="border-t border-stone-200 bg-white/40">
                        <td colSpan={runs.length + 1} className="px-3 py-3">
                          <QuestionDetail id={id} runs={runs} onOpen={onOpen} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function QuestionDetail({ id, runs, onOpen }: { id: string; runs: ExperimentRun[]; onOpen?: (m: GoldenMetrics) => void }) {
  const q = runs[0].rows.find((r) => r.id === id)!;
  return (
    <div className="space-y-2">
      <div className="text-xs text-stone-600">{q.relevant_in_corpus} right chunk{q.relevant_in_corpus === 1 ? "" : "s"} in the corpus. The green row is the first right chunk a run returned.</div>
      <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(${Math.min(runs.length, 4)}, minmax(14rem, 1fr))` }}>
        {runs.map((run) => {
          const r = run.rows.find((x) => x.id === id);
          const o = outcome(r, run.summary.k);
          return (
            <div key={run.id} className="card rounded-xl p-3 ring-1 ring-stone-200">
              <div className="mb-1.5 flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-xs font-semibold text-stone-800" title={run.name}>{run.name}</span>
                <Pill o={o} />
                {r?.map && onOpen && (
                  <button type="button" onClick={() => onOpen(r.map!)} className="btn-secondary rounded-md px-2 py-px text-2xs font-medium text-accent ring-1 ring-stone-300">map</button>
                )}
              </div>
              <div className="mb-2 text-2xs text-stone-500">{o.help}.</div>
              <ol className="space-y-1">
                {(r?.top ?? []).map((c, i) => {
                  const right = r?.first_relevant_rank === i + 1;
                  return (
                    <li key={c.id} className={`rounded-md px-1.5 py-1 text-2xs ${right ? "bg-emerald-50 ring-1 ring-emerald-200" : ""}`}>
                      <div className="flex flex-wrap items-center gap-1">
                        <span className={`font-mono ${right ? "font-semibold text-emerald-700" : "text-stone-500"}`}>#{i + 1}</span>
                        <ChunkLink id={c.id}>{c.file}</ChunkLink>
                        {c.section ? <span className="text-stone-500">S{String(c.section)}</span> : null}
                        <YearBadge year={c.year} /><AccessBadge access={c.access} />
                      </div>
                      <div className="line-clamp-2 text-stone-500">{c.snippet}</div>
                    </li>
                  );
                })}
              </ol>
            </div>
          );
        })}
      </div>
    </div>
  );
}
