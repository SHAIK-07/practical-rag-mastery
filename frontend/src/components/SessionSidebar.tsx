import { useState } from "react";
import type { Persona, Preset, Session } from "../types";
import { Icon } from "./Icon";
import { Select } from "./Select";

const AVATAR: Record<string, string> = {
  asha: "bg-rose-100 text-rose-700",
  ravi: "bg-amber-100 text-amber-800",
  meera: "bg-emerald-100 text-emerald-700",
  root: "bg-stone-800 text-white",
};

export function Avatar({ persona, size = "size-6" }: { persona: string; size?: string }) {
  return (
    <span className={`inline-flex ${size} shrink-0 items-center justify-center rounded-full text-2xs font-semibold uppercase ${AVATAR[persona] ?? "bg-sky-100 text-sky-700"}`}>
      {persona.slice(0, 1)}
    </span>
  );
}

export const personaOptions = (personas: Persona[]) =>
  personas.map((p) => ({ value: p.id, label: p.label, description: p.about, icon: <Avatar persona={p.id} size="size-5" /> }));
export const presetOptions = (presets: Preset[]) => presets.map((p) => ({ value: p.id, label: p.label, description: p.about }));

export function SessionSidebar({ sessions, activeId, personas, presets, streaming, onSelect, onCreate, onRename, onDelete }: {
  sessions: Session[];
  activeId: string | null;
  personas: Persona[];
  presets: Preset[];
  streaming: Set<string>;
  onSelect: (id: string) => void;
  onCreate: (persona: string, preset: string) => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
}) {
  const [persona, setPersona] = useState("asha");
  const [preset, setPreset] = useState("hybrid");
  const [editing, setEditing] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const presetLabel = (id: string) => presets.find((p) => p.id === id)?.label ?? "Custom";

  return (
    <aside className="glass flex h-full w-60 shrink-0 flex-col overflow-hidden rounded-2xl">
      <div className="space-y-2 border-b border-stone-200 p-3">
        <div className="px-1 text-2xs font-semibold tracking-wide text-stone-500">New session</div>
        <Select size="sm" value={persona} onChange={setPersona} menuWidth={260} options={personaOptions(personas)} />
        <Select size="sm" value={preset} onChange={setPreset} menuWidth={300} options={presetOptions(presets)} />
        <button type="button" onClick={() => onCreate(persona, preset)} className="btn-primary flex w-full items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold">
          <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" aria-hidden><path d="M12 5v14M5 12h14" /></svg>New session
        </button>
      </div>

      <nav className="flex-1 space-y-0.5 overflow-y-auto p-2">
        {sessions.length === 0 && <div className="p-3 text-xs text-stone-500">No sessions yet.</div>}
        {sessions.map((s) => {
          const activeRow = s.id === activeId;
          return (
            <div key={s.id} onClick={() => onSelect(s.id)}
              className={`group relative cursor-pointer rounded-lg px-2.5 py-2 transition-colors ${activeRow ? "bg-white/85 shadow-[inset_0_1px_0_white,0_1px_3px_rgb(15_23_42/0.08)] ring-1 ring-stone-900/[0.06]" : "hover:bg-white/50"}`}>
              {editing === s.id ? (
                <form onSubmit={(e) => { e.preventDefault(); onRename(s.id, title.trim() || s.title); setEditing(null); }}>
                  <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} onBlur={() => setEditing(null)}
                    className="w-full rounded-lg bg-white px-2 py-0.5 text-xs ring-2 ring-accent/40 outline-none" />
                </form>
              ) : (
                <div className="flex items-center gap-2">
                  <Avatar persona={s.persona} />
                  <span className="min-w-0 flex-1 truncate text-xs font-medium text-stone-800" onDoubleClick={() => { setEditing(s.id); setTitle(s.title); }}>{s.title}</span>
                  {streaming.has(s.id) && (
                    <span className="relative flex size-2" title="answering">
                      <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-500 opacity-60" />
                      <span className="relative inline-flex size-2 rounded-full bg-emerald-500" />
                    </span>
                  )}
                  <span className="flex gap-0.5 opacity-0 transition group-focus-within:opacity-100 group-hover:opacity-100">
                    <button type="button" title="rename" aria-label="Rename session" className="rounded-md p-1 text-2xs text-stone-500 hover:bg-black/5 hover:text-stone-700"
                      onClick={(e) => { e.stopPropagation(); setEditing(s.id); setTitle(s.title); }}><Icon name="pencil" className="size-3.5" /></button>
                    <button type="button" title="delete" aria-label="Delete session" className="rounded-md p-1 text-2xs text-stone-500 hover:bg-red-50 hover:text-red-600"
                      onClick={(e) => { e.stopPropagation(); if (confirm(`Delete "${s.title}" and its saved state?`)) onDelete(s.id); }}><Icon name="x" className="size-3.5" /></button>
                  </span>
                </div>
              )}
              <div className="mt-1 ml-8 truncate text-2xs text-stone-500">{presetLabel(s.preset)}</div>
            </div>
          );
        })}
      </nav>
      <div className="border-t border-stone-200 px-3 py-2.5 text-2xs leading-snug text-stone-500">
        Each session is a LangGraph thread saved in <span className="font-mono">checkpoints.sqlite</span>, so it survives a reload.
      </div>
    </aside>
  );
}
