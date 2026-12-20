// What a page shows before its requirements exist. First run: the knowledge base is not built yet, so Chat,
// Experiments and Data say what they need and list the notebooks to run, in order, with the exact commands.
// Banners cover the softer cases: Guide without data (LIVE labs only), and answers without a Gemini key.
import { IconTile } from "./Icon";
import { useState, type ReactNode } from "react";
import { api } from "../api";
import type { NotReadyInfo } from "../types";
import { CodeBlock } from "./CodeBlock";
import { Spinner } from "./ui";

export type SetupPage = "chat" | "experiments" | "data";

const PAGE: Record<SetupPage, { icon: string; title: string; why: string }> = {
  chat: { icon: "chat", title: "Chat needs the knowledge base",
    why: "Every answer is built from chunks retrieved from the vector and BM25 indexes. Those are made by the notebooks, from official documents you download yourself (they are not in the repository)." },
  experiments: { icon: "flask", title: "The Experiments board needs the knowledge base",
    why: "Every block searches, fuses or reranks the indexed chunks, and the golden-set runs score against them." },
  data: { icon: "folder", title: "Nothing to show yet",
    why: "This tab shows what the notebooks build: the downloaded files, their chunks, the vectors, the indexes, hashes and caches." },
};

const TIME: Record<string, string> = { "00": "several minutes the first time (it downloads politely)", "02": "under a minute", "03": "about 6 minutes on the CPU, no API calls" };

export function SetupNeeded({ page, info, onHome, onReady }: { page: SetupPage; info: NotReadyInfo; onHome: () => void; onReady: () => void }) {
  const p = PAGE[page];
  return (
    <div className="glass flex h-full min-h-0 flex-1 overflow-y-auto rounded-2xl">
      <div className="m-auto w-full max-w-2xl px-6 py-8">
        <IconTile name={p.icon} size="lg" tone="bg-amber-50 text-amber-700" />
        <h2 className="mt-4 text-xl font-semibold tracking-tight text-stone-900">{p.title}</h2>
        <p className="mt-1.5 text-small leading-relaxed text-stone-600">{p.why}</p>
        <div className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-small text-amber-900 ring-1 ring-amber-200">{info.detail}</div>

        <div className="mt-6 text-xs font-medium text-stone-500">Run these, in order, from the repo root</div>
        <ol className="mt-2 space-y-2.5">
          {info.steps.map((s) => (
            <li key={s.id} className="rounded-lg card p-3.5 ring-1 ring-stone-200">
              <div className="flex items-center gap-2.5">
                <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-stone-900 font-mono text-2xs font-semibold text-white">{s.notebook}</span>
                <span className="text-small font-semibold text-stone-900">{s.title}</span>
              </div>
              <div className="mt-1 pl-9.5 text-xs text-stone-500">Writes <code>{s.builds}</code>{TIME[s.notebook] ? ` · ${TIME[s.notebook]}` : ""}</div>
              <div className="mt-2 pl-9.5"><CodeBlock code={s.command} /></div>
            </li>
          ))}
        </ol>
        <p className="mt-3 text-xs text-stone-500">
          No restart needed: once the notebooks have written their files, press <b>Check again</b>. The notebooks can also be run one cell at a time in Jupyter (<code>jupyter notebook notebooks/</code>).
        </p>

        <div className="mt-5 flex flex-wrap items-center gap-2.5">
          <RecheckButton onReady={onReady} />
          <button type="button" onClick={onHome} className="rounded-full bg-white px-4 py-1.5 text-small font-semibold text-stone-700 ring-1 ring-black/10 hover:bg-stone-50">Full setup checklist on Home</button>
        </div>
        <div className="mt-5 rounded-2xl card p-3 text-xs text-stone-500 ring-1 ring-stone-200">
          <b className="text-stone-700">Works already:</b> Home, and the Guide's study guides with their animated diagrams and the INTERACTIVE and ILLUSTRATIVE labs. Only LIVE labs need the data.
        </div>
      </div>
    </div>
  );
}

function RecheckButton({ onReady }: { onReady: () => void }) {
  const [state, setState] = useState<{ busy: boolean; note?: string }>({ busy: false });
  const run = () => {
    setState({ busy: true });
    api.setup(true)
      .then((s) => { if (s.kb_ready) onReady(); setState({ busy: false, note: s.kb_ready ? "Loaded." : s.not_ready?.detail ?? "Still missing." }); })
      .catch((e) => setState({ busy: false, note: String(e.message ?? e) }));
  };
  return (
    <span className="flex flex-wrap items-center gap-2.5">
      <button type="button" onClick={run} disabled={state.busy} className="btn-primary flex items-center gap-1.5 rounded-md px-4 py-1.5 text-small font-semibold">
        {state.busy && <Spinner className="size-3" />} Check again
      </button>
      {state.note && <span className="text-xs text-stone-500">{state.note}</span>}
    </span>
  );
}

/** A slim notice above a page that still works, but not fully. */
export function Notice({ tone = "amber", children, action }: { tone?: "amber" | "rose"; children: ReactNode; action?: ReactNode }) {
  const c = tone === "rose" ? "bg-rose-50/90 text-rose-900 ring-rose-200" : "bg-amber-50/90 text-amber-900 ring-amber-200";
  return (
    <div className={`flex shrink-0 flex-wrap items-center gap-2 rounded-2xl px-4 py-2 text-small ring-1 ${c}`} style={{ animation: "fade-up 0.4s var(--ease-spring) both" }}>
      <span className="min-w-0 flex-1">{children}</span>
      {action}
    </div>
  );
}
