import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Golden } from "../types";
import { AccessBadge } from "./ui";

/** ★ button + searchable list of golden questions. Portalled and opaque, so text behind never shows through
 *  (a blurred menu inside a blurred bar loses its own blur). */
export function GoldenPicker({ golden, onPick, className = "" }: { golden: Golden[]; onPick: (q: string) => void; className?: string }) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const [pos, setPos] = useState({ left: 0, y: 0, up: true, maxHeight: 400 });
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  const place = () => {
    const r = button.current?.getBoundingClientRect();
    if (!r) return;
    const up = r.top > window.innerHeight - r.bottom;
    const room = up ? r.top - 16 : window.innerHeight - r.bottom - 16;
    // anchor with `bottom` when opening upwards: a transform would be overridden by the pop animation's own transform
    setPos({ left: Math.max(8, Math.min(r.left, window.innerWidth - 560)), y: up ? window.innerHeight - r.top + 8 : r.bottom + 8, up, maxHeight: Math.min(460, room) });
  };
  useLayoutEffect(() => { if (open) place(); }, [open]);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!menu.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", key);
    window.addEventListener("resize", place);
    return () => { window.removeEventListener("mousedown", close); window.removeEventListener("keydown", key); window.removeEventListener("resize", place); };
  }, [open]);

  const q = filter.toLowerCase();
  const shown = golden.filter((g) => !q || g.question.toLowerCase().includes(q) || g.id.toLowerCase().includes(q) || g.eval_type.includes(q));
  return (
    <>
      <button ref={button} type="button" onClick={() => setOpen(!open)} title="golden questions (data/eval/golden_qa.json)"
        className={`flex h-9 shrink-0 items-center gap-1 rounded-lg px-2.5 text-xs font-medium transition ${open ? "bg-accent/10 text-accent" : "text-stone-600 hover:bg-stone-100"} ${className}`}>
        ★ Golden
      </button>
      {open && createPortal(
        <div ref={menu} style={{ left: pos.left, maxHeight: pos.maxHeight, ...(pos.up ? { bottom: pos.y } : { top: pos.y }) }}
          className={`glass-strong fixed z-[70] flex w-[34rem] flex-col overflow-hidden rounded-lg animate-pop ${pos.up ? "origin-bottom-left" : "origin-top-left"}`}>
          <div className="border-b border-stone-200 p-2">
            <input autoFocus value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Search the 13 golden questions…"
              className="w-full rounded-md bg-stone-100 px-3 py-1.5 text-sm outline-none focus:ring-2 focus:ring-accent/40" />
          </div>
          <div className="flex-1 overflow-y-auto p-1.5">
            {shown.map((g, i) => (
              <button key={g.id} type="button" style={{ animationDelay: `${i * 18}ms` }}
                onClick={() => { onPick(g.question); setOpen(false); setFilter(""); }}
                className="flex w-full items-start gap-2.5 rounded-md px-2.5 py-2 text-left transition-colors hover:bg-stone-100">
                <span className="mt-0.5 shrink-0 rounded-md bg-stone-100 px-1.5 py-px font-mono text-2xs font-semibold text-stone-600">{g.id}</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-small leading-snug text-stone-800">{g.question}</span>
                  <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-2xs text-stone-500">
                    {g.eval_type.replaceAll("_", " ")}
                    {g.required_access !== "public" && <AccessBadge access={g.required_access} />}
                    {g.owner_id !== "shared" && <span>owner {g.owner_id} (asha)</span>}
                  </span>
                </span>
              </button>
            ))}
            {!shown.length && <div className="p-4 text-center text-xs text-stone-500">No match</div>}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
