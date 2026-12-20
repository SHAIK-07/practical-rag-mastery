import { Suspense, lazy, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Step } from "../types";
import { DataView } from "./DataView";
import { Drawer } from "./Drawer";
import { LlmBadge, Spinner, StageChip, fmtMs, stageStyle, useApp } from "./ui";
import { Icon } from "./Icon";

// Which study guide explains each step.
const KIND_DOC: Record<string, string> = {
  embedding: "03_embeddings_and_hybrid_search", sparse: "03_embeddings_and_hybrid_search", dense: "03_embeddings_and_hybrid_search",
  fusion: "03_embeddings_and_hybrid_search", weighted: "03_embeddings_and_hybrid_search", mmr: "03_embeddings_and_hybrid_search",
  retrieve: "03_embeddings_and_hybrid_search", personal: "09_production_pipeline_and_rbac",
  rerank: "05_reranking_and_compression", select: "05_reranking_and_compression", context: "05_reranking_and_compression",
  rewrite: "04_query_transformations", multi_query: "04_query_transformations", hyde: "04_query_transformations",
  step_back: "04_query_transformations", decompose: "04_query_transformations", self_query: "04_query_transformations",
  router: "07_langgraph_agentic_rag", tax_inputs: "07_langgraph_agentic_rag", calculator: "07_langgraph_agentic_rag",
  interrupt: "08_advanced_langgraph_patterns", refuse: "07_langgraph_agentic_rag",
  crag_grade: "08_advanced_langgraph_patterns", crag_rewrite: "08_advanced_langgraph_patterns", give_up: "08_advanced_langgraph_patterns",
  self_rag: "08_advanced_langgraph_patterns", generate: "06_rag_evaluation", question: "README", cache: "10_caching_and_incremental_indexing",
};

/** HIT / MISS for cache steps, and for steps that used a cache inside (query vectors, the final answer). */
function CacheBadge({ step }: { step: Step }) {
  const status = (step.kind === "cache" ? step.data.status : step.data.embedding_cache ?? step.data.llm_cache) as string | undefined;
  if (status !== "hit" && status !== "miss") return null;
  return status === "hit"
    ? <span className="rounded-full bg-lime-100 px-1.5 py-px text-2xs font-bold tracking-wide text-lime-800 ring-1 ring-lime-300">HIT</span>
    : <span className="rounded-full bg-stone-100 px-1.5 py-px text-2xs font-semibold tracking-wide text-stone-500 ring-1 ring-stone-200">MISS</span>;
}

const IndexExplorer = lazy(() => import("./data/IndexViz").then((m) => ({ default: m.IndexExplorer })));
const INDEX_KINDS: Record<string, "hnsw" | "bm25"> = { dense: "hnsw", sparse: "bm25", embedding: "hnsw" };

/** The index view for a retrieval step's own query: HNSW layers / IVF clusters / BM25 postings, in a side drawer. */
function IndexDrawer({ query, tab, onClose }: { query: string; tab: "hnsw" | "bm25"; onClose: () => void }) {
  const { persona } = useApp();
  return createPortal(
    <Drawer wide onClose={onClose} title={<span>How the index searched · <span className="font-normal text-stone-500">{query}</span></span>}>
      <Suspense fallback={<div className="flex justify-center p-8"><Spinner /></div>}>
        <IndexExplorer initialQuery={query} initialTab={tab} persona={persona} compact />
      </Suspense>
    </Drawer>,
    document.body,
  );
}

export function StepCard({ step, maxMs }: { step: Step; maxMs: number }) {
  const [open, setOpen] = useState(false);
  const [indexView, setIndexView] = useState(false);
  const indexTab = INDEX_KINDS[step.kind];
  const indexQuery = typeof step.data?.query === "string" ? step.data.query : "";
  const seen = useRef(false);                        // keep details mounted after the first open, so closing animates too
  if (open) seen.current = true;
  const { openGuide } = useApp();
  const style = stageStyle(step.stage);
  const skipped = step.status === "skipped";
  const error = step.status === "error";
  const hasData = Object.keys(step.data ?? {}).length > 0;
  return (
    <li className="relative pl-6">
      <span className={`absolute top-3 left-[3px] size-2.5 rounded-full ring-4 ring-stone-50 transition ${skipped ? "bg-stone-300" : error ? "bg-red-500" : style.dot}`} />
      <div className={`rounded-lg transition-colors duration-150 ${open ? "card ring-1 ring-stone-200" : "hover:bg-white"} ${skipped ? "opacity-55" : ""}`}>
        <button type="button" onClick={() => setOpen(!open)} className="flex w-full items-start gap-2 px-3 py-2 text-left">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-small font-semibold text-stone-800">{step.name}</span>
              <StageChip stage={step.stage} />
              {skipped && <span className="text-2xs tracking-wide text-stone-500">skipped</span>}
              {error && <span className="text-2xs font-semibold text-red-600">{step.kind === "cache" ? "leak" : "error"}</span>}
              <CacheBadge step={step} />
            </div>
            <div className={`mt-0.5 text-xs text-stone-500 ${open ? "" : "line-clamp-1"}`}>{step.summary}</div>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1.5 pt-0.5">
            <div className="flex items-center gap-1.5">
              <LlmBadge calls={step.llm_calls} />
              <span className="w-12 text-right font-mono text-2xs text-stone-500">{step.ms ? fmtMs(step.ms) : ""}</span>
              <Icon name="chevron" className={`size-3.5 text-stone-400 transition-transform duration-200 ${open ? "rotate-90" : ""}`} />
            </div>
            <div className="h-1 w-20 overflow-hidden rounded-full bg-black/5">
              <div className={`h-1 origin-left rounded-full transition-[width] duration-700 ease-out ${style.bar}`}
                style={{ width: `${Math.max(step.ms ? 4 : 0, (step.ms / maxMs) * 100)}%` }} />
            </div>
          </div>
        </button>
        <div className={`grid transition-[grid-template-rows] duration-400 ease-[cubic-bezier(0.22,1,0.36,1)] ${open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}>
          <div className="overflow-hidden">
            {seen.current && (
              <div className="border-t border-stone-200 px-3.5 py-3 animate-fade-in">
                {indexTab && indexQuery && !skipped && (
                  <button type="button" onClick={() => setIndexView(true)}
                    className="mb-2.5 flex w-full items-center gap-2.5 rounded-lg btn-secondary px-3 py-2 text-left ring-1 ring-stone-200 transition hover:bg-white hover:ring-stone-300">
                    <Icon name="network" className="size-4 text-indigo-600" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-xs font-semibold text-stone-800">How the index searched</span>
                      <span className="block text-2xs text-stone-500">{indexTab === "bm25" ? "the inverted index: postings per word and how each word adds to the score" : "the HNSW layers and the path to the nearest chunks; also IVF clusters, Flat and PQ"} · animated, for this query</span>
                    </span>
                    <Icon name="arrowright" className="size-3.5 text-stone-400" />
                  </button>
                )}
                {hasData ? <DataView data={step.data} /> : <div className="text-xs text-stone-500">no details</div>}
                <div className="mt-2.5 flex gap-3 text-2xs text-stone-500">
                  <span>node <span className="font-mono text-stone-500">{step.node}</span></span>
                  {KIND_DOC[step.kind] && (
                    <button type="button" className="flex items-center gap-1 text-accent hover:underline" onClick={() => openGuide(KIND_DOC[step.kind])}><Icon name="book" className="size-3" />study guide</button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
      {indexView && indexTab && <IndexDrawer query={indexQuery} tab={indexTab} onClose={() => setIndexView(false)} />}
    </li>
  );
}

/** The "Worked for 3.2 s" disclosure ABOVE each answer (as in ChatGPT / Claude): collapsed by default, so the answer
 * reads first. While the turn runs, its label is the step running now. Open, it shows `children` (sources, run
 * details) and then every step of the trace. */
export function TraceTimeline({ steps, live, status, llmCalls, ms, sources, children }: {
  steps: Step[]; live: boolean; status?: string; llmCalls?: number; ms?: number; sources?: string; children?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const seen = useRef(false);
  if (open) seen.current = true;
  const maxMs = Math.max(1, ...steps.map((s) => s.ms || 0));
  const calls = llmCalls ?? steps.reduce((n, s) => n + (s.llm_calls || 0), 0);
  const total = ms ?? steps.reduce((n, s) => n + (s.ms || 0), 0);
  const byStage = new Map<string, number>();
  for (const s of steps) byStage.set(s.stage, (byStage.get(s.stage) ?? 0) + (s.ms || 0));
  const stageTotal = [...byStage.values()].reduce((a, b) => a + b, 0) || 1;
  const label = live ? `${steps.length ? steps[steps.length - 1].name : "Thinking"}…`
    : status === "interrupted" ? "Paused, waiting for you"
    : status === "error" ? `Stopped${total ? ` after ${fmtMs(total)}` : ""}`
    : `Worked for ${fmtMs(total)}`;
  const details = [`${steps.length} step${steps.length === 1 ? "" : "s"}`, `${calls} LLM call${calls === 1 ? "" : "s"}`,
    ...(sources ? [sources] : [])].join(" · ");

  return (
    <div>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open}
        className="group flex items-center gap-1.5 rounded-md py-1 text-left text-small text-stone-500 transition-colors hover:text-stone-800">
        {live && <Spinner />}
        <span className={live ? "shimmer-text font-medium" : "font-medium"}>{label}</span>
        <span className="font-mono text-2xs text-stone-400 transition-colors group-hover:text-stone-500">{details}</span>
        <Icon name="chevron" className={`size-3.5 transition-transform duration-200 ${open ? "rotate-90" : ""}`} />
      </button>
      <div className={`grid transition-[grid-template-rows] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}>
        <div className="overflow-hidden">
          {seen.current && (
            <div className="mt-1.5 mb-1 space-y-3 rounded-xl bg-stone-50/80 p-3 ring-1 ring-stone-200">
              {children}
              {steps.length > 0 && (
                <div>
                  <div className="mb-1 flex items-center gap-2 px-1.5">
                    <span className="text-2xs font-semibold tracking-wide text-stone-500 uppercase">Steps</span>
                    <div className="ml-auto flex h-1.5 w-44 gap-px overflow-hidden rounded-full bg-black/5" title="time per stage">
                      {[...byStage.entries()].map(([stage, t]) => (
                        <div key={stage} className={`${stageStyle(stage).bar} transition-[width] duration-700 ease-out`} style={{ width: `${(t / stageTotal) * 100}%` }} title={`${stage}: ${fmtMs(t)}`} />
                      ))}
                    </div>
                  </div>
                  <ol className="relative space-y-0.5 before:absolute before:top-3 before:bottom-4 before:left-[8px] before:w-px before:bg-stone-200">
                    {steps.map((s, i) => <StepCard key={i} step={s} maxMs={maxMs} />)}
                    {live && (
                      <li className="flex items-center gap-2 pl-6 text-xs text-stone-500">
                        <span className="flow-line h-4 w-0.5 rounded-full" /> <span className="shimmer-text">running…</span>
                      </li>
                    )}
                  </ol>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
