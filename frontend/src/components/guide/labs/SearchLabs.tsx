import { Icon } from "../../Icon";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { AccessBadge, ChunkLink } from "../../ui";
import { GrowBar, LabCard, LabState, PillButton, useInView, useLab, useStepper } from "../common";

type Row = { id: string; file: string; title: string; access: string; year: string; section?: string | null; snippet: string };
export type SearchResult = {
  query: string; tokens: string[]; matched_chunks: number; blocked: number; vector: number[]; dims: number; rerank_model: string;
  sparse: (Row & { bm25: number; matched: string[] })[];
  dense: (Row & { cosine: number })[];
  fused: (Row & { rrf: number; ranks: { bm25: number | null; dense: number | null } })[];
  rerank: (Row & { was: number; now: number; score: number })[];
  points: { id: string; x: number; y: number; kind: "query" | "dense" | "bm25" | "both" | "other"; label: string; cosine?: number }[];
};

const EXAMPLES = [
  "standard deduction for salaried employees",
  "deduction under 80CCD(1B)",
  "Which ITR form should a salaried individual file?",
  "time limit to verify ITR after filing",
];

/* One query shared by every search lab on the page, so changing it in one updates all. */
let query = EXAMPLES[0];
const listeners = new Set<() => void>();
const queryStore = {
  get: () => query,
  set: (q: string) => { query = q; listeners.forEach((l) => l()); },
  subscribe: (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; },
};
const useQuery = () => useSyncExternalStore(queryStore.subscribe, queryStore.get);

function useSearch() {
  const q = useQuery();
  return useLab<SearchResult>(`/api/lab/search?q=${encodeURIComponent(q)}&persona=root`);
}

function QueryBar() {
  const q = useQuery();
  const [text, setText] = useState(q);
  useEffect(() => setText(q), [q]);
  return (
    <div className="mb-4 space-y-2">
      <form onSubmit={(e) => { e.preventDefault(); if (text.trim()) queryStore.set(text.trim()); }}
        className="flex items-center gap-2 rounded-lg bg-white py-1 pr-1 pl-4 ring-1 ring-black/10 focus-within:ring-accent/50">
        <span className="text-stone-500">⌕</span>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Type any tax question…"
          className="min-w-0 flex-1 bg-transparent py-1 text-sm outline-none" />
        <button type="submit" className="btn-primary rounded-md px-3.5 py-1 text-xs">Search</button>
      </form>
      <div className="flex flex-wrap gap-1.5">
        {EXAMPLES.map((e) => <PillButton key={e} active={e === q} onClick={() => queryStore.set(e)}>{e}</PillButton>)}
      </div>
    </div>
  );
}

const short = (r: Row) => (r.section ? `S${r.section} · ` : "") + (r.file || r.title);

/* ------------------------------------------------------------------ 01 · the whole pipeline */
const STAGES = [
  { icon: "chat", name: "Question" }, { icon: "scatter", name: "Embed" }, { icon: "search", name: "Search" },
  { icon: "topk", name: "Top-k" }, { icon: "draft", name: "Prompt" }, { icon: "sparkle", name: "LLM" }, { icon: "check", name: "Answer" },
];

export function PipelineLab() {
  const { data, error, loading } = useSearch();
  const [ref, seen] = useInView<HTMLDivElement>();
  const [playing, setPlaying] = useState(true);
  const { step, setStep } = useStepper(STAGES.length, 1900, seen && playing && !!data, true);
  const top = data?.dense.slice(0, 4) ?? [];
  const max = Math.max(...(data?.vector ?? [1]).map(Math.abs));
  return (
    <LabCard title="One question through a naive RAG pipeline" kind="live"
      caption="The packet is your question. Every stage up to the prompt runs for real on our index; the LLM stage is not called here, so this lab costs 0 Gemini calls."
      actions={<><PillButton onClick={() => setPlaying(!playing)}>{playing ? "❚❚ Pause" : "▶ Play"}</PillButton></>}>
      <QueryBar />
      <div ref={ref}>
        <LabState loading={loading && !data} error={error} />
        {data && (
          <>
            <div className="relative mb-5 px-4">
              <div className="absolute top-1/2 right-8 left-8 h-0.5 -translate-y-1/2 rounded bg-black/10" />
              <div className="absolute top-1/2 left-8 h-0.5 -translate-y-1/2 rounded bg-accent transition-[width] duration-700"
                style={{ width: `calc((100% - 4rem) * ${step / (STAGES.length - 1)})` }} />
              <div className="relative flex justify-between">
                {STAGES.map((s, i) => (
                  <button key={s.name} type="button" onClick={() => { setStep(i); setPlaying(false); }} className="flex flex-col items-center gap-1">
                    <span className={`flex size-10 items-center justify-center rounded-lg ring-1 transition-colors duration-300 ${i === step ? "bg-stone-900 text-white ring-stone-900" : i < step ? "card text-stone-800 ring-stone-300" : "bg-white text-stone-400 ring-stone-200"}`}><Icon name={s.icon} className="size-4.5" /></span>
                    <span className={`text-2xs ${i === step ? "font-semibold text-stone-900" : "text-stone-500"}`}>{s.name}</span>
                  </button>
                ))}
              </div>
            </div>
            <div key={step} className="min-h-40 rounded-2xl card p-4 text-small ring-1 ring-stone-200 animate-fade-up">
              {step === 0 && <p>The user asks: <b>“{data.query}”</b>. Nothing has been searched yet.</p>}
              {step === 1 && (
                <div>
                  <p className="mb-2">The embedding model turns the question into <b>{data.dims} numbers</b> (a point in meaning-space). The first 24:</p>
                  <div className="flex h-20 items-center gap-0.5">
                    {data.vector.map((v, i) => (
                      <div key={i} className="flex h-full flex-1 flex-col justify-center" title={String(v)}>
                        <div className={`mx-auto w-full rounded-sm animate-pop ${v >= 0 ? "bg-sky-400" : "bg-rose-400"}`}
                          style={{ height: `${(Math.abs(v) / max) * 50}%`, transform: v >= 0 ? "translateY(-50%)" : "translateY(50%)", animationDelay: `${i * 25}ms` }} />
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {step === 2 && (
                <p>Cosine similarity is computed against <b>every stored chunk vector</b> (4,912 here; an HNSW index makes this fast).
                  Blue = points up the same way as the question.</p>
              )}
              {(step === 2 || step === 3) && (
                <div className="mt-2 space-y-1.5">
                  {top.map((r, i) => (
                    <div key={r.id} className="flex items-center gap-2 animate-fade-up" style={{ animationDelay: `${i * 90}ms` }}>
                      <span className="w-5 text-right font-mono text-2xs text-stone-500">{i + 1}</span>
                      <div className="w-24"><GrowBar pct={r.cosine} show className="bg-sky-400" delay={i * 90} /></div>
                      <span className="w-12 font-mono text-2xs">{r.cosine.toFixed(3)}</span>
                      <span className="truncate text-stone-600"><ChunkLink id={r.id}>{short(r)}</ChunkLink> — {r.snippet}</span>
                    </div>
                  ))}
                  {step === 3 && <p className="pt-1 text-stone-500">Keep the top k = {top.length}. Everything else is never seen by the LLM.</p>}
                </div>
              )}
              {step === 4 && (
                <pre className="overflow-x-auto rounded-xl bg-stone-900 p-3 font-mono text-2xs leading-relaxed text-stone-100">
                  {`Answer ONLY from the context. Cite sources as [n].
If the context is not enough, say so.

`}{top.map((r, i) => <span key={r.id} className="block text-sky-300">[{i + 1}] {short(r)}: {r.snippet.slice(0, 70)}…</span>)}
                  {`
Question: ${data.query}`}
                </pre>
              )}
              {step === 5 && <p>Gemini reads the prompt and writes an answer, citing chunks as <b>[1]</b>, <b>[2]</b>… (not called in this lab).
                One question = one LLM call in naive RAG.</p>}
              {step === 6 && <p>The user gets the answer with citation chips they can open, like the Chat tab. If the right chunk was not in the top k,
                no prompt can fix it: <b>retrieval quality caps answer quality</b>. That is why lessons 02–05 exist.</p>}
            </div>
          </>
        )}
      </div>
    </LabCard>
  );
}

/* ------------------------------------------------------------------ 03 · vector space */
const KIND_COLOR: Record<string, string> = { dense: "#0a84ff", bm25: "#ff9f0a", both: "#30d158", other: "#c7c7cc", query: "#bf5af2" };

export function SpaceLab() {
  const { data, error, loading } = useSearch();
  const [ref, seen] = useInView<HTMLDivElement>();
  const [spread, setSpread] = useState(false);
  const [hover, setHover] = useState<SearchResult["points"][number] | null>(null);
  useEffect(() => { setSpread(false); if (seen && data) { const t = setTimeout(() => setSpread(true), 80); return () => clearTimeout(t); } }, [seen, data]);
  const W = 640, H = 360, P = 26;
  const pos = (p: { x: number; y: number }) => ({ x: P + p.x * (W - 2 * P), y: P + (1 - p.y) * (H - 2 * P) });
  const q = data?.points[0];
  const qp = q ? pos(q) : { x: W / 2, y: H / 2 };
  const pts = data?.points ?? [];
  return (
    <LabCard title="Meaning becomes distance" kind="live"
      caption={<>Each dot is a real chunk; the purple star is your question. Embeddings have 384 dimensions, squeezed here into 2 with PCA,
        so distances are approximate. Blue dots are dense (meaning) hits, orange are BM25 (word) hits, green are found by both.</>}>
      <QueryBar />
      <div ref={ref} className="grid gap-3 lg:grid-cols-[1fr_15rem]">
        <div className="relative overflow-hidden rounded-2xl card ring-1 ring-stone-200">
          <LabState loading={loading && !data} error={error} />
          {data && (
            <svg viewBox={`0 0 ${W} ${H}`} className="block w-full">
              {pts.filter((p) => p.kind === "dense" || p.kind === "both").map((p, i) => {
                const a = pos(p);
                return <line key={p.id} x1={qp.x} y1={qp.y} x2={a.x} y2={a.y} stroke="#0a84ff" strokeOpacity={0.35} strokeWidth={1.2}
                  pathLength={1} strokeDasharray={1} strokeDashoffset={spread ? 0 : 1}
                  style={{ transition: "stroke-dashoffset 900ms ease", transitionDelay: `${700 + i * 60}ms` }} />;
              })}
              {pts.slice(1).map((p, i) => {
                const a = pos(p);
                const at = spread ? a : qp;
                const big = p.kind !== "other";
                return (
                  <circle key={p.id} r={big ? 6 : 3.5} fill={KIND_COLOR[p.kind]} fillOpacity={big ? 0.95 : 0.7} stroke="white" strokeWidth={big ? 1.5 : 0.8}
                    style={{ transform: `translate(${at.x}px, ${at.y}px)`, transition: "transform 1s cubic-bezier(0.22,1,0.36,1)", transitionDelay: `${i * 8}ms`, cursor: "pointer" }}
                    onMouseEnter={() => setHover(p)} onMouseLeave={() => setHover(null)} />
                );
              })}
              <g style={{ transform: `translate(${qp.x}px, ${qp.y}px)` }}>
                <circle r={16} fill="#bf5af2" fillOpacity={0.15} className="animate-pulse" />
                <text textAnchor="middle" dominantBaseline="central" fontSize={20} fill="#bf5af2">★</text>
              </g>
            </svg>
          )}
        </div>
        <div className="space-y-2 text-xs">
          {Object.entries({ query: "your question", dense: "dense top 8", bm25: "BM25 top 8", both: "in both", other: "random other chunks" }).map(([k, v]) => (
            <div key={k} className="flex items-center gap-2"><span className="size-2.5 rounded-full" style={{ background: KIND_COLOR[k] }} />{v}</div>
          ))}
          <div className="min-h-24 rounded-xl card p-2.5 ring-1 ring-stone-200">
            {hover ? (
              <>
                <div className="mb-1 font-medium text-stone-700">{hover.kind === "other" ? "not retrieved" : `${hover.kind} hit`}
                  {hover.cosine !== undefined && <span className="ml-1 font-mono text-stone-500">cos {hover.cosine}</span>}</div>
                <div className="text-stone-500">{hover.label}</div>
              </>
            ) : <span className="text-stone-500">Hover a dot to read its chunk.</span>}
          </div>
        </div>
      </div>
    </LabCard>
  );
}

/* ------------------------------------------------------------------ 03 · BM25 vs dense */
export function SparseDenseLab() {
  const { data, error, loading } = useSearch();
  const [ref, seen] = useInView<HTMLDivElement>();
  const [hover, setHover] = useState<string | null>(null);
  const both = useMemo(() => new Set((data?.sparse ?? []).map((r) => r.id).filter((id) => data?.dense.some((d) => d.id === id))), [data]);
  const maxB = Math.max(1e-9, ...(data?.sparse ?? []).map((r) => r.bm25));
  const column = (title: string, hint: string, rows: (Row & { score: number; pct: number; matched?: string[] })[], bar: string) => (
    <div className="min-w-0">
      <div className="mb-2 flex items-baseline gap-2"><b className="text-sm">{title}</b><span className="text-2xs text-stone-500">{hint}</span></div>
      <div className="space-y-1.5">
        {rows.map((r, i) => (
          <div key={r.id} onMouseEnter={() => setHover(r.id)} onMouseLeave={() => setHover(null)}
            className={`rounded-xl p-2 ring-1 transition-all duration-300 animate-fade-up ${hover === r.id ? "card ring-accent/50 shadow-md" : "bg-white ring-stone-200"}`}
            style={{ animationDelay: `${i * 70}ms` }}>
            <div className="flex items-center gap-2 text-2xs">
              <span className="font-mono text-stone-500">#{i + 1}</span>
              <ChunkLink id={r.id}>{short(r)}</ChunkLink>
              <AccessBadge access={r.access} />
              {both.has(r.id) && <span className="rounded-full bg-emerald-100 px-1.5 text-2xs font-semibold text-emerald-700">in both</span>}
              <span className="ml-auto font-mono">{r.score.toFixed(3)}</span>
            </div>
            <div className="my-1"><GrowBar pct={r.pct} show={seen} className={bar} delay={i * 70} height="h-1.5" /></div>
            <div className="line-clamp-2 text-xs text-stone-500">{r.snippet}</div>
            {r.matched && <div className="mt-1 flex flex-wrap gap-1">{r.matched.map((t) => <span key={t} className="rounded bg-amber-100 px-1 font-mono text-2xs text-amber-800">{t}</span>)}</div>}
          </div>
        ))}
        {rows.length === 0 && <div className="rounded-xl bg-white p-3 text-xs text-stone-500">No chunk shares a word with the query.</div>}
      </div>
    </div>
  );
  return (
    <LabCard title="Word search vs meaning search" kind="live"
      caption="BM25 scores exact shared words (rare words count more). Dense scores closeness of meaning. Hover a row to find it in the other list; they disagree more than you'd think.">
      <QueryBar />
      <div ref={ref}>
        <LabState loading={loading && !data} error={error} />
        {data && (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-1.5 text-xs text-stone-500">
              BM25 tokens:
              {data.tokens.map((t, i) => <span key={i} className="rounded-md bg-white px-1.5 py-0.5 font-mono text-2xs text-stone-800 ring-1 ring-black/10 animate-pop" style={{ animationDelay: `${i * 60}ms` }}>{t}</span>)}
              <span className="ml-1">→ {data.matched_chunks.toLocaleString("en-IN")} chunks share at least one token</span>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              {column("Sparse · BM25", "exact words", data.sparse.map((r) => ({ ...r, score: r.bm25, pct: r.bm25 / maxB })), "bg-amber-400")}
              {column("Dense · cosine", data.dims + "-dim vectors", data.dense.map((r) => ({ ...r, score: r.cosine, pct: (r.cosine - 0.5) / 0.5 })), "bg-sky-400")}
            </div>
          </>
        )}
      </div>
    </LabCard>
  );
}

/* ------------------------------------------------------------------ 03 · RRF */
export function RrfLab() {
  const { data, error, loading } = useSearch();
  const [ref, seen] = useInView<HTMLDivElement>();
  const max = 2 / 61;
  return (
    <LabCard title="Reciprocal Rank Fusion: votes, not scores" kind="live"
      caption={<>BM25 scores (like 18.4) and cosines (like 0.78) are on different scales, so RRF ignores them and uses only the <b>rank</b>:
        each list gives a chunk <code className="font-mono">1 / (60 + rank)</code>. A chunk ranked well by both lists wins.</>}>
      <QueryBar />
      <div ref={ref}>
        <LabState loading={loading && !data} error={error} />
        {data && (
          <div className="space-y-1.5">
            <div className="grid grid-cols-[1.5rem_1fr_4rem_4rem_minmax(8rem,14rem)_4.5rem] gap-2 px-2 text-2xs font-semibold tracking-wide text-stone-500 uppercase">
              <span>#</span><span>chunk</span><span>BM25 rank</span><span>dense rank</span><span>contribution</span><span className="text-right">RRF</span>
            </div>
            {data.fused.map((r, i) => {
              const b = r.ranks.bm25 ? 1 / (60 + r.ranks.bm25) : 0, d = r.ranks.dense ? 1 / (60 + r.ranks.dense) : 0;
              return (
                <div key={r.id} className="grid grid-cols-[1.5rem_1fr_4rem_4rem_minmax(8rem,14rem)_4.5rem] items-center gap-2 rounded-xl card px-2 py-1.5 text-xs ring-1 ring-stone-200 animate-fade-up"
                  style={{ animationDelay: `${i * 60}ms` }}>
                  <span className="font-mono text-stone-500">{i + 1}</span>
                  <span className="truncate"><ChunkLink id={r.id}>{short(r)}</ChunkLink> <span className="text-stone-500">{r.snippet}</span></span>
                  <span className={`font-mono ${r.ranks.bm25 ? "text-amber-700" : "text-stone-300"}`}>{r.ranks.bm25 ?? "—"}</span>
                  <span className={`font-mono ${r.ranks.dense ? "text-sky-700" : "text-stone-300"}`}>{r.ranks.dense ?? "—"}</span>
                  <div className="flex h-2.5 overflow-hidden rounded-full bg-black/5">
                    <div className="bg-amber-400 transition-[width] duration-1000" style={{ width: seen ? `${(b / max) * 100}%` : 0, transitionDelay: `${i * 60}ms` }} />
                    <div className="bg-sky-400 transition-[width] duration-1000" style={{ width: seen ? `${(d / max) * 100}%` : 0, transitionDelay: `${i * 60 + 300}ms` }} />
                  </div>
                  <span className="text-right font-mono">{r.rrf.toFixed(4)}</span>
                </div>
              );
            })}
            <p className="pt-1 text-2xs text-stone-500"><span className="text-amber-600">■</span> from BM25 · <span className="text-sky-600">■</span> from dense.
              Rank 1 alone is worth 1/61 = 0.0164; rank 5 in both lists is worth 2/65 = 0.0308, almost twice as much.</p>
          </div>
        )}
      </div>
    </LabCard>
  );
}

/* ------------------------------------------------------------------ 05 · rerank (FLIP-style reorder) */
export function RerankLab() {
  const { data, error, loading } = useSearch();
  const [ref, seen] = useInView<HTMLDivElement>();
  const [after, setAfter] = useState(false);
  const [k, setK] = useState(6);
  useEffect(() => { setAfter(false); if (seen && data) { const t = setTimeout(() => setAfter(true), 1400); return () => clearTimeout(t); } }, [seen, data]);
  const rows = data?.rerank ?? [];
  const H = 46;
  return (
    <LabCard title="A cross-encoder re-reads the shortlist" kind="live"
      caption={<>The fused top 12 go through <b>{data?.rerank_model ?? "FlashRank"}</b>, which reads question and chunk <i>together</i> (slower, sharper).
        Only chunks above the line reach the LLM. Watch who crosses it.</>}
      actions={<>
        <PillButton onClick={() => setAfter(false)} active={!after}>RRF order</PillButton>
        <PillButton onClick={() => setAfter(true)} active={after}>After rerank</PillButton>
      </>}>
      <QueryBar />
      <div ref={ref}>
        <LabState loading={loading && !data} error={error} />
        {data && (
          <>
            <label className="mb-3 flex items-center gap-3 text-xs text-stone-600">
              top-k <input type="range" min={1} max={rows.length} value={k} onChange={(e) => setK(+e.target.value)} className="w-40 accent-accent" />
              <b>{k}</b>
            </label>
            <div className="relative" style={{ height: rows.length * H + 8 }}>
              {rows.map((r) => {
                const pos = (after ? r.now : r.was) - 1;
                const crossed = after && (r.was > k) !== (r.now > k);
                const up = r.now < r.was;
                return (
                  <div key={r.id} className={`absolute inset-x-0 flex items-center gap-2 rounded-xl px-2.5 text-xs ring-1 transition-all duration-[900ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${pos < k ? "card ring-black/10" : "bg-white ring-stone-200 opacity-70"} ${crossed ? (up ? "ring-emerald-400" : "ring-rose-300") : ""}`}
                    style={{ top: pos * H + (pos >= k ? 8 : 0), height: H - 6 }}>
                    <span className="w-5 font-mono text-stone-500">{pos + 1}</span>
                    <span className={`w-12 text-center font-mono text-2xs ${!after ? "text-stone-300" : up ? "text-emerald-600" : r.now > r.was ? "text-rose-500" : "text-stone-500"}`}>
                      {!after ? "·" : up ? `▲ ${r.was - r.now}` : r.now > r.was ? `▼ ${r.now - r.was}` : "="}
                    </span>
                    <span className="min-w-0 flex-1 truncate"><ChunkLink id={r.id}>{short(r)}</ChunkLink> <span className="text-stone-500">{r.snippet}</span></span>
                    <span className={`font-mono text-2xs transition-opacity ${after ? "opacity-100" : "opacity-0"}`}>{r.score.toFixed(3)}</span>
                  </div>
                );
              })}
              <div className="pointer-events-none absolute inset-x-0 border-t-2 border-dashed border-accent transition-all duration-500" style={{ top: k * H + 1 }}>
                <span className="absolute -top-2.5 right-2 rounded-full bg-accent px-2 text-2xs font-semibold text-white">↑ sent to the LLM</span>
              </div>
            </div>
          </>
        )}
      </div>
    </LabCard>
  );
}
