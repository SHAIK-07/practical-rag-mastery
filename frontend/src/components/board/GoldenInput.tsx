import { useEffect, useRef, useState } from "react";
import type { Golden } from "../../types";
import { Icon } from "../Icon";
import { AccessBadge } from "../ui";

/** The board's input: your own question (compare the pipelines), or golden questions (compare and evaluate them).
 *  One golden question runs the whole pipeline with its answer; two or more score retrieval on each (no answers). */
export function GoldenInput({ golden, ids, onIds, question, onQuestion, onEnter }: {
  golden: Golden[];
  ids: string[];
  onIds: (ids: string[]) => void;
  question: string;
  onQuestion: (q: string) => void;
  onEnter: () => void;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("mousedown", close); window.addEventListener("keydown", esc);
    return () => { window.removeEventListener("mousedown", close); window.removeEventListener("keydown", esc); };
  }, [open]);
  const scored = golden.filter((g) => g.eval_type !== "out_of_scope");
  const toggle = (id: string) => onIds(ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);
  const one = ids.length === 1 ? golden.find((g) => g.id === ids[0]) : undefined;

  return (
    <div ref={box} className="relative flex min-w-64 flex-1 items-center rounded-lg card ring-1 ring-stone-200 focus-within:ring-2 focus-within:ring-accent/40">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} title="pick golden questions to evaluate the pipelines"
        className={`ml-0.5 flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-xs font-medium transition ${open || ids.length ? "bg-accent/10 text-accent" : "text-stone-600 hover:bg-stone-100"}`}>
        <Icon name="flag" className="size-3.5" />Golden{ids.length ? ` · ${ids.length}` : ""}
        <Icon name="chevron" className={`size-3 transition-transform ${open ? "-rotate-90" : "rotate-90"}`} />
      </button>
      {ids.length ? (
        <div className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-sm">
          <span className="min-w-0 flex-1 truncate text-stone-800" title={one?.question}>
            {one ? <><span className="mr-1.5 font-mono text-2xs text-stone-500">{one.id}</span>{one.question}</>
              : <><b>{ids.length} golden questions</b><span className="text-stone-500"> · retrieval is scored on each</span></>}
          </span>
          <button type="button" onClick={() => onIds([])} title="type your own question instead" aria-label="clear the golden questions"
            className="rounded p-0.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700"><Icon name="x" className="size-3.5" /></button>
        </div>
      ) : (
        <input value={question} onChange={(e) => onQuestion(e.target.value)} onKeyDown={(e) => e.key === "Enter" && onEnter()}
          placeholder="Your own question (to compare), or pick golden questions (to evaluate)…" className="min-w-0 flex-1 bg-transparent px-2 py-1.5 text-sm outline-none" />
      )}

      {open && (
        <div className="glass-strong absolute top-full left-0 z-50 mt-1.5 flex max-h-[70vh] w-[36rem] flex-col overflow-hidden rounded-xl bg-white/95! animate-fade-in">
          <div className="flex items-center gap-2 border-b border-stone-200 px-3 py-2">
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-stone-900">Golden questions</div>
              <div className="text-2xs text-stone-500">Each has a known answer, so the pipelines are evaluated, not just compared.</div>
            </div>
            <button type="button" onClick={() => onIds(scored.map((g) => g.id))} className="btn-secondary rounded-md px-2 py-1 text-2xs font-semibold text-accent ring-1 ring-stone-300">All {scored.length}</button>
            <button type="button" onClick={() => onIds([])} className="rounded-md px-2 py-1 text-2xs text-stone-600 hover:bg-stone-100">None</button>
          </div>
          <div className="flex-1 overflow-y-auto p-1.5">
            {golden.map((g) => {
              const on = ids.includes(g.id);
              const refusal = g.eval_type === "out_of_scope";
              return (
                <label key={g.id} className={`flex cursor-pointer items-start gap-2.5 rounded-md px-2.5 py-2 transition-colors hover:bg-stone-900/[0.04] ${on ? "bg-accent/[0.06]" : ""}`}>
                  <input type="checkbox" className="mt-1 accent-accent" checked={on} onChange={() => toggle(g.id)} />
                  <span className="mt-0.5 shrink-0 rounded-md bg-stone-100 px-1.5 py-px font-mono text-2xs font-semibold text-stone-600">{g.id}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-small leading-snug text-stone-800">{g.question}</span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-2xs text-stone-500">
                      {g.eval_type.replaceAll("_", " ")}
                      {g.required_access !== "public" && <AccessBadge access={g.required_access} />}
                      {g.owner_id !== "shared" && <span>owner {g.owner_id} (asha)</span>}
                      {refusal && <span className="text-amber-700">no answer in the corpus: run it alone to check the pipeline refuses</span>}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
          <div className="border-t border-stone-200 px-3 py-2 text-2xs leading-snug text-stone-600">
            <b>One question:</b> the whole pipeline runs (with its answer) as the persona you picked, then it is scored.{" "}
            <b>Two or more:</b> only retrieval runs, as persona root like notebooks 03 and 06, and each question is scored. No answers are written.
          </div>
        </div>
      )}
    </div>
  );
}
