import { createContext, useContext, type ReactNode } from "react";
import type { Catalog, Config, Strategy } from "../types";

// ------------------------------------------------------------------ stage colours (full class names for Tailwind)
export const STAGE_STYLE: Record<string, { chip: string; dot: string; bar: string; rail: string; text: string }> = {
  Cache: { chip: "bg-lime-50 text-lime-800 ring-lime-200", dot: "bg-lime-500", bar: "bg-lime-400", rail: "border-lime-300", text: "text-lime-700" },
  Agentic: { chip: "bg-violet-50 text-violet-700 ring-violet-200", dot: "bg-violet-500", bar: "bg-violet-400", rail: "border-violet-300", text: "text-violet-700" },
  Query: { chip: "bg-sky-50 text-sky-700 ring-sky-200", dot: "bg-sky-500", bar: "bg-sky-400", rail: "border-sky-300", text: "text-sky-700" },
  Retrieve: { chip: "bg-emerald-50 text-emerald-700 ring-emerald-200", dot: "bg-emerald-500", bar: "bg-emerald-400", rail: "border-emerald-300", text: "text-emerald-700" },
  "Post-process": { chip: "bg-amber-50 text-amber-800 ring-amber-200", dot: "bg-amber-500", bar: "bg-amber-400", rail: "border-amber-300", text: "text-amber-800" },
  Corrective: { chip: "bg-rose-50 text-rose-700 ring-rose-200", dot: "bg-rose-500", bar: "bg-rose-400", rail: "border-rose-300", text: "text-rose-700" },
  Context: { chip: "bg-indigo-50 text-indigo-700 ring-indigo-200", dot: "bg-indigo-500", bar: "bg-indigo-400", rail: "border-indigo-300", text: "text-indigo-700" },
  Generate: { chip: "bg-teal-50 text-teal-700 ring-teal-200", dot: "bg-teal-500", bar: "bg-teal-400", rail: "border-teal-300", text: "text-teal-700" },
};
const FALLBACK = { chip: "bg-stone-100 text-stone-700 ring-stone-200", dot: "bg-stone-400", bar: "bg-stone-400", rail: "border-stone-300", text: "text-stone-700" };
export const stageStyle = (stage: string) => STAGE_STYLE[stage] ?? FALLBACK;

export function StageChip({ stage }: { stage: string }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-px text-2xs font-semibold tracking-wide ring-1 ${stageStyle(stage).chip}`}>
      {stage}
    </span>
  );
}

// ------------------------------------------------------------------ badges
const STALE = /AY 20(1\d|2[0-4])-/;

export function AccessBadge({ access }: { access?: string | null }) {
  if (!access) return null;
  const style =
    access === "public" ? "bg-emerald-50 text-emerald-700" : access === "ca_advisor" ? "bg-amber-50 text-amber-800" : "bg-rose-50 text-rose-700";
  return <span className={`rounded-full px-1.5 py-px text-2xs font-medium ${style}`}>{access}</span>;
}

export function YearBadge({ year }: { year?: string | null }) {
  if (!year) return null;
  const stale = STALE.test(year);
  return (
    <span title={stale ? "stale: newest year on the page is before AY 2025-26" : "fresh"}
      className={`rounded-full px-1.5 py-px text-2xs font-medium ${stale ? "bg-stone-200/80 text-stone-500 line-through" : "bg-sky-50 text-sky-700"}`}>
      {year}
    </span>
  );
}

export function LlmBadge({ calls }: { calls: number }) {
  if (!calls) return null;
  return (
    <span title="Gemini calls" className="rounded-full bg-violet-50 px-1.5 py-px text-2xs font-medium text-violet-700 ring-1 ring-violet-200">
      {calls} LLM
    </span>
  );
}

export function Toggle({ on, onChange, disabled }: { on: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} disabled={disabled} onClick={() => onChange(!on)}
      className={`relative h-5 w-8.5 shrink-0 rounded-full transition-colors duration-150 ${on ? "bg-accent" : "bg-stone-300"} ${disabled ? "opacity-40" : "active:[&>span]:w-5"}`}>
      <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-all duration-150 ${on ? "left-[calc(100%-2px)] -translate-x-full" : "left-0.5"}`} />
    </button>
  );
}

export function Spinner({ className = "" }: { className?: string }) {
  return <span className={`inline-block size-3.5 animate-spin rounded-full border-2 border-black/10 border-t-accent ${className}`} />;
}

export const fmtMs = (ms?: number) => (ms === undefined ? "" : ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`);

export function Section({ title, right, children }: { title: string; right?: ReactNode; children: ReactNode }) {
  return (
    <div className="mb-4">
      <div className="mb-1.5 flex items-center justify-between">
        <h3 className="text-2xs font-semibold uppercase tracking-wider text-stone-500">{title}</h3>
        {right}
      </div>
      {children}
    </div>
  );
}

// ------------------------------------------------------------------ cost estimate (same rule as backend estimate_llm_calls)
export function estimateCalls(config: Config, strategies: Strategy[], hasHistory = true) {
  let total = 0; // generation is the `generate` strategy
  for (const s of strategies) {
    if (s.key === "rewrite_followup" && !hasHistory) continue;
    if (s.key === "self_rag" && config.generate === false) continue;
    if (config[s.key] === true) total += s.llm_calls;
  }
  return total;
}

/** Experiments only run the query + retrieval half: only query-stage LLM calls count. */
export function experimentCalls(config: Config, strategies: Strategy[]) {
  return strategies.filter((s) => s.stage === "Query" && s.key !== "rewrite_followup" && config[s.key] === true)
    .reduce((n, s) => n + s.llm_calls, 0);
}

// ------------------------------------------------------------------ app-wide actions
type AppCtx = {
  catalog: Catalog | null;
  persona: string;
  openChunk: (id: string) => void;
  openGuide: (doc: string) => void;
  openGuidePage: (doc: string) => void;
};
export const AppContext = createContext<AppCtx>({ catalog: null, persona: "asha", openChunk: () => {}, openGuide: () => {}, openGuidePage: () => {} });
export const useApp = () => useContext(AppContext);

export function ChunkLink({ id, children }: { id: string; children?: ReactNode }) {
  const { openChunk } = useApp();
  return (
    <button type="button" onClick={() => openChunk(id)} title={id}
      className="text-left font-mono text-2xs text-accent transition hover:underline">
      {children ?? id}
    </button>
  );
}
