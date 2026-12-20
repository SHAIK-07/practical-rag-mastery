import { useState } from "react";
import { api } from "../../api";
import type { CacheEntry, GoldenRow } from "../../types";
import { AccessBadge } from "../ui";
import { Hash, KV, Loading, Panel, SearchBox, Stat, ago, fmtBytes, fmtN, useData, useDebounced, type Nav } from "./common";

// ------------------------------------------------------------------ embeddings
/** 384 numbers as a 32 × 12 grid: blue below zero, red above, brighter = larger. */
function Heatmap({ vector, max, label }: { vector: number[]; max: number; label: string }) {
  const [hover, setHover] = useState<number | null>(null);
  return (
    <div>
      <div className="mb-1 flex justify-between text-2xs text-stone-500">
        <span>{label}</span>
        <span className="font-mono">{hover === null ? "hover a cell" : `dim ${hover}: ${vector[hover].toFixed(4)}`}</span>
      </div>
      <div className="grid gap-[2px]" style={{ gridTemplateColumns: "repeat(32, minmax(0, 1fr))" }} onMouseLeave={() => setHover(null)}>
        {vector.map((v, i) => {
          const a = Math.min(1, Math.abs(v) / max);
          return (
            <span key={i} onMouseEnter={() => setHover(i)}
              className={`aspect-square rounded-[3px] ${hover === i ? "ring-2 ring-stone-900" : ""}`}
              style={{
                background: v >= 0 ? `rgb(239 68 68 / ${0.08 + a * 0.92})` : `rgb(10 132 255 / ${0.08 + a * 0.92})`,
                animation: `fade-in 0.35s ease ${Math.floor(i / 32) * 40 + (i % 32) * 6}ms both`
              }} />
          );
        })}
      </div>
    </div>
  );
}

export function EmbeddingsView({ id, onPick, nav }: { id: string | null; onPick: (id: string) => void; nav: Nav }) {
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const dq = useDebounced(q);
  const search = useData(() => (dq ? api.data.chunks(dq, "", 0, 8) : Promise.resolve(null)), dq);
  const fallback = useData(() => (id ? Promise.resolve(null) : api.data.chunks("standard deduction", "", 0, 1)), id ?? "none");
  const current = id ?? fallback.data?.rows[0]?.id ?? null;
  const emb = useData(() => (current ? api.data.embedding(current, query) : Promise.resolve(null)), `${current}|${query}`);
  const e = emb.data;
  const max = e ? Math.max(...e.vector.map(Math.abs), ...(e.query?.vector.map(Math.abs) ?? [])) : 1;
  return (
    <div className="space-y-3">
      <div>
        <div className="text-[18px] font-semibold tracking-tight text-stone-900">Embeddings: what a chunk looks like to the vector search</div>
        <div className="text-small text-stone-500">Each chunk becomes 384 numbers (bge-small). Similar meaning → similar numbers → high cosine. The same vector is stored in up to three places.</div>
      </div>
      <div className="relative">
        <SearchBox value={q} onChange={setQ} placeholder="Find a chunk to inspect (e.g. 44ADA, Form 72)…" />
        {dq && search.data && (
          <div className="absolute inset-x-0 top-full z-20 mt-1 space-y-0.5 rounded-2xl bg-white p-1.5 shadow-xl ring-1 ring-black/10">
            {search.data.rows.map((c) => (
              <button key={c.id} type="button" onClick={() => { onPick(c.id); setQ(""); }} className="block w-full rounded-xl px-2 py-1 text-left text-xs hover:bg-stone-50">
                <span className="font-medium text-stone-800">{c.title || c.file}</span> <span className="text-stone-500">{c.snippet.slice(0, 80)}</span>
              </button>
            ))}
            {!search.data.rows.length && <div className="px-2 py-1 text-xs text-stone-500">no match</div>}
          </div>
        )}
      </div>
      <Loading error={emb.error} loading={emb.loading && !e} />
      {e && (
        <div className="grid gap-3 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
          <div className="space-y-3">
            <Panel title={<span className="font-mono text-xs">{e.id}</span>} sub={`${e.model} · ${e.dims} dimensions`}
              right={<button type="button" onClick={() => nav.chunk(e.id)} className="rounded-md btn-secondary px-2.5 py-0.5 text-2xs ring-1 ring-stone-300 hover:bg-white">Chunk text</button>}>
              <Heatmap vector={e.vector} max={max} label="the stored passage vector" />
              <div className="mt-3 grid grid-cols-4 gap-2">
                <Stat label="length (norm)" value={e.stats.norm} sub="1.0: normalised, so cosine = dot product" />
                <Stat label="min" value={e.stats.min} />
                <Stat label="max" value={e.stats.max} />
                <Stat label="mean" value={e.stats.mean} />
              </div>
            </Panel>
            <Panel title="Compare with a question" sub="the question is embedded as a query (bge adds a query instruction), then compared by cosine">
              <form onSubmit={(ev) => { ev.preventDefault(); setQuery((ev.currentTarget.elements.namedItem("q") as HTMLInputElement).value); }} className="mb-3 flex gap-2">
                <input name="q" defaultValue={query} placeholder="e.g. What is the standard deduction for salaried employees?"
                  className="min-w-0 flex-1 rounded-full bg-white px-3 py-1.5 text-sm ring-1 ring-black/10 outline-none focus:ring-2 focus:ring-accent/40" />
                <button className="btn-primary rounded-md px-4 py-1.5 text-xs font-semibold">Embed</button>
              </form>
              {e.query && (
                <div className="space-y-2 animate-fade-up">
                  <Heatmap vector={e.query.vector} max={max} label={`query: “${e.query.text}”`} />
                  <div className="flex items-center gap-3 rounded-2xl bg-sky-50/80 px-3 py-2 text-small ring-1 ring-sky-200">
                    <span>cosine <b className="font-mono">{e.query.cosine.toFixed(4)}</b></span>
                    <span className="h-2 flex-1 overflow-hidden rounded-full bg-white"><span className="block h-2 rounded-full bg-accent transition-all duration-700" style={{ width: `${Math.max(0, e.query.cosine) * 100}%` }} /></span>
                    <span>this chunk would rank <b>#{fmtN(e.query.rank)}</b> of {fmtN(4912)} for it</span>
                  </div>
                </div>
              )}
            </Panel>
          </div>
          <div className="space-y-3">
            <Panel title="Where this vector is stored">
              <div className="space-y-2">
                {e.storage.map((s) => (
                  <div key={s.where} className="rounded-2xl card p-2.5 ring-1 ring-stone-200">
                    <div className="text-xs font-semibold text-stone-800">{s.where}</div>
                    <div className="font-mono text-2xs break-all text-stone-500">key {s.key}</div>
                    <div className="text-2xs text-stone-500">{s.format}</div>
                  </div>
                ))}
              </div>
            </Panel>
            <Panel title="Nearest neighbours" sub="the chunks whose vectors point the most the same way">
              <ol className="space-y-1">
                {e.neighbours.map((n, i) => (
                  <li key={n.id}>
                    <button type="button" onClick={() => onPick(n.id)} className="block w-full rounded-xl px-2 py-1 text-left hover:bg-white">
                      <div className="flex items-center gap-2 text-xs">
                        <span className="w-12 font-mono text-stone-600">{n.cosine.toFixed(3)}</span>
                        <span className="h-1.5 w-16 overflow-hidden rounded-full bg-black/5"><span className="block h-1.5 rounded-full bg-violet-400" style={{ width: `${n.cosine * 100}%`, animation: `fade-in 0.4s ease ${i * 60}ms both` }} /></span>
                        <span className="min-w-0 flex-1 truncate text-stone-700">{n.title || n.file}{n.section ? ` · S${n.section}` : ""}</span>
                        <AccessBadge access={n.access} />
                      </div>
                    </button>
                  </li>
                ))}
              </ol>
            </Panel>
          </div>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ hashes
const STATUS_STYLE: Record<string, string> = {
  unchanged: "bg-emerald-50 text-emerald-700 ring-emerald-200", changed: "bg-amber-50 text-amber-800 ring-amber-200",
  new: "bg-sky-50 text-sky-700 ring-sky-200", deleted: "bg-rose-50 text-rose-700 ring-rose-200",
};

export function HashesView({ nav }: { nav: Nav }) {
  const h = useData(() => api.data.hashes(), "hashes");
  const [q, setQ] = useState("");
  if (!h.data) return <Loading error={h.error} loading={h.loading} />;
  const d = h.data;
  const files = d.files.filter((f) => !q || f.path.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="space-y-3">
      <div className="flex items-start gap-3">
        <div className="flex-1">
          <div className="text-[18px] font-semibold tracking-tight text-stone-900">Hashes: what changed, what is duplicated</div>
          <div className="text-small text-stone-500">sha256 of every source file, compared with the manifest saved by notebook 10 / reindex.py. One changed byte gives a completely different hash.</div>
        </div>
        <button type="button" onClick={h.reload} className="rounded-full bg-white px-3 py-1 text-xs ring-1 ring-black/10 hover:bg-stone-50">↻ Hash again</button>
      </div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {(["unchanged", "changed", "new", "deleted"] as const).map((k) => (
          <div key={k} className={`rounded-2xl p-3 ring-1 ${STATUS_STYLE[k]}`}>
            <div className="text-2xs font-semibold uppercase">{k}</div>
            <div className="text-2xl font-semibold">{fmtN(d.diff[k] ?? 0)}</div>
            <div className="text-2xs opacity-80">{k === "unchanged" ? "skip: nothing to redo" : k === "changed" ? "re-parse + re-chunk" : k === "new" ? "parse + chunk + embed" : "remove its chunks"}</div>
          </div>
        ))}
      </div>
      <div className="text-xs text-stone-500">{fmtN(d.files.length)} files hashed in {fmtN(d.hash_ms)} ms · manifest saved {d.manifest_saved ?? "never: run notebook 10"}</div>

      <div className="grid gap-3 xl:grid-cols-2">
        <Panel title="Index records (incremental sync)" sub="chunk id → text hash: what Chroma holds, compared with chunks.jsonl">
          {d.records.exists ? (
            <>
              <div className="mb-2 flex flex-wrap gap-1.5">
                {Object.entries(d.records.plan ?? {}).map(([k, v]) => (
                  <span key={k} className="rounded-full bg-white px-2.5 py-0.5 text-xs ring-1 ring-black/10"><b>{fmtN(v)}</b> {k}</span>
                ))}
              </div>
              <div className="space-y-0.5">
                {d.records.sample.map((r) => (
                  <div key={r.id} className="flex items-center gap-2 text-2xs">
                    <button type="button" onClick={() => nav.chunk(r.id)} className="min-w-0 flex-1 truncate text-left font-mono text-stone-600 hover:text-accent">{r.id}</button>
                    <Hash value={r.text_sha256} />
                  </div>
                ))}
              </div>
            </>
          ) : <div className="text-sm text-stone-500">No records yet: run notebook 10 or <code>scripts/reindex.py</code>.</div>}
        </Panel>
        <Panel title="Fingerprints" sub="hashes of whole sets, so one comparison says whether anything changed">
          <KV rows={[
            ["index version", <span><Hash value={d.index_version} n={16} /> <span className="text-stone-500">all chunk ids + text hashes</span></span>],
            ["golden labels", <span><Hash value={d.labels.labels_version ?? ""} n={16} /> {d.labels.fresh ? <span className="text-emerald-600">matches: labels are fresh</span> : <span className="text-amber-700">differs: labels computed live</span>}</span>],
          ]} />
        </Panel>
      </div>

      <div className="grid gap-3 xl:grid-cols-2">
        <Panel title={`Identical chunks · ${d.chunk_duplicates.length} groups`} sub="same text hash, different ids: they would take two slots in the top-k">
          <div className="max-h-60 space-y-1.5 overflow-y-auto">
            {d.chunk_duplicates.map((g) => (
              <div key={g.join()} className="rounded-xl card p-1.5 ring-1 ring-stone-200">
                {g.map((id) => <button key={id} type="button" onClick={() => nav.chunk(id)} className="block truncate font-mono text-2xs text-stone-600 hover:text-accent">{id}</button>)}
              </div>
            ))}
          </div>
        </Panel>
        <Panel title={`Identical files · ${d.file_duplicates.length} groups`} sub="same bytes under two names would be parsed and embedded twice">
          {d.file_duplicates.length ? d.file_duplicates.map((g) => <div key={g.join()} className="font-mono text-2xs">{g.join(" = ")}</div>)
            : <div className="text-sm text-stone-500">None: every source file is unique.</div>}
          {Object.entries(d.changes).some(([, v]) => v.length) && (
            <div className="mt-3 space-y-0.5">
              {Object.entries(d.changes).flatMap(([k, v]) => v.map((p) => (
                <div key={k + p} className="flex items-center gap-2 text-2xs"><span className={`rounded-full px-1.5 ring-1 ${STATUS_STYLE[k]}`}>{k}</span><span className="font-mono">{p}</span></div>
              )))}
            </div>
          )}
        </Panel>
      </div>

      <Panel title="Every source file" right={<div className="w-64"><SearchBox value={q} onChange={setQ} placeholder="filter…" /></div>}>
        <div className="max-h-[50vh] overflow-y-auto">
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-white text-stone-500"><tr><th className="py-1 text-left">path</th><th className="text-left">sha256</th><th className="text-right">size</th><th className="text-right">status</th></tr></thead>
            <tbody>
              {files.slice(0, 400).map((f) => (
                <tr key={f.path} className="border-t border-stone-200">
                  <td className="py-0.5"><button type="button" onClick={() => nav.file(f.path)} className="font-mono text-stone-700 hover:text-accent">{f.path}</button></td>
                  <td><Hash value={f.sha256} /></td>
                  <td className="text-right text-stone-500">{fmtBytes(f.bytes)}</td>
                  <td className="text-right"><span className={`rounded-full px-1.5 py-px text-2xs ring-1 ${STATUS_STYLE[f.status] ?? ""}`}>{f.status}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}

// ------------------------------------------------------------------ caches
const CACHE_HOW: Record<string, string> = {
  retrieval: "key = queries + retrieval settings + index version + access scope → fused candidate ids",
  llm: "key = model + kind of call + full prompt → the reply",
  semantic: "question vector + scope → answer; reused when cosine ≥ threshold and codes/years/old-new match",
};

function Entries({ entries }: { entries: CacheEntry[] }) {
  if (!entries.length) return <div className="text-xs text-stone-500">empty</div>;
  return (
    <div className="max-h-64 space-y-1 overflow-y-auto">
      {entries.map((e) => (
        <div key={e.full_key} className="rounded-xl card px-2 py-1 ring-1 ring-stone-200">
          <div className="flex items-center gap-2 text-2xs">
            <Hash value={e.full_key} n={10} />
            <span className="min-w-0 flex-1 truncate text-stone-700" title={e.label}>{e.label || "—"}</span>
            <span className={`rounded-full px-1.5 font-semibold ${e.hits ? "bg-lime-100 text-lime-800" : "bg-stone-100 text-stone-500"}`}>{e.hits} hit{e.hits === 1 ? "" : "s"}</span>
          </div>
          <div className="flex gap-2 text-2xs text-stone-500">
            <span>stored {ago(e.created)}</span><span>last hit {ago(e.last_hit)}</span><span>{fmtBytes(e.bytes)}</span>
            {Object.entries(e.detail).slice(0, 3).map(([k, v]) => <span key={k} className="truncate">{k}: {typeof v === "object" ? JSON.stringify(v) : String(v)}</span>)}
          </div>
        </div>
      ))}
    </div>
  );
}

export function CacheView({ onChange }: { onChange: () => void }) {
  const c = useData(() => api.data.cache(), "cache");
  const clear = async (ns: string) => { await api.data.clearCache(ns); c.reload(); onChange(); };
  if (!c.data) return <Loading error={c.error} loading={c.loading} />;
  const d = c.data;
  return (
    <div className="space-y-3">
      <div className="flex items-start gap-3">
        <div className="flex-1">
          <div className="text-[18px] font-semibold tracking-tight text-stone-900">Caches: work the system will not redo</div>
          <div className="text-small text-stone-500">Turn the cache blocks on in Experiments (preset <b>Cached (NB10)</b>) or in a chat's pipeline, ask a question twice, then refresh. Every key holds the index version <Hash value={d.index_version} n={10} />, so a re-index retires old entries.</div>
        </div>
        <button type="button" onClick={c.reload} className="rounded-full bg-white px-3 py-1 text-xs ring-1 ring-black/10 hover:bg-stone-50">↻ Refresh</button>
      </div>
      <div className="grid gap-2 md:grid-cols-2">
        <Stat label="Corpus vectors (embedding cache)" value={fmtN(d.corpus_vectors.entries)} sub={<span>{d.corpus_vectors.file} · key {d.corpus_vectors.key}</span>} />
        <div className="relative">
          <Stat label="Query vectors" value={fmtN(d.query_vectors.entries)} sub={<span>app cache · key {d.query_vectors.key}</span>} />
          <button type="button" onClick={() => clear("query_vectors")} className="absolute top-2 right-2 rounded-full bg-white px-2 py-0.5 text-2xs text-stone-500 ring-1 ring-black/10 hover:text-red-600">clear</button>
        </div>
      </div>
      <div className="grid gap-3 xl:grid-cols-3">
        {d.namespaces.map((ns, i) => (
          <Panel key={ns.ns} title={ns.label} sub={CACHE_HOW[ns.ns]} className="" right={
            <button type="button" onClick={() => clear(ns.ns)} disabled={!ns.entries} className="rounded-full bg-white px-2 py-0.5 text-2xs text-stone-500 ring-1 ring-black/10 hover:text-red-600 disabled:opacity-30">clear</button>}>
            <div className="mb-2 flex gap-3 text-xs" style={{ animation: `fade-in 0.4s ease ${i * 80}ms both` }}>
              <span><b className="text-lg">{fmtN(ns.entries)}</b> entries</span>
              <span><b className="text-lg text-lime-700">{fmtN(ns.hits)}</b> hits</span>
              <span className="text-stone-500">{fmtBytes(ns.bytes)}</span>
            </div>
            <Entries entries={ns.entries_list} />
          </Panel>
        ))}
      </div>
      <div className="text-2xs text-stone-500">App caches live in {d.file}.</div>
    </div>
  );
}

// ------------------------------------------------------------------ golden set
function GoldenCard({ q, nav }: { q: GoldenRow; nav: Nav }) {
  const [open, setOpen] = useState(false);
  const [raw, setRaw] = useState(false);
  const { relevant, label_note, ...stored } = q;
  return (
    <div className={`rounded-2xl ring-1 transition-all duration-300 ${open ? "card ring-black/10" : "bg-white ring-stone-200 hover:bg-white"}`}>
      <button type="button" onClick={() => setOpen(!open)} className="flex w-full items-center gap-2.5 px-3 py-2 text-left">
        <span className="font-mono text-xs font-semibold text-stone-500">{q.id}</span>
        <span className="min-w-0 flex-1 truncate text-small text-stone-800">{q.question}</span>
        <span className="shrink-0 rounded-full bg-stone-100 px-2 py-px text-2xs text-stone-600">{q.eval_type}</span>
        <AccessBadge access={q.required_access} />
        <span className={`shrink-0 rounded-full px-2 py-px text-2xs font-semibold ${relevant.length ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200" : "bg-stone-100 text-stone-500"}`}>
          {relevant.length} relevant
        </span>
      </button>
      {open && (
        <div className="space-y-2.5 border-t border-stone-200 px-3 py-3 animate-fade-in">
          <KV rows={[
            ["reference answer", q.answer],
            ["evidence quote", q.evidence ? <span className="rounded bg-amber-50 px-1 text-amber-900">“{q.evidence}”</span> : "none: the right answer is a refusal"],
            ["evidence file", q.evidence_path ? <button type="button" onClick={() => nav.file(q.evidence_path)} className="font-mono text-accent hover:underline">{q.evidence_path}</button> : ""],
            ["owner", q.owner_id],
          ]} />
          <div>
            <div className="mb-1 text-2xs font-semibold text-stone-500">Relevant chunk ids (golden_labels.json) · used for precision@k, recall@k, MRR, NDCG</div>
            <div className="space-y-1">
              {relevant.map((c) => (
                <button key={c.id} type="button" onClick={() => nav.chunk(c.id)}
                  className="flex w-full items-center gap-2 rounded-xl bg-emerald-50/60 px-2 py-1 text-left text-xs ring-1 ring-emerald-200 hover:bg-emerald-50">
                  <span className="font-mono text-emerald-800">{c.id}</span>
                  <span className="min-w-0 flex-1 truncate text-stone-600">{c.snippet}</span>
                </button>
              ))}
              {!relevant.length && <div className="text-xs text-stone-500">{label_note || "no relevant chunks"}</div>}
            </div>
          </div>
          <button type="button" onClick={() => setRaw(!raw)} className="text-2xs font-medium text-accent hover:underline">{raw ? "hide" : "show"} how it looks on disk</button>
          {raw && (
            <div className="grid gap-2 lg:grid-cols-2">
              <div><div className="mb-0.5 text-2xs text-stone-500">data/eval/golden_qa.json (notebook 00)</div>
                <pre className="max-h-64 overflow-auto rounded-xl bg-[#152238] p-2.5 text-2xs text-[#e6edf8]">{JSON.stringify(stored, null, 2)}</pre></div>
              <div><div className="mb-0.5 text-2xs text-stone-500">data/eval/golden_labels.json (notebook 10)</div>
                <pre className="max-h-64 overflow-auto rounded-xl bg-[#152238] p-2.5 text-2xs text-[#e6edf8]">{JSON.stringify({ [q.id]: { relevant_chunk_ids: relevant.map((r) => r.id), evidence_path: q.evidence_path || null, note: label_note } }, null, 2)}</pre></div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function GoldenView({ nav }: { nav: Nav }) {
  const g = useData(() => api.data.golden(), "golden");
  if (!g.data) return <Loading error={g.error} loading={g.loading} />;
  const s = g.data.status;
  const total = g.data.questions.reduce((n, q) => n + q.relevant.length, 0);
  return (
    <div className="space-y-3">
      <div>
        <div className="text-[18px] font-semibold tracking-tight text-stone-900">Golden set: the answer key</div>
        <div className="text-small text-stone-500">13 real questions. Each has a reference answer, an evidence quote copied from a downloaded document, and the ids of every chunk that contains that quote: that list is what precision@k and recall@k are counted against.</div>
      </div>
      <div className="grid gap-2 md:grid-cols-3">
        <Stat label="questions" value={g.data.questions.length} sub="12 answerable + 1 that must be refused" />
        <Stat label="labelled relevant chunks" value={total} sub={s.rule ?? "evidence quote inside the chunk"} />
        <Stat label="labels" value={s.fresh ? "fresh" : "stale"} sub={`${s.file} · index ${s.labels_version ?? "—"} vs ${s.index_version}`}
          />
      </div>
      <div className="space-y-1.5">{g.data.questions.map((q) => <GoldenCard key={q.id} q={q} nav={nav} />)}</div>
    </div>
  );
}
