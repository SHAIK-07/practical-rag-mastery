import { useEffect, useRef, useState } from "react";
import type { Pipeline, Preset } from "../../types";
import { Icon } from "../Icon";
import { Select } from "../Select";

/** One tab per named pipeline. The active tab can be renamed (double-click or the pencil) and deleted. */
export function PipelineTabs({ pipelines, activeId, presets, onSelect, onRename, onDelete, onNew }: {
  pipelines: Pipeline[];
  activeId: string | null;
  presets: Preset[];
  onSelect: (id: string) => void;
  onRename: (id: string, name: string) => void;
  onDelete: (id: string) => void;
  /** "blank", "copy" (of the active pipeline) or a preset id */
  onNew: (source: string) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const startEdit = (p: Pipeline) => { setEditing(p.id); setDraft(p.name); };
  const commit = () => {
    if (editing && draft.trim()) onRename(editing, draft.trim());
    setEditing(null);
  };
  const active = pipelines.find((p) => p.id === activeId);

  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <div role="tablist" aria-label="Pipelines" className="flex min-w-0 items-center gap-1 overflow-x-auto">
        {pipelines.map((p) => {
          const on = p.id === activeId;
          return (
            <div key={p.id} role="tab" aria-selected={on}
              className={`group flex shrink-0 items-center gap-1 rounded-lg py-1 pr-1 pl-2.5 text-xs transition ${on ? "tile bg-white font-semibold text-stone-900 ring-1 ring-stone-200" : "text-stone-600 hover:bg-white/60"}`}>
              {editing === p.id ? (
                <input autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={commit} aria-label="pipeline name"
                  onKeyDown={(e) => { if (e.key === "Enter") commit(); if (e.key === "Escape") setEditing(null); }}
                  className="w-40 rounded bg-white px-1 py-px text-xs font-semibold outline-none ring-1 ring-accent/40" />
              ) : (
                <button type="button" onClick={() => onSelect(p.id)} onDoubleClick={() => startEdit(p)} title="double-click to rename"
                  className="max-w-48 truncate py-px">{p.name}</button>
              )}
              {on && editing !== p.id && (
                <>
                  <button type="button" aria-label={`rename ${p.name}`} title="rename" onClick={() => startEdit(p)}
                    className="rounded p-0.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700"><Icon name="pencil" className="size-3" /></button>
                  <button type="button" aria-label={`delete ${p.name}`} title={pipelines.length > 1 ? "delete pipeline (its runs stay in Results)" : "the last pipeline can't be deleted"}
                    disabled={pipelines.length < 2}
                    onClick={() => { if (window.confirm(`Delete the pipeline "${p.name}"? Its runs stay in Results.`)) onDelete(p.id); }}
                    className="rounded p-0.5 text-stone-400 hover:bg-red-50 hover:text-red-600 disabled:pointer-events-none disabled:opacity-30"><Icon name="x" className="size-3" /></button>
                </>
              )}
            </div>
          );
        })}
      </div>
      <div className="w-28 shrink-0">
        <Select size="sm" value="" placeholder="+ New" menuWidth={300} onChange={onNew} options={[
          { value: "blank", label: "Blank board", description: "Only Question and Answer: build it yourself" },
          ...(active ? [{ value: "copy", label: `Copy of ${active.name}`, description: "Same blocks and settings, a new name" }] : []),
          ...presets.map((p) => ({ value: p.id, label: p.label, description: p.about })),
        ]} />
      </div>
    </div>
  );
}

/** Which pipelines the Run and Golden set buttons run on. */
export function RunOnPicker({ pipelines, chosen, onChange, costOf }: {
  pipelines: Pipeline[];
  chosen: string[];
  onChange: (ids: string[]) => void;
  costOf: (p: Pipeline) => number;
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
  const names = pipelines.filter((p) => chosen.includes(p.id)).map((p) => p.name);
  const label = names.length === 0 ? "no pipeline" : names.length === 1 ? names[0] : `${names.length} pipelines`;
  return (
    <div ref={box} className="relative">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="listbox"
        className="btn-secondary flex max-w-56 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs text-stone-700 ring-1 ring-stone-300">
        <span className="text-stone-500">Run on</span><span className="truncate font-semibold">{label}</span>
        <Icon name="chevron" className={`size-3 shrink-0 text-stone-400 transition-transform ${open ? "-rotate-90" : "rotate-90"}`} />
      </button>
      {open && (
        <div role="listbox" aria-multiselectable className="glass-strong absolute top-full right-0 z-50 mt-1.5 w-72 rounded-xl bg-white/95! p-1.5 animate-fade-in">
          <div className="px-2 pt-1 pb-1.5 text-2xs text-stone-500">Tick several to run the same question on each and compare them.</div>
          {pipelines.map((p) => {
            const on = chosen.includes(p.id);
            return (
              <label key={p.id} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-xs hover:bg-stone-900/[0.04]">
                <input type="checkbox" className="accent-accent" checked={on}
                  onChange={() => onChange(on ? chosen.filter((x) => x !== p.id) : [...chosen, p.id])} />
                <span className="min-w-0 flex-1 truncate font-medium text-stone-800">{p.name}</span>
                <span className="text-2xs text-stone-500">{costOf(p) ? `${costOf(p)} LLM` : "free"}</span>
              </label>
            );
          })}
        </div>
      )}
    </div>
  );
}
