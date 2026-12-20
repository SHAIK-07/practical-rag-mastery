// Pieces of the Data tab's step-by-step journey: the step intro (what happens, how it's stored, how it's saved,
// how it's read back) with real examples, plus the hashing and cache-key examples.
import { useEffect, useState, type ReactNode } from "react";
import { api } from "../../api";
import { useSha } from "../guide/labs/CacheLabs";
import { Segmented } from "../guide/common";
import { Hash, Loading, useData } from "./common";
import { CardIcon } from "./icons";
import type { CacheLayer } from "./indexTypes";

export function StepIntro({ n, title, what, io, stored, save, read }: {
  n: number; title: string; what: ReactNode; io: [string, string]; stored: ReactNode; save: ReactNode; read: ReactNode;
}) {
  return (
    <div className="space-y-3">
      <div className="flex items-start gap-3">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-stone-900 font-mono text-sm font-semibold text-white">{n}</span>
        <div className="min-w-0 flex-1">
          <div className="text-lg font-semibold tracking-tight text-stone-900">{title}</div>
          <div className="max-w-4xl text-small leading-relaxed text-stone-600">{what}</div>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs">
            <span className="rounded-md bg-stone-100 px-2 py-0.5 font-mono text-2xs text-stone-600">in: {io[0]}</span>
            <span className="text-stone-300">→</span>
            <span className="rounded-md bg-stone-900 px-2 py-0.5 font-mono text-2xs text-white">out: {io[1]}</span>
          </div>
        </div>
      </div>
      <div className="grid gap-2.5 lg:grid-cols-2">
        {([["stored", "How it's stored", stored], ["save", "Save (write path)", save], ["read", "Retrieve (read path)", read]] as const).map(([icon, label, body], i) => (
          <div key={label} className={`min-w-0 rounded-lg card p-3 ring-1 ring-stone-200 ${i === 0 ? "lg:row-span-2" : ""}`}>
            <div className="mb-1.5 flex items-center gap-2 text-xs font-semibold text-stone-700"><CardIcon kind={icon} />{label}</div>
            <div className="min-w-0 text-xs text-stone-600">{body}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function Code({ children }: { children: string }) {
  return <pre className="mt-1 overflow-x-auto whitespace-pre-wrap break-words rounded-xl bg-slate-900 px-2.5 py-2 text-2xs leading-relaxed text-slate-100">{children}</pre>;
}

const cut = (v: unknown, n: number): unknown => {
  if (typeof v === "string") return v.length > n ? `${v.slice(0, n)}…` : v;
  if (Array.isArray(v)) return v.length > 8 ? [...v.slice(0, 8).map((x) => cut(x, n)), `… ${v.length - 8} more`] : v.map((x) => cut(x, n));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cut(x, n)]));
  return v;
};

/** A real record, pretty-printed and shortened. */
export function JsonBox({ value, max = 90, label }: { value: unknown; max?: number; label?: string }) {
  return (
    <div className="mt-1">
      {label && <div className="mb-0.5 font-mono text-2xs text-stone-500">{label}</div>}
      <pre className="max-h-56 overflow-auto rounded-xl bg-stone-50 px-2.5 py-2 text-2xs leading-relaxed text-stone-700 ring-1 ring-stone-200">{JSON.stringify(cut(value, max), null, 1)}</pre>
    </div>
  );
}

/** A chunk that answers G05 (verify within 30 days): the running example for chunks, embeddings and hashes. */
export function useExampleChunk() {
  const found = useData(() => api.data.chunks("verify your return within 30 days", "", 0, 1), "example-chunk");
  return found.data?.rows[0]?.id ?? null;
}

// ------------------------------------------------------------------ hashing example
export function HashExample({ chunkId }: { chunkId: string | null }) {
  const chunk = useData(() => (chunkId ? api.data.chunk(chunkId) : Promise.resolve(null)), chunkId ?? "none");
  const [text, setText] = useState("");
  useEffect(() => { if (chunk.data) setText(chunk.data.text); }, [chunk.data]);
  const live = useSha(text);
  if (!chunk.data) return <Loading error={chunk.error} loading={chunk.loading} />;
  const c = chunk.data;
  const same = live === c.text_sha256;
  return (
    <div className="grid gap-3 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
      <div className="rounded-2xl card p-3 ring-1 ring-stone-200">
        <div className="mb-1 flex items-center gap-2 text-xs font-semibold text-stone-700">Try it: edit this real chunk
          <button type="button" onClick={() => setText(c.text)} className="ml-auto rounded-full bg-stone-100 px-2 py-0.5 text-2xs font-medium text-stone-600 hover:bg-stone-200">reset</button>
        </div>
        <div className="mb-1 font-mono text-2xs text-stone-500">{c.id}</div>
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={7}
          className="w-full resize-y rounded-xl bg-white p-2 font-mono text-2xs leading-relaxed text-stone-700 ring-1 ring-black/10 focus:outline-none focus:ring-accent" />
      </div>
      <div className="space-y-2">
        <div className="rounded-2xl card p-3 text-xs ring-1 ring-stone-200">
          <div className="mb-1 text-stone-500">stored in <code>index_records.sqlite</code> (id → text hash)</div>
          <div className="break-all font-mono text-2xs text-stone-600">{c.text_sha256}</div>
          <div className="mb-1 mt-2 text-stone-500">sha256 of the text above, now (your browser)</div>
          <div className="break-all font-mono text-2xs">
            {[...live].map((ch, i) => <span key={i} className={ch === c.text_sha256[i] ? "text-stone-500" : "text-rose-600"}>{ch}</span>)}
          </div>
        </div>
        <div key={String(same)} className={`rounded-2xl p-3 text-xs ring-1 animate-fade-up ${same ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : "bg-amber-50 text-amber-900 ring-amber-200"}`}>
          {same
            ? <><b>unchanged</b> → the sync plan skips this chunk. 0 embeddings, 0 writes.</>
            : <><b>update</b> → same id, new hash. The sync re-embeds only this text (an embedding-cache miss), upserts it into Chroma and records the new hash. Every cache key that includes the index version changes too, so no cache serves the old text.</>}
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ cache keys example
const PERSONA_LABEL: Record<string, string> = { asha: "Asha · taxpayer", ravi: "Ravi · taxpayer", meera: "Meera · CA", root: "Admin" };

function Part({ k, v }: { k: string; v: unknown }) {
  const text = v === null ? "none" : typeof v === "string" ? v : JSON.stringify(v);
  const scope = k === "access scope";
  return (
    <div className="flex min-w-0 items-start gap-2 text-2xs">
      <span className={`shrink-0 rounded-md px-1.5 py-0.5 ${scope ? "bg-violet-100 font-semibold text-violet-700" : "bg-stone-100 text-stone-600"}`}>{k}</span>
      <span className="min-w-0 break-words font-mono text-2xs text-stone-600">{text.length > 160 ? `${text.slice(0, 160)}…` : text}</span>
    </div>
  );
}

function LayerCard({ l }: { l: CacheLayer }) {
  const state = l.present === null ? { t: "depends on retrieval", c: "bg-stone-100 text-stone-500" } : l.present ? { t: "stored: a hit", c: "bg-lime-100 text-lime-800 ring-1 ring-lime-300" } : { t: "not stored: a miss", c: "bg-stone-100 text-stone-600" };
  return (
    <div className="rounded-lg card p-3 ring-1 ring-stone-200">
      <div className="mb-1.5 flex flex-wrap items-center gap-2">
        <span className="text-small font-semibold text-stone-800">{l.title}</span>
        <span className="text-2xs text-stone-500">{l.when}</span>
        <span className={`ml-auto rounded-full px-2 py-0.5 text-2xs font-semibold ${state.c}`}>{state.t}{l.hits ? ` · ${l.hits} hits` : ""}</span>
      </div>
      <div className="space-y-1">{l.parts.map(([k, v]) => <Part key={k} k={k} v={v} />)}</div>
      {l.key && <div className="mt-1.5 flex items-center gap-1.5 text-2xs text-stone-500">key = sha256(parts) → <Hash value={l.key} n={20} /></div>}
      {l.layer === "semantic" && (
        <div className="mt-1.5 text-2xs text-stone-500">
          {l.entries_in_scope ? <>{l.entries_in_scope} stored answer(s) in this scope. Nearest: “{l.nearest?.question}” · cosine {l.nearest?.cosine.toFixed(3)}{l.nearest && !l.nearest.guard_ok ? ` · guard terms differ (${l.nearest.mismatch.join(" ≠ ")})` : ""}</> : "No stored answers in this scope yet."}
        </div>
      )}
      {l.per_persona && (
        <div className="mt-2 rounded-xl bg-violet-50/60 p-2 ring-1 ring-violet-100">
          <div className="mb-1 text-2xs font-semibold text-violet-800">Same question, other users → other keys (that is what stops one user's results reaching another)</div>
          <div className="grid gap-1 sm:grid-cols-2">
            {l.per_persona.map((p) => (
              <div key={p.persona} className="flex items-center gap-1.5 text-2xs">
                <span className="w-24 shrink-0 text-stone-600">{PERSONA_LABEL[p.persona] ?? p.persona}</span>
                <Hash value={p.key} n={12} />
                <span className={p.present ? "font-semibold text-lime-700" : "text-stone-500"}>{p.present ? `stored · ${p.hits} hits` : "—"}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function CacheExplainView() {
  const [input, setInput] = useState("What is the gross receipts limit for a professional to use presumptive taxation under section 44ADA?");
  const [q, setQ] = useState(input);
  const [persona, setPersona] = useState("asha");
  const ex = useData(() => api.data.cacheExplain(q, persona), `${q}|${persona}`);
  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <form className="flex min-w-[16rem] flex-1 items-center rounded-lg card pl-3 ring-1 ring-stone-200 focus-within:ring-2 focus-within:ring-accent/40" onSubmit={(e) => { e.preventDefault(); if (input.trim()) setQ(input.trim()); }}>
          <input value={input} onChange={(e) => setInput(e.target.value)} className="min-w-0 flex-1 bg-transparent py-1.5 text-small outline-none" />
          <button type="submit" className="btn-primary m-0.5 rounded-md px-3 py-1 text-xs">Explain keys</button>
        </form>
        <Segmented value={persona} onChange={setPersona} options={["asha", "ravi", "meera", "root"].map((p) => ({ value: p, label: p }))} />
      </div>
      <div className="text-2xs text-stone-500">For the board's <b>Cached (NB10)</b> preset: the four caches a question passes, in order. Run the question on the Experiments board (same persona) and come back: the layers turn ⚡. Read-only: looking here doesn't count as a hit.</div>
      <Loading error={ex.error} loading={ex.loading && !ex.data} />
      {ex.data && <div className="grid gap-2.5 xl:grid-cols-2">{ex.data.layers.map((l) => <LayerCard key={l.layer} l={l} />)}</div>}
      {ex.data && <div className="text-2xs text-stone-500">index version {ex.data.index_version} is part of every key: re-index one chunk and every old key stops matching.</div>}
    </div>
  );
}

