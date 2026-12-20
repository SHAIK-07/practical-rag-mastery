import { useEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "./Icon";
import { api } from "../api";
import type { Chunk } from "../types";
import { Markdown } from "./Markdown";
import { AccessBadge, Spinner, YearBadge, useApp } from "./ui";

export function Drawer({ title, onClose, children, wide, toolbar }: {
  title: ReactNode; onClose: () => void; children: ReactNode; wide?: boolean; toolbar?: ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[70] flex justify-end bg-stone-900/20 p-3 animate-fade-in" onClick={onClose}>
      <aside onClick={(e) => e.stopPropagation()}
        className={`glass-strong flex h-full w-full flex-col overflow-hidden rounded-2xl animate-slide-in ${wide ? "max-w-4xl" : "max-w-2xl"}`}>
        <header className="flex items-center gap-3 border-b border-stone-200 px-5 py-3.5">
          <div className="min-w-0 flex-1 truncate text-sm font-semibold text-stone-800">{title}</div>
          {toolbar}
          <button type="button" onClick={onClose} aria-label="Close"
            className="flex size-7 items-center justify-center rounded-md text-stone-500 transition hover:bg-stone-100 hover:text-stone-800"><Icon name="x" className="size-4" /></button>
        </header>
        <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
      </aside>
    </div>
  );
}

const META_ORDER = ["title", "path", "source_type", "act", "section", "heading", "page", "latest_ay", "assessment_years", "access_level", "owner_id", "parent_id", "source_url", "retrieved_on"];

export function ChunkDrawer({ id, persona, onClose }: { id: string; persona: string; onClose: () => void }) {
  const [chunk, setChunk] = useState<Chunk | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    setChunk(null); setError("");
    api.chunk(id, persona).then(setChunk).catch((e) => setError(String(e.message ?? e)));
  }, [id, persona]);
  const meta = chunk?.metadata ?? {};
  const keys = [...META_ORDER.filter((k) => k in meta), ...Object.keys(meta).filter((k) => !META_ORDER.includes(k))];
  return (
    <Drawer onClose={onClose} title={<span className="font-mono text-xs text-stone-600">{id}</span>}>
      {error && (
        <div className="flex gap-3 rounded-lg bg-red-50 p-4 text-sm text-red-700 ring-1 ring-red-200">
          <Icon name="lock" className="mt-0.5 size-4" /><div>{error}</div>
        </div>
      )}
      {!chunk && !error && <div className="flex justify-center p-8"><Spinner /></div>}
      {chunk && (
        <div className="space-y-4 animate-fade-up">
          {typeof meta.title === "string" && <h2 className="text-lg font-semibold tracking-tight text-stone-900">{meta.title}</h2>}
          <div className="flex flex-wrap items-center gap-2 text-xs text-stone-500">
            <AccessBadge access={meta.access_level as string} />
            <YearBadge year={meta.latest_ay as string} />
            <span className="rounded-full bg-black/5 px-2 py-0.5">{chunk.tokens} tokens</span>
            {chunk.siblings > 1 && <span className="rounded-full bg-black/5 px-2 py-0.5">1 of {chunk.siblings} chunks in its section</span>}
            {chunk.cites_sections.length > 0 && (
              <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-indigo-700">cites S{chunk.cites_sections.join(", S")} · Graph RAG edges</span>
            )}
          </div>
          <pre className="rounded-2xl card p-4 font-sans text-small leading-relaxed whitespace-pre-wrap text-stone-800 ring-1 ring-stone-200">{chunk.text}</pre>
          <div className="overflow-hidden rounded-2xl card ring-1 ring-stone-200">
            <table className="w-full text-xs">
              <tbody>
                {keys.map((k) => (
                  <tr key={k} className="border-b border-stone-200 align-top last:border-0">
                    <td className="w-36 px-3 py-1.5 text-stone-500">{k}</td>
                    <td className="px-3 py-1.5 break-all text-stone-800">
                      {k === "source_url" && meta[k]
                        ? <a href={String(meta[k])} target="_blank" rel="noreferrer" className="text-accent hover:underline">{String(meta[k])}</a>
                        : String(meta[k] ?? "")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Drawer>
  );
}

export function GuideDrawer({ name: first, onClose }: { name: string; onClose: () => void }) {
  const [history, setHistory] = useState([first]);
  const [md, setMd] = useState("");
  const [error, setError] = useState("");
  const body = useRef<HTMLDivElement>(null);
  const { openGuidePage } = useApp();
  const name = history[history.length - 1];
  useEffect(() => { setHistory([first]); }, [first]);
  useEffect(() => {
    setMd(""); setError("");
    api.guide(name).then((g) => setMd(g.markdown)).catch((e) => setError(String(e.message ?? e)));
    body.current?.scrollIntoView({ block: "start" });
  }, [name]);
  const toolbar = (
    <div className="flex items-center gap-1">
      {history.length > 1 && (
        <button type="button" onClick={() => setHistory((h) => h.slice(0, -1))}
          className="rounded-full bg-black/5 px-2.5 py-1 text-xs text-stone-600 transition hover:bg-black/10">‹ Back</button>
      )}
      {name !== "README" && (
        <button type="button" onClick={() => setHistory((h) => [...h, "README"])}
          className="rounded-md px-2.5 py-1 text-xs text-stone-600 ring-1 ring-stone-300 transition hover:bg-stone-50">All guides</button>
      )}
      <button type="button" onClick={() => { openGuidePage(name); onClose(); }} title="the full lesson with animated labs"
        className="rounded-md bg-accent/10 px-2.5 py-1 text-xs font-medium text-accent transition hover:bg-accent/15">Open lesson + labs</button>
    </div>
  );
  return (
    <Drawer wide onClose={onClose} toolbar={toolbar} title={<span className="flex items-center gap-2"><Icon name="book" className="size-4 text-stone-500" /><span><span className="font-normal text-stone-500">docs/concepts/</span>{name}.md</span></span>}>
      <div ref={body} />
      {error && <div className="text-sm text-red-700">{error}</div>}
      {!md && !error && <div className="flex justify-center p-8"><Spinner /></div>}
      {md && (
        <div key={name} className="prose-answer text-sm animate-fade-up">
          <Markdown text={md} onGuide={(g) => setHistory((h) => [...h, g])} />
        </div>
      )}
    </Drawer>
  );
}
