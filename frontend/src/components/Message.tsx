import { useMemo, useState } from "react";
import type { ChatTurn, Citation } from "../types";
import { Markdown } from "./Markdown";
import { TraceTimeline } from "./TraceTimeline";
import { AccessBadge, YearBadge, fmtMs, useApp } from "./ui";

/** [1] / [1, 3] in the answer become links that the custom <a> renders as citation chips. */
function linkCitations(text: string) {
  return text.replace(/\[(\d+(?:\s*,\s*\d+)*)\](?!\()/g, (_, nums: string) =>
    nums.split(",").map((n) => `[${n.trim()}](#cite-${n.trim()})`).join(""));
}

function citedNumbers(text: string) {
  const used = new Set<number>();
  for (const m of text.matchAll(/\[(\d+(?:\s*,\s*\d+)*)\]/g)) m[1].split(",").forEach((n) => used.add(Number(n)));
  return used;
}

function CitationChip({ n, citation }: { n: number; citation?: Citation }) {
  const { openChunk } = useApp();
  return (
    <button type="button" disabled={!citation} onClick={() => citation && openChunk(citation.id)}
      title={citation ? `${citation.title} (${citation.id})` : "not in the context: invalid citation"}
      className={`mx-0.5 inline-flex h-[1.15rem] min-w-[1.15rem] items-center justify-center rounded-full px-1 align-text-top text-2xs font-semibold transition animate-pop ${citation ? "bg-accent/12 text-accent hover:bg-accent/20" : "bg-red-100 text-red-700"}`}>
      {n}
    </button>
  );
}

export function Message({ turn, onReply }: { turn: ChatTurn; onReply: (text: string) => void }) {
  const [reply, setReply] = useState("");
  const used = citedNumbers(turn.answer);
  const byN = useMemo(() => new Map(turn.citations.map((c) => [c.n, c])), [turn.citations]);
  const answerComponents = useMemo(() => ({   // stable, so streaming tokens don't remount the answer's elements
    a: ({ href, children }: { href?: string; children?: React.ReactNode }) =>
      href?.startsWith("#cite-") ? <CitationChip n={Number(href.slice(6))} citation={byN.get(Number(href.slice(6)))} />
        : <a href={href} target="_blank" rel="noreferrer">{children}</a>,
  }), [byN]);
  const live = turn.status === "streaming";
  const { openChunk } = useApp();
  const enabled = Object.entries(turn.config ?? {}).filter(([, v]) => v === true).map(([k]) => k);

  const showWork = live || turn.steps.length > 0;
  const cited = turn.citations.filter((c) => used.has(c.n)).length;

  return (
    <div className="space-y-3">
      <div className="flex justify-end animate-fade-up">
        <div className="max-w-[80%] rounded-2xl rounded-br-md bg-stone-900/[0.06] px-4 py-2 text-sm leading-relaxed whitespace-pre-wrap text-stone-900">
          {turn.question}
        </div>
      </div>

      <div className="space-y-1.5">
        {showWork && (
          <TraceTimeline steps={turn.steps} live={live} status={turn.status} llmCalls={turn.llm_calls} ms={turn.ms}
            sources={cited ? `${cited} cited` : turn.citations.length ? `${turn.citations.length} retrieved` : undefined}>
            {(turn.status === "done" || turn.status === "error") && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1.5 font-mono text-2xs text-stone-500">
                {turn.persona && <span>as {turn.persona}</span>}
                {turn.route && <span className="text-violet-700">route: {turn.route}</span>}
                {turn.ms !== undefined && <span>{fmtMs(turn.ms)}</span>}
                {turn.llm_calls !== undefined && <span className="text-violet-700">{turn.llm_calls} LLM call{turn.llm_calls === 1 ? "" : "s"}</span>}
                {enabled.length > 0 && <span title={enabled.join(", ")}>{enabled.length} strategies</span>}
              </div>
            )}
            {turn.citations.length > 0 && (
              <div>
                <div className="mb-1 px-1.5 text-2xs font-semibold tracking-wide text-stone-500 uppercase">
                  Sources sent to the model{used.size ? ` · ${cited} cited` : ""}
                </div>
                <div className="space-y-0.5">
                  {turn.citations.map((c) => (
                    <button key={c.n} type="button" onClick={() => openChunk(c.id)}
                      className={`flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-xs transition hover:bg-white ${used.size && !used.has(c.n) ? "opacity-55" : ""}`}
                      title={used.has(c.n) ? "cited in the answer" : "sent to the LLM but not cited"}>
                      <span className="inline-flex h-[1.15rem] min-w-[1.15rem] items-center justify-center rounded-full bg-accent/12 px-1 text-2xs font-semibold text-accent">{c.n}</span>
                      <span className="truncate text-stone-700">{c.title || c.path}</span>
                      {c.page ? <span className="text-stone-500">p.{c.page}</span> : null}
                      <YearBadge year={c.year} />
                      <AccessBadge access={c.access} />
                      {c.note && <span className="text-2xs text-indigo-600">{c.note}</span>}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </TraceTimeline>
        )}

        {turn.answer && (
          <div className={`prose-answer text-sm text-stone-800 ${live ? "caret" : ""}`}>
            <Markdown text={linkCitations(turn.answer)} components={answerComponents} />
          </div>
        )}

        {turn.status === "interrupted" && (
          <form className="mt-2 rounded-lg bg-amber-50 p-4 ring-1 ring-amber-200 animate-pop"
            onSubmit={(e) => { e.preventDefault(); if (reply.trim()) { onReply(reply.trim()); setReply(""); } }}>
            <div className="mb-2.5 flex items-start gap-2 text-sm text-amber-900">
              <span className="relative mt-1 flex size-2">
                <span className="absolute inline-flex size-full animate-ping rounded-full bg-amber-500 opacity-60" />
                <span className="relative inline-flex size-2 rounded-full bg-amber-500" />
              </span>
              <div><span className="font-semibold">Paused, waiting for you.</span> {turn.ask}</div>
            </div>
            <div className="flex gap-2">
              <input autoFocus value={reply} onChange={(e) => setReply(e.target.value)} placeholder="e.g. 14 lakh a year"
                className="flex-1 rounded-lg bg-white px-3 py-1.5 text-sm ring-1 ring-amber-300 outline-none focus:ring-2 focus:ring-amber-400" />
              <button className="rounded-lg bg-amber-600 px-4 py-1.5 text-sm font-semibold text-white transition hover:bg-amber-700">Resume</button>
            </div>
            <div className="mt-2 text-2xs text-amber-800">LangGraph saved the state with interrupt(); your reply resumes the same run with Command(resume=…).</div>
          </form>
        )}

        {turn.status === "error" && (
          <div className="mt-2 rounded-lg bg-red-50 px-4 py-2.5 text-sm text-red-700 ring-1 ring-red-200 animate-pop">{turn.error}</div>
        )}
      </div>
    </div>
  );
}
