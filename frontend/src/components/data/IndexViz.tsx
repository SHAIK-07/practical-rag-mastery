// How each index stores the vectors (or terms) and how one query moves through it, drawn from real data:
// /api/data/index/info (storage + a 2-D map of all chunks) and /api/data/index/search (one query through all six).
import { memo, useEffect, useMemo, useState, type ReactNode } from "react";
import { api } from "../../api";
import { reducedMotion } from "../guide/common";
import { AccessBadge } from "../ui";
import { Loading, fmtBytes, fmtN, useData } from "./common";
import type { HnswLayerWalk, IndexInfo, IndexRow, IndexSearch } from "./indexTypes";

export type IndexTab = "flat" | "ivf" | "hnsw" | "pq" | "tfidf" | "bm25" | "compare";

export const INDEX_TABS: { id: IndexTab; label: string; kind: string; line: string }[] = [
  { id: "flat", label: "Flat (exact kNN)", kind: "dense · exact", line: "Compare the query with every vector. Always right, cost grows with the corpus." },
  { id: "ivf", label: "IVF", kind: "dense · ANN", line: "Group vectors into clusters; search only the clusters nearest the query." },
  { id: "hnsw", label: "HNSW", kind: "dense · ANN", line: "A layered graph: hop from neighbour to neighbour towards the query. What Chroma uses." },
  { id: "pq", label: "PQ", kind: "dense · compressed", line: "Store 8 one-byte codes instead of 384 floats; score with table look-ups." },
  { id: "tfidf", label: "TF-IDF", kind: "sparse", line: "Inverted index of words; weight = how often here × how rare everywhere." },
  { id: "bm25", label: "BM25", kind: "sparse", line: "TF-IDF with saturation and length normalisation. Our sparse retriever." },
  { id: "compare", label: "Compare all", kind: "", line: "The same query through all six: work done, time and agreement with exact search." },
];

export const EXAMPLE_QUESTIONS = [
  "After I submit my ITR, how many days do I have to verify it?",
  "What is the gross receipts limit for a professional to use presumptive taxation under section 44ADA?",
  "Under section 80D, how much can I deduct for my parents' health insurance if they are senior citizens?",
  "What are the income tax slab rates under the new tax regime for AY 2026-27?",
];

// ------------------------------------------------------------------ drawing helpers
const W = 720, H = 400, PAD = 14;
const sx = (x: number) => PAD + x * (W - 2 * PAD);
const sy = (y: number) => PAD + y * (H - 2 * PAD);
export const clusterColor = (c: number) => `hsl(${(c * 137.508) % 360} 62% 56%)`;
const GREY = () => "#d6d3d1";
const heat = (t: number) => `hsl(${220 - 210 * t} ${55 + 35 * t}% ${78 - 30 * t}%)`;

/** Frames that advance on a timer; restarts whenever `key` changes. Reduced motion jumps to the last frame. */
function useFrames(count: number, ms: (i: number) => number, key: string) {
  const [i, setI] = useState(0);
  const [playing, setPlaying] = useState(true);
  useEffect(() => { setI(0); setPlaying(true); }, [key]);
  useEffect(() => {
    if (!playing || count === 0) return;
    if (reducedMotion()) { setI(count - 1); setPlaying(false); return; }
    if (i >= count - 1) { setPlaying(false); return; }
    const t = window.setTimeout(() => setI((n) => Math.min(n + 1, count - 1)), ms(i));
    return () => window.clearTimeout(t);
  }, [playing, i, count]); // eslint-disable-line react-hooks/exhaustive-deps
  return {
    i: Math.min(i, Math.max(0, count - 1)), playing,
    jump: (n: number) => { setPlaying(false); setI(Math.max(0, Math.min(count - 1, n))); },
    toggle: () => { if (playing) setPlaying(false); else { if (i >= count - 1) setI(0); setPlaying(true); } },
  };
}

function Player({ f, count, caption }: { f: ReturnType<typeof useFrames>; count: number; caption: ReactNode }) {
  return (
    <div className="mt-2 flex items-start gap-3">
      <div className="flex shrink-0 items-center gap-1">
        <button type="button" onClick={() => f.jump(f.i - 1)} className="size-7 rounded-full bg-white text-xs ring-1 ring-black/10 hover:bg-stone-50" aria-label="previous">◀</button>
        <button type="button" onClick={f.toggle} className="h-7 rounded-full bg-accent px-3 text-xs font-semibold text-white shadow-sm">
          {f.playing ? "❚❚ Pause" : f.i >= count - 1 ? "↺ Replay" : "▶ Play"}
        </button>
        <button type="button" onClick={() => f.jump(f.i + 1)} className="size-7 rounded-full bg-white text-xs ring-1 ring-black/10 hover:bg-stone-50" aria-label="next">▶</button>
        <span className="ml-1 font-mono text-2xs text-stone-500">{f.i + 1}/{count}</span>
      </div>
      <div key={f.i} className="min-w-0 flex-1 rounded-2xl card px-3 py-2 text-small leading-snug text-stone-700 ring-1 ring-stone-200 animate-fade-up">{caption}</div>
    </div>
  );
}

/** All chunks as dots. Memoised so 4,912 circles are drawn once, not on every animation frame. */
const Dots = memo(function Dots({ xs, ys, color, r = 1.6, opacity = 1, map = (x: number, y: number) => [sx(x), sy(y)] as [number, number] }: {
  xs: number[]; ys: number[]; color: (i: number) => string; r?: number; opacity?: number; map?: (x: number, y: number) => [number, number];
}) {
  return (
    <g opacity={opacity}>
      {xs.map((x, i) => { const [a, b] = map(x, ys[i]); return <circle key={i} cx={a} cy={b} r={r} fill={color(i)} />; })}
    </g>
  );
});

function QueryMark({ x, y, label = "query" }: { x: number; y: number; label?: string }) {
  return (
    <g transform={`translate(${x},${y})`} style={{ transition: "transform 500ms" }}>
      <circle r={13} fill="#0a84ff" opacity={0.18} className="animate-pulse" />
      <path d="M0,-7 L7,0 L0,7 L-7,0 Z" fill="#0a84ff" stroke="white" strokeWidth={1.5} />
      <text y={-12} textAnchor="middle" fontSize={10} fontWeight={700} fill="#0a6cf0">{label}</text>
    </g>
  );
}

function Ranked({ rows, px, py, color = "#ff375f" }: { rows: IndexRow[]; px: (r: IndexRow) => number; py: (r: IndexRow) => number; color?: string }) {
  return (
    <g>
      {rows.map((r, n) => (
        <g key={r.i} transform={`translate(${px(r)},${py(r)})`}>
          <g style={{ animation: `pop 0.45s var(--ease-spring) ${n * 90}ms both` }}>
            <circle r={7} fill="white" stroke={color} strokeWidth={2} />
            <text y={3.2} textAnchor="middle" fontSize={8.5} fontWeight={800} fill={color}>{r.rank}</text>
          </g>
        </g>
      ))}
    </g>
  );
}

function MapFrame({ children, h = H }: { children: ReactNode; h?: number }) {
  return (
    <div className="overflow-hidden rounded-2xl card ring-1 ring-stone-200">
      <svg viewBox={`0 0 ${W} ${h}`} className="block h-auto w-full">{children}</svg>
    </div>
  );
}

function Results({ rows, extra, title = "Top results" }: { rows: IndexRow[]; extra?: (r: IndexRow) => ReactNode; title?: string }) {
  return (
    <div className="space-y-1">
      <div className="text-2xs font-semibold uppercase tracking-wide text-stone-500">{title}</div>
      {rows.map((r, n) => (
        <div key={`${r.i}-${n}`} className="flex items-start gap-2 rounded-xl card px-2.5 py-1.5 ring-1 ring-stone-200" style={{ animation: `fade-up 0.4s var(--ease-spring) ${n * 60}ms both` }}>
          <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-rose-50 text-2xs font-bold text-rose-600 ring-1 ring-rose-200">{r.rank}</span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 text-xs font-medium text-stone-800">
              <span className="truncate">{r.title}</span>{r.access && <AccessBadge access={r.access} />}
            </div>
            {r.snippet && <div className="line-clamp-1 text-2xs text-stone-500">{r.snippet}</div>}
          </div>
          <span className="shrink-0 font-mono text-2xs text-stone-600">{r.score.toFixed(3)}</span>
          {extra?.(r)}
        </div>
      ))}
      {!rows.length && <div className="text-xs text-stone-500">no chunk contains these words</div>}
    </div>
  );
}

function Stats({ items }: { items: [string, ReactNode, string?][] }) {
  return (
    <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
      {items.map(([k, v, tone]) => (
        <div key={k} className={`rounded-xl px-2.5 py-1.5 ring-1 ${tone ?? "card ring-stone-200"}`}>
          <div className="text-2xs text-stone-500">{k}</div>
          <div className="font-mono text-small font-semibold text-stone-900">{v}</div>
        </div>
      ))}
    </div>
  );
}

function Code({ title, children }: { title: string; children: string }) {
  return (
    <div>
      <div className="mb-1 text-2xs font-semibold uppercase tracking-wide text-stone-500">{title}</div>
      <pre className="overflow-x-auto rounded-xl bg-slate-900 px-3 py-2 text-2xs leading-relaxed text-slate-100">{children}</pre>
    </div>
  );
}

export function Card({ title, sub, children, tone = "" }: { title: ReactNode; sub?: ReactNode; children: ReactNode; tone?: string }) {
  return (
    <div className={`rounded-2xl card p-3 ring-1 ring-stone-200 ${tone}`}>
      <div className="text-small font-semibold text-stone-800">{title}</div>
      {sub && <div className="mb-1.5 text-2xs text-stone-500">{sub}</div>}
      {children}
    </div>
  );
}

const recallTone = (r: number) => (r >= 0.99 ? "bg-emerald-50 ring-emerald-200" : r >= 0.6 ? "bg-amber-50 ring-amber-200" : "bg-rose-50 ring-rose-200");

// ------------------------------------------------------------------ Flat
function FlatViz({ info, res }: { info: IndexInfo; res: IndexSearch }) {
  const f = useFrames(3, (i) => [900, 1900][i] ?? 1200, res.query);
  const [lo, hi] = res.flat.score_range;
  const sims = res.flat.sims;
  const color = useMemo(() => (i: number) => heat(Math.max(0, (sims[i] - lo) / (hi - lo || 1)) ** 2), [sims, lo, hi]);
  const qx = sx(res.q_xy[0]), qy = sy(res.q_xy[1]);
  const captions = [
    <>The question is embedded into 384 numbers and placed on the map (the diamond). Every grey dot is one of the {fmtN(info.n)} stored chunk vectors.</>,
    <>A dot product with <b>every</b> vector: {fmtN(res.flat.compared)} comparisons in {res.flat.ms} ms. Colour = cosine similarity (red = closest in meaning). Nothing is skipped, so this is the exact answer.</>,
    <>Sort the {fmtN(info.n)} scores and keep the top {res.k}. These are the ground truth the approximate indexes are measured against (recall@{res.k}).</>,
  ];
  return (
    <div>
      <MapFrame>
        <Dots xs={info.map.x} ys={info.map.y} color={GREY} />
        <defs><clipPath id="flat-sweep"><rect x={0} y={0} height={H} width={f.i >= 1 ? W : 0} style={{ transition: "width 1.6s cubic-bezier(.4,0,.2,1)" }} /></clipPath></defs>
        <g clipPath="url(#flat-sweep)"><Dots xs={info.map.x} ys={info.map.y} color={color} r={1.9} /></g>
        {f.i >= 1 && <line x1={0} x2={0} y1={0} y2={H} stroke="#0a84ff" strokeWidth={2} opacity={0.5} style={{ transform: `translateX(${f.i >= 1 ? W : 0}px)`, transition: "transform 1.6s cubic-bezier(.4,0,.2,1)" }} />}
        {f.i >= 2 && res.flat.top.map((r, n) => <line key={r.i} x1={qx} y1={qy} x2={sx(r.x)} y2={sy(r.y)} stroke="#ff375f" strokeWidth={1.2} strokeDasharray="4 3" opacity={0.7} style={{ animation: `fade-in 0.4s ease ${n * 90}ms both` }} />)}
        <QueryMark x={qx} y={qy} />
        {f.i >= 2 && <Ranked rows={res.flat.top} px={(r) => sx(r.x)} py={(r) => sy(r.y)} />}
      </MapFrame>
      <Player f={f} count={3} caption={captions[f.i]} />
    </div>
  );
}

// ------------------------------------------------------------------ IVF
function IvfViz({ info, res }: { info: IndexInfo; res: IndexSearch }) {
  const f = useFrames(5, (i) => [1500, 1600, 1600, 1600][i] ?? 1500, `${res.query}|${res.ivf.nprobe}`);
  const probed = new Set(res.ivf.probed.map((p) => p.cluster));
  const color = useMemo(() => (i: number) => clusterColor(info.map.cluster[i]), [info]);
  const cand = res.ivf.candidates;
  const qx = sx(res.q_xy[0]), qy = sy(res.q_xy[1]);
  const csims = res.ivf.centroid_sims;
  const cmin = Math.min(...csims), cmax = Math.max(...csims);
  const captions = [
    <>The index: k-means split the {fmtN(info.n)} vectors into {info.ivf.clusters} clusters (colours). Each cluster has a centroid (white rings) and a list of its members. That is all IVF stores: {info.ivf.clusters} centroids + one cluster id per vector.</>,
    <>Step 1: compare the query with the {info.ivf.clusters} centroids only. Thicker line = closer centroid.</>,
    <>Step 2: keep the <b>{res.ivf.nprobe}</b> closest clusters (nprobe). The rest of the map is never looked at.</>,
    <>Step 3: compare the query with the {fmtN(cand.length)} vectors in those clusters. Total work: {info.ivf.clusters} + {fmtN(cand.length)} = {fmtN(res.ivf.compared)} comparisons instead of {fmtN(info.n)}.</>,
    <>Top {res.k}: recall@{res.k} = <b>{res.ivf.recall}</b> against exact search. If a true neighbour sits in a cluster we didn't probe, it is missed: raise nprobe to trade speed for recall.</>,
  ];
  return (
    <div>
      <MapFrame>
        <g style={{ transition: "opacity 600ms" }} opacity={f.i >= 2 ? 0.16 : 0.9}><Dots xs={info.map.x} ys={info.map.y} color={color} r={1.8} /></g>
        {f.i >= 1 && info.ivf.centroids.map(([x, y], c) => {
          const t = (csims[c] - cmin) / (cmax - cmin || 1);
          const on = probed.has(c);
          if (f.i >= 2 && !on) return null;
          return <line key={c} x1={qx} y1={qy} x2={sx(x)} y2={sy(y)} stroke={on && f.i >= 2 ? clusterColor(c) : "#64748b"} strokeWidth={on && f.i >= 2 ? 2.6 : 0.3 + 1.6 * t * t} opacity={on && f.i >= 2 ? 0.95 : 0.15 + 0.5 * t}
            style={{ animation: `fade-in 0.5s ease ${(c % 16) * 25}ms both` }} />;
        })}
        {f.i >= 3 && (
          <g>
            {cand.map((i, n) => <circle key={i} cx={sx(info.map.x[i])} cy={sy(info.map.y[i])} r={2.6} fill={clusterColor(info.map.cluster[i])} stroke="white" strokeWidth={0.6}
              style={{ animation: `fade-in 0.4s ease ${Math.min(n, 400) * 2}ms both` }} />)}
          </g>
        )}
        {info.ivf.centroids.map(([x, y], c) => (
          <circle key={c} cx={sx(x)} cy={sy(y)} r={probed.has(c) && f.i >= 2 ? 6.5 : 4} fill="white" stroke={clusterColor(c)} strokeWidth={probed.has(c) && f.i >= 2 ? 3 : 1.6}
            opacity={f.i >= 2 && !probed.has(c) ? 0.35 : 1} style={{ transition: "all 500ms" }} />
        ))}
        <QueryMark x={qx} y={qy} />
        {f.i >= 4 && <Ranked rows={res.ivf.top} px={(r) => sx(r.x)} py={(r) => sy(r.y)} />}
      </MapFrame>
      <Player f={f} count={5} caption={captions[f.i]} />
      {f.i >= 2 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {res.ivf.probed.map((p) => (
            <span key={p.cluster} className="rounded-full px-2 py-0.5 text-2xs font-medium text-white shadow-sm animate-pop" style={{ background: clusterColor(p.cluster) }}>
              cluster {p.cluster} · cos {p.sim.toFixed(3)} · {p.size} vectors
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ HNSW
const PLANE_W = 520, PLANE_H = 118, SKEW = 120, GAP = 30, LEFT = 150;
type Frame = { layer: number; upto: number; say: ReactNode; final?: boolean; descend?: boolean };

function HnswViz({ info, res }: { info: IndexInfo; res: IndexSearch }) {
  const m = info.hnsw.mirror;
  const layers = m.layers.length;                                  // e.g. 4: layers 3,2,1,0
  const planeY = (layer: number) => 18 + (layers - 1 - layer) * (PLANE_H + GAP);
  const P = (layer: number, x: number, y: number): [number, number] => [LEFT + x * PLANE_W + (1 - y) * SKEW, planeY(layer) + y * PLANE_H];
  const at = (layer: number, i: number) => P(layer, info.map.x[i], info.map.y[i]);
  const height = planeY(0) + PLANE_H + 18;
  const walk = res.hnsw.walk;
  const byLayer = Object.fromEntries(walk.map((w) => [w.layer, w])) as Record<number, HnswLayerWalk>;

  // frames: every hop on the upper layers, then layer 0 in ~8 bursts, then the result
  const frames: Frame[] = useMemo(() => {
    const out: Frame[] = [];
    for (const w of walk) {
      if (w.layer > 0) {
        w.hops.forEach((h, n) => out.push({
          layer: w.layer, upto: n + 1,
          say: n === 0
            ? <>Layer {w.layer} ({fmtN(m.layers[w.layer])} nodes){w.layer === m.layers.length - 1 ? <>: start at the single <b>entry point</b></> : <>: continue from the node found above</>}. Compare the query with its {w.edges.filter(([a]) => a === h).length} linked neighbours…</>
            : <>…a neighbour is closer to the query: hop to it and compare its neighbours. Long links on the sparse upper layers cross the map in a few hops.</>,
        }));
        out.push({ layer: w.layer, upto: w.hops.length, descend: true, say: <>No neighbour on layer {w.layer} is closer: this node is the best here. Drop to layer {w.layer - 1} at the same node (dashed line).</> });
      } else {
        const bursts = Math.min(8, w.hops.length);
        for (let b = 1; b <= bursts; b++) {
          const upto = Math.round((w.hops.length * b) / bursts);
          out.push({ layer: 0, upto, say: b === 1
            ? <>Layer 0 holds <b>every</b> chunk with up to {m.M0} links each. Now a wider search: keep the best <b>ef = {res.hnsw.ef}</b> candidates and expand the closest unexplored one…</>
            : <>…expanded {upto} of {w.hops.length} nodes so far. The search stays in the neighbourhood of the query instead of scanning the corpus.</> });
        }
        out.push({ layer: 0, upto: w.hops.length, final: true, say: <>Done: {fmtN(res.hnsw.compared)} vectors compared instead of {fmtN(info.n)}. Top {res.k} recall@{res.k} = <b>{res.hnsw.recall}</b> vs exact. Chroma's real HNSW (ef_search {String(info.hnsw.chroma.config.ef_search ?? 100)}) got recall {res.hnsw.chroma.recall}{res.hnsw.chroma.same_as_mirror ? ", the same chunks in the same order" : ""}.</> });
      }
    }
    return out;
  }, [walk, res, m, info]); // eslint-disable-line react-hooks/exhaustive-deps
  const f = useFrames(frames.length, (i) => (frames[i]?.layer === 0 ? 750 : 1100), `${res.query}|${res.hnsw.ef}`);
  const fr = frames[f.i];
  const reached = (layer: number) => !fr || layer > fr.layer || (layer === fr.layer);
  const upto = (layer: number) => (!fr ? 0 : layer > fr.layer ? byLayer[layer]?.hops.length ?? 0 : layer === fr.layer ? fr.upto : 0);

  // static parts: planes, layer-0 dots, upper-layer nodes and links (memoised)
  const staticSvg = useMemo(() => (
    <g>
      {m.layers.map((count, layer) => {
        const [a, b] = P(layer, 0, 0), [c, d] = P(layer, 1, 0), [e, g] = P(layer, 1, 1), [h, k] = P(layer, 0, 1);
        return (
          <g key={layer}>
            <path d={`M${a},${b} L${c},${d} L${e},${g} L${h},${k} Z`} fill={layer === 0 ? "#f8fafc" : "#eef2ff"} stroke="#c7d2fe" strokeWidth={1} />
            <text x={10} y={planeY(layer) + PLANE_H / 2 - 4} fontSize={12} fontWeight={700} fill="#3730a3">Layer {layer}</text>
            <text x={10} y={planeY(layer) + PLANE_H / 2 + 11} fontSize={10.5} fill="#64748b">{fmtN(count)} node{count === 1 ? "" : "s"}</text>
            <text x={10} y={planeY(layer) + PLANE_H / 2 + 24} fontSize={9.5} fill="#94a3b8">{layer === 0 ? `≤ ${m.M0} links each` : `≤ ${m.M} links each`}</text>
          </g>
        );
      })}
      <Dots xs={info.map.x} ys={info.map.y} color={() => "#cbd5e1"} r={1.1} map={(x, y) => P(0, x, y)} />
      {info.hnsw.mirror.upper.map((u) => (
        <g key={u.layer}>
          {u.edges.map(([a, b], n) => { const [x1, y1] = at(u.layer, a), [x2, y2] = at(u.layer, b); return <line key={n} x1={x1} y1={y1} x2={x2} y2={y2} stroke="#a5b4fc" strokeWidth={u.layer === 1 ? 0.35 : 0.8} opacity={u.layer === 1 ? 0.45 : 0.8} />; })}
          {u.nodes.map((i) => { const [x, y] = at(u.layer, i); return <circle key={i} cx={x} cy={y} r={u.layer === 1 ? 1.6 : 3} fill="#6366f1" />; })}
        </g>
      ))}
    </g>
  ), [info]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div>
      <div className="overflow-hidden rounded-2xl card ring-1 ring-stone-200">
        <svg viewBox={`0 0 ${W + 40} ${height}`} className="block h-auto w-full">
          {staticSvg}
          {walk.map((w) => {
            if (!reached(w.layer)) return null;
            const n = upto(w.layer);
            const hops = w.hops.slice(0, n);
            const seen = new Set(hops);
            const edges = w.edges.filter(([a]) => seen.has(a));
            const cur = hops[hops.length - 1];
            return (
              <g key={w.layer}>
                {edges.map(([a, b], k) => { const [x1, y1] = at(w.layer, a), [x2, y2] = at(w.layer, b); return <line key={k} x1={x1} y1={y1} x2={x2} y2={y2} stroke="#f59e0b" strokeWidth={w.layer === 0 ? 0.6 : 1.1} opacity={0.75} />; })}
                {w.layer > 0 && hops.slice(1).map((h, k) => { const [x1, y1] = at(w.layer, hops[k]), [x2, y2] = at(w.layer, h); return <line key={`p${k}`} x1={x1} y1={y1} x2={x2} y2={y2} stroke="#0a84ff" strokeWidth={2.6} strokeLinecap="round" className="board-flow" strokeDasharray="6 4" />; })}
                {w.layer === 0 && hops.map((h) => { const [x, y] = at(0, h); return <circle key={h} cx={x} cy={y} r={2.2} fill="#f59e0b" />; })}
                {cur !== undefined && w.layer > 0 && (() => { const [x, y] = at(w.layer, cur); return <g><circle cx={x} cy={y} r={9} fill="#0a84ff" opacity={0.2} className="animate-pulse" /><circle cx={x} cy={y} r={4.5} fill="#0a84ff" stroke="white" strokeWidth={1.5} /></g>; })()}
                {w.layer > 0 && (fr && (fr.layer < w.layer || fr.descend && fr.layer === w.layer)) && (() => {
                  const [x1, y1] = at(w.layer, w.best), [x2, y2] = at(w.layer - 1, w.best);
                  return <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="#0a84ff" strokeWidth={1.6} strokeDasharray="4 3" opacity={0.85} style={{ animation: "fade-in 0.5s ease both" }} />;
                })()}
                {w.layer === m.layers.length - 1 && (() => { const [x, y] = at(w.layer, res.hnsw.entry); return <text x={x + 12} y={y - 12} fontSize={10.5} fontWeight={700} fill="#4338ca" stroke="white" strokeWidth={3.5} paintOrder="stroke" strokeLinejoin="round">entry point</text>; })()}
              </g>
            );
          })}
          {(() => { const [x, y] = P(fr?.layer ?? layers - 1, res.q_xy[0], res.q_xy[1]); return <QueryMark x={x} y={y} />; })()}
          {fr?.final && <Ranked rows={res.hnsw.top} px={(r) => at(0, r.i)[0]} py={(r) => at(0, r.i)[1]} />}
        </svg>
      </div>
      <Player f={f} count={frames.length} caption={fr?.say} />
    </div>
  );
}

// ------------------------------------------------------------------ PQ
function PqViz({ info, res }: { info: IndexInfo; res: IndexSearch }) {
  const f = useFrames(3, () => 1800, res.query);
  const parts = info.pq.example_parts, dec = info.pq.example_decoded;
  const max = Math.max(...parts.flat().map(Math.abs)) || 1;
  const exact1 = res.pq.top[0]?.exact ?? 0;
  const captions = [
    <>Storing: split each 384-number vector into {info.pq.subvectors} pieces of 48. For each piece, k-means learned {info.pq.codes} typical shapes (a codebook).</>,
    <>Each piece is replaced by the <b>id</b> of its closest shape: 1 byte. The chunk is now {info.pq.bytes_per_vector} bytes instead of {fmtN(info.pq.float_bytes)} ({Math.round(info.pq.float_bytes / info.pq.bytes_per_vector)}× smaller). Grey = the original piece, colour = what the code remembers.</>,
    <>Searching: per query, compute one table of {info.pq.subvectors} × {info.pq.codes} piece scores. A chunk's score is then just {info.pq.subvectors} table look-ups added up. Approximate: recall@{res.k} = <b>{res.pq.recall}</b>, so real systems re-rank the PQ shortlist with full vectors.</>,
  ];
  return (
    <div>
      <div className="rounded-2xl card p-3 ring-1 ring-stone-200">
        <div className="mb-2 text-2xs text-stone-500">Example: <b className="text-stone-700">{info.example.title}</b></div>
        <div className="grid grid-cols-8 gap-1.5">
          {parts.map((p, s) => (
            <div key={s} className="rounded-lg card p-1 ring-1 ring-stone-200">
              <svg viewBox="0 0 48 40" className="block h-10 w-full">
                <line x1={0} x2={48} y1={20} y2={20} stroke="#e7e5e4" strokeWidth={0.5} />
                {p.map((v, k) => <rect key={k} x={k} y={v >= 0 ? 20 - (v / max) * 19 : 20} width={0.8} height={Math.abs(v / max) * 19} fill="#a8a29e" />)}
                {f.i >= 1 && dec[s].map((v, k) => <rect key={`d${k}`} x={k + 0.2} y={v >= 0 ? 20 - (v / max) * 19 : 20} width={0.5} height={Math.abs(v / max) * 19} fill={clusterColor(s * 7)} opacity={0.85} style={{ animation: `fade-in 0.5s ease ${s * 70}ms both` }} />)}
              </svg>
              <div className="text-center font-mono text-2xs text-stone-500">{s * 48}–{s * 48 + 47}</div>
            </div>
          ))}
        </div>
        <div className="my-2 text-center text-stone-300">{f.i >= 1 ? "↓ nearest codebook shape" : ""}</div>
        <div className="grid grid-cols-8 gap-1.5">
          {info.pq.example_codes.map((c, s) => (
            <div key={s} className={`rounded-lg py-1.5 text-center font-mono text-small font-bold text-white shadow-sm transition-all duration-500 ${f.i >= 1 ? "opacity-100" : "opacity-0"}`}
              style={{ background: clusterColor(s * 7), transitionDelay: `${s * 70}ms` }}>{c}</div>
          ))}
        </div>
        {f.i >= 2 && (
          <div className="mt-3 rounded-xl card p-2.5 text-xs ring-1 ring-stone-200 animate-fade-up">
            <div className="mb-1 text-2xs text-stone-500">Top-1 for this query: codes {res.pq.top1_codes.join(" · ")} → table look-ups</div>
            <div className="flex flex-wrap items-center gap-1 font-mono text-xs">
              {res.pq.top1_parts.map((v, s) => <span key={s} className="rounded-md px-1.5 py-0.5 text-white" style={{ background: clusterColor(s * 7), animation: `pop 0.35s ease ${s * 80}ms both` }}>{v.toFixed(3)}</span>)}
              <span className="text-stone-500">=</span><b>{res.pq.top[0]?.score.toFixed(3)}</b>
              <span className="text-stone-500">(exact cosine {exact1.toFixed(3)})</span>
            </div>
          </div>
        )}
      </div>
      <Player f={f} count={3} caption={captions[f.i]} />
    </div>
  );
}

// ------------------------------------------------------------------ TF-IDF / BM25 (inverted index)
const TERM_COLORS = ["#0a84ff", "#ff9f0a", "#30d158", "#bf5af2", "#ff375f", "#64d2ff", "#ffd60a", "#ac8e68", "#5e5ce6", "#ff6482"];

function InvertedViz({ res, mode, persona }: { res: IndexSearch; mode: "tfidf" | "bm25"; persona: string }) {
  const [term, setTerm] = useState<string | null>(null);
  const post = useData(() => (term ? api.data.index.term(term, persona) : Promise.resolve(null)), `${term}|${persona}`);
  const terms = mode === "bm25" ? res.bm25.terms : res.tfidf.terms;
  const color = (t: string) => TERM_COLORS[res.tokens.indexOf(t) % TERM_COLORS.length] ?? "#8e8e93";
  const rows = mode === "bm25"
    ? res.bm25.top.map((r) => ({ r, parts: r.parts.map((p) => ({ term: p.term, v: p.score, tf: p.tf })) }))
    : res.tfidf.top.map((r) => ({ r, parts: Object.entries(r.parts).map(([t, v]) => ({ term: t, v, tf: undefined as number | undefined })) }));
  const max = Math.max(1e-9, ...rows.map((x) => x.parts.reduce((s, p) => s + p.v, 0)));
  const maxDf = Math.max(1, ...terms.map((t) => t.df));
  const top = mode === "bm25" ? res.bm25.top[0] : undefined;
  const firstPart = top?.parts.filter((p) => p.tf > 0).sort((x, y) => y.score - x.score)[0];   // the word that adds the most
  return (
    <div className="grid gap-3 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)]">
      <Card title="1 · Look up each query word in the inverted index" sub={`term → postings (the chunks that contain it). Only these ${fmtN(mode === "bm25" ? res.bm25.compared : res.tfidf.compared)} chunks are scored; the rest are never touched. Click a word to see its postings.`}>
        <div className="space-y-1">
          {terms.map((t, n) => (
            <button key={t.term} type="button" onClick={() => setTerm(term === t.term ? null : t.term)}
              className={`grid w-full grid-cols-[6.5rem_1fr_auto] items-center gap-2 rounded-lg px-1.5 py-1 text-left transition ${term === t.term ? "bg-sky-50 ring-1 ring-sky-200" : "hover:bg-stone-50"}`}
              style={{ animation: `fade-up 0.4s var(--ease-spring) ${n * 60}ms both` }}>
              <span className="truncate rounded-md px-1.5 py-0.5 font-mono text-xs font-semibold text-white" style={{ background: color(t.term) }}>{t.term}</span>
              <div className="h-2 overflow-hidden rounded-full bg-black/5"><div className="h-2 rounded-full" style={{ width: `${(t.df / maxDf) * 100}%`, background: color(t.term), opacity: 0.6, transition: "width 600ms" }} /></div>
              <span className="text-right font-mono text-2xs text-stone-500">df {fmtN(t.df)} · idf {t.idf.toFixed(2)}</span>
            </button>
          ))}
          {mode === "tfidf" && res.tfidf.missing.length > 0 && <div className="text-2xs text-stone-500">not in the vocabulary: {res.tfidf.missing.join(", ")}</div>}
        </div>
        <div className="mt-2 text-2xs text-stone-500">Common words (high df) get a low idf, so they barely count. Rare codes like <code>44ada</code> count a lot. Tokens keep codes like <code>80ccd(1b)</code> whole.</div>
        {term && (
          <div className="mt-2 rounded-xl card p-2 ring-1 ring-stone-200 animate-fade-up">
            <div className="mb-1 text-2xs font-semibold text-stone-600">postings of “{term}” · {post.data ? `${fmtN(post.data.df)} chunks` : "…"} (top 20 by TF-IDF weight)</div>
            <Loading error={post.error} loading={post.loading && !post.data} />
            <div className="max-h-56 space-y-0.5 overflow-y-auto">
              {post.data?.postings.map((p) => (
                <div key={p.i} className="flex items-center gap-2 text-2xs">
                  <span className="min-w-0 flex-1 truncate text-stone-700">{p.title}</span>
                  <span className="font-mono text-stone-500">tf {p.tf} · len {p.doc_len} · w {p.tfidf.toFixed(3)}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </Card>
      <Card title={`2 · Add up each word's contribution (${mode === "bm25" ? "BM25" : "TF-IDF cosine"})`} sub="One colour per query word; the bar is the chunk's total score.">
        <div className="space-y-1.5">
          {rows.map(({ r, parts }, n) => (
            <div key={r.i} style={{ animation: `fade-up 0.4s var(--ease-spring) ${n * 70}ms both` }}>
              <div className="flex items-center gap-1.5 text-xs">
                <span className="flex size-4 items-center justify-center rounded-full bg-rose-50 text-2xs font-bold text-rose-600">{r.rank}</span>
                <span className="min-w-0 flex-1 truncate font-medium text-stone-800">{r.title}</span>
                <span className="font-mono text-stone-600">{r.score.toFixed(3)}</span>
              </div>
              <div className="mt-0.5 flex h-3 overflow-hidden rounded-full bg-black/5">
                {parts.filter((p) => p.v > 0).map((p, k) => (
                  <div key={p.term} title={`${p.term}: ${p.v.toFixed(3)}${p.tf !== undefined ? ` (tf ${p.tf})` : ""}`} className="h-3"
                    style={{ width: `${(p.v / max) * 100}%`, background: color(p.term), animation: `grow-x 0.7s var(--ease-spring) ${n * 70 + k * 60}ms both`, transformOrigin: "left" }} />
                ))}
              </div>
            </div>
          ))}
          {!rows.length && <div className="text-xs text-stone-500">no chunk contains these words</div>}
        </div>
        {mode === "bm25" && top && firstPart && (
          <div className="mt-3 rounded-xl bg-slate-900 p-2.5 font-mono text-2xs leading-relaxed text-slate-100">
            <div className="text-slate-400"># “{firstPart.term}” (the biggest share) in #1 (tf {firstPart.tf}, length {top.doc_len}, avg length {res.bm25.avgdl})</div>
            idf × tf·(k1+1) / (tf + k1·(1 − b + b·len/avg))<br />
            = {res.bm25.terms.find((t) => t.term === firstPart.term)?.idf.toFixed(3)} × {firstPart.tf}·{(res.bm25.k1 + 1).toFixed(1)} / ({firstPart.tf} + {res.bm25.k1}·(1 − {res.bm25.b} + {res.bm25.b}·{top.doc_len}/{res.bm25.avgdl}))<br />
            = <b className="text-amber-300">{firstPart.score.toFixed(3)}</b>
            <div className="mt-1 text-slate-400"># tf saturates (the 10th mention adds little), and long chunks are penalised (b).</div>
          </div>
        )}
      </Card>
    </div>
  );
}

// ------------------------------------------------------------------ compare
function CompareViz({ res }: { res: IndexSearch }) {
  const exact = new Set(res.flat.top.map((r) => r.i));
  const rows: { id: IndexTab; label: string; ms: number; compared: number; recall: number | null; top: IndexRow[] }[] = [
    { id: "flat", label: "Flat (exact)", ms: res.flat.ms, compared: res.flat.compared, recall: 1, top: res.flat.top },
    { id: "ivf", label: `IVF (nprobe ${res.ivf.nprobe})`, ms: res.ivf.ms, compared: res.ivf.compared, recall: res.ivf.recall, top: res.ivf.top },
    { id: "hnsw", label: `HNSW mirror (ef ${res.hnsw.ef})`, ms: res.hnsw.ms, compared: res.hnsw.compared, recall: res.hnsw.recall, top: res.hnsw.top },
    { id: "hnsw", label: "HNSW in Chroma (the app)", ms: res.hnsw.chroma.ms, compared: NaN, recall: res.hnsw.chroma.recall, top: res.hnsw.chroma.top },
    { id: "pq", label: "PQ (8 bytes/vector)", ms: res.pq.ms, compared: res.pq.compared, recall: res.pq.recall, top: res.pq.top },
    { id: "tfidf", label: "TF-IDF (words)", ms: res.tfidf.ms, compared: res.tfidf.compared, recall: null, top: res.tfidf.top },
    { id: "bm25", label: "BM25 (words)", ms: res.bm25.ms, compared: res.bm25.compared, recall: null, top: res.bm25.top },
  ];
  return (
    <div className="space-y-2">
      <div className="overflow-x-auto rounded-2xl card ring-1 ring-stone-200">
        <table className="w-full text-xs">
          <thead><tr className="text-left text-2xs text-stone-500">{["index", "vectors / chunks scored", "time", `recall@${res.k} vs exact`, `top ${res.k} (● = also in exact top ${res.k})`].map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr></thead>
          <tbody>
            {rows.map((r, n) => (
              <tr key={r.label} className="border-t border-stone-200" style={{ animation: `fade-up 0.4s var(--ease-spring) ${n * 60}ms both` }}>
                <td className="px-3 py-1.5 font-medium text-stone-800">{r.label}</td>
                <td className="px-3 font-mono">{Number.isNaN(r.compared) ? "not exposed" : fmtN(r.compared)}</td>
                <td className="px-3 font-mono">{r.ms} ms</td>
                <td className="px-3">{r.recall === null ? <span className="text-2xs text-stone-500">different signal</span> : <span className={`rounded-full px-2 py-0.5 font-mono text-2xs ring-1 ${recallTone(r.recall)}`}>{r.recall.toFixed(2)}</span>}</td>
                <td className="px-3">
                  <div className="flex gap-1">{r.top.map((t) => <span key={t.i} title={t.title} className={`size-3 rounded-full ${exact.has(t.i) ? "bg-emerald-500" : "bg-stone-300"}`} />)}</div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="text-xs leading-relaxed text-stone-500">
        Times are for {fmtN(res.flat.compared)} vectors, where even exact search takes about a millisecond: at this size any index is fine. The work column is what grows: at millions of vectors, Flat scores all of them, while IVF and HNSW score a few thousand. Word indexes (TF-IDF, BM25) answer a different question (shared words, not meaning), so they are not measured against the dense ground truth; hybrid search fuses both.
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ "how it is stored" + code, per index
function Storage({ tab, info }: { tab: IndexTab; info: IndexInfo }) {
  return <div className="space-y-2"><OnDisk tab={tab} info={info} /><StorageCard tab={tab} info={info} /></div>;
}

/** Where this index lives: saved on disk (and by what), or rebuilt in memory at start. */
function OnDisk({ tab, info }: { tab: IndexTab; info: IndexInfo }) {
  const s = tab === "compare" ? null : info.storage?.[tab];
  if (!s) return null;
  return (
    <div className={`rounded-lg px-3 py-2 text-2xs ring-1 ${s.persisted ? "bg-emerald-50 text-emerald-900 ring-emerald-200" : "bg-sky-50 text-sky-900 ring-sky-200"}`}>
      <div className="font-semibold">{s.persisted ? "Saved on disk" : "Rebuilt in memory"}</div>
      <div className="mt-0.5 break-words font-mono text-2xs">{s.where}{s.bytes ? ` · ${fmtBytes(s.bytes)}` : ""}</div>
      <div className="text-2xs opacity-80">built by {s.by}{s.loaded_from_disk !== undefined && ` · this start: ${s.loaded_from_disk ? "loaded from disk" : "built now and saved"}`}</div>
    </div>
  );
}

function StorageCard({ tab, info }: { tab: IndexTab; info: IndexInfo }) {
  const ex = info.example;
  if (tab === "flat") return (
    <Card title="How it's stored" sub={`one ${fmtN(info.flat.shape[0])} × ${info.flat.shape[1]} ${info.flat.dtype} matrix · ${fmtBytes(info.flat.bytes)}`}>
      <div className="font-mono text-2xs text-stone-600">row {ex.i} = <span className="text-stone-800">{ex.id}</span><br />[{info.flat.example_row.join(", ")}, … 376 more]</div>
      <Code title="save">{`vectors = embed(chunks)            # (4912, 384), normalised\nnp.save("vectors.npy", vectors)`}</Code>
      <div className="h-2" />
      <Code title="search">{`scores = vectors @ embed_query(q)  # 4,912 dot products\ntop = np.argsort(-scores)[:k]`}</Code>
    </Card>
  );
  if (tab === "ivf") return (
    <Card title="How it's stored" sub={`${info.ivf.clusters} centroids + a cluster id per vector · ${fmtBytes(info.ivf.bytes)}`}>
      <div className="text-xs text-stone-600">The example chunk is in <span className="rounded px-1 font-semibold text-white" style={{ background: clusterColor(info.ivf.example.cluster) }}>cluster {info.ivf.example.cluster}</span> with {info.ivf.example.size} others, e.g.:</div>
      <ul className="my-1 list-disc pl-4 text-2xs text-stone-500">{info.ivf.example.members.slice(0, 4).map((m, n) => <li key={n} className="truncate">{m}</li>)}</ul>
      <div className="mb-2 flex h-8 items-end gap-px">{info.ivf.sizes.map((s, c) => <div key={c} title={`cluster ${c}: ${s}`} className="flex-1 rounded-t-sm" style={{ height: `${(s / Math.max(...info.ivf.sizes)) * 100}%`, background: clusterColor(c) }} />)}</div>
      <Code title="save">{`centroids, assign = kmeans(vectors, 64)\nlists = {c: ids[assign == c] for c in range(64)}`}</Code>
      <div className="h-2" />
      <Code title="search">{`near = argsort(-(centroids @ q))[:nprobe]\ncand = concat(lists[c] for c in near)\ntop = cand[argsort(-(vectors[cand] @ q))[:k]]`}</Code>
    </Card>
  );
  if (tab === "hnsw") return (
    <Card title="How it's stored" sub={<>Chroma (the app): <code>{info.hnsw.chroma.folder}</code></>}>
      <div className="mb-1.5 space-y-0.5 font-mono text-2xs">
        {info.hnsw.chroma.files.map((f) => <div key={f.name} className="flex justify-between"><span>{f.name}</span><span className="text-stone-500">{fmtBytes(f.bytes)}</span></div>)}
      </div>
      <div className="text-2xs text-stone-500">data_level0.bin = vectors + layer-0 links · link_lists.bin = upper-layer links · Chroma config: {Object.entries(info.hnsw.chroma.config).map(([k, v]) => `${k}=${v}`).join(", ")}</div>
      <div className="mt-2 text-xs text-stone-600">The example chunk's links in the mirror (top layer {info.hnsw.mirror.example_level}): {Object.entries(info.hnsw.mirror.example_links).map(([l, ns]) => `layer ${l}: ${ns.length}`).join(" · ")}</div>
      <div className="mt-1 rounded-lg bg-amber-50 px-2 py-1 text-2xs text-amber-900 ring-1 ring-amber-200">The drawing uses a mirror built with the same algorithm (M={info.hnsw.mirror.M}, ef_construction={info.hnsw.mirror.ef_construction}, {info.hnsw.mirror.build_seconds}s) because Chroma doesn't expose its graph. Its results are compared with Chroma's below the drawing.</div>
      <div className="h-2" />
      <Code title="save">{`level = floor(-ln(rand) * 1/ln(M))      # most nodes: layer 0 only\nfor each layer ≤ level: link to M diverse nearest neighbours`}</Code>
      <div className="h-2" />
      <Code title="search">{`node = entry_point\nfor layer in top..1: node = greedy_walk(q, node, layer)\nreturn best_first(q, node, layer=0, ef=50)[:k]`}</Code>
    </Card>
  );
  if (tab === "pq") return (
    <Card title="How it's stored" sub={`${info.pq.subvectors} codebooks × ${info.pq.codes} shapes + ${info.pq.bytes_per_vector} bytes per chunk · ${fmtBytes(info.pq.bytes)} total`}>
      <div className="font-mono text-2xs text-stone-600">{ex.id} → [{info.pq.example_codes.join(", ")}]</div>
      <Code title="save">{`books, codes = train_pq(vectors, 8, 256)   # codes: (4912, 8) uint8`}</Code>
      <div className="h-2" />
      <Code title="search">{`table = [books[s] @ q[s*48:(s+1)*48] for s in range(8)]   # 8 × 256\nscore[i] = sum(table[s][codes[i, s]] for s in range(8))`}</Code>
    </Card>
  );
  if (tab === "tfidf") return (
    <Card title="How it's stored" sub={`sparse matrix: ${fmtN(info.tfidf.vocabulary)} words × ${fmtN(info.n)} chunks, ${fmtN(info.tfidf.nonzeros)} non-zeros · ${fmtBytes(info.tfidf.bytes)}`}>
      <div className="text-2xs text-stone-500">Heaviest words of the example chunk:</div>
      <div className="my-1 flex flex-wrap gap-1">{info.tfidf.example_terms.map((t) => <span key={t.term} className="rounded-md bg-stone-100 px-1.5 py-0.5 font-mono text-2xs">{t.term} <b>{t.weight.toFixed(2)}</b></span>)}</div>
      <Code title="save">{`w[doc, term] = tf(term, doc) * log((1+N)/(1+df(term))) + …\nrows L2-normalised; stored column-wise = postings`}</Code>
      <div className="h-2" />
      <Code title="search">{`score = tfidf_matrix @ tfidf(query)        # cosine`}</Code>
    </Card>
  );
  if (tab === "bm25") return (
    <Card title="How it's stored" sub={`${fmtN(info.bm25.vocabulary)} words · per chunk: term counts + length (avg ${info.bm25.avgdl}) · k1=${info.bm25.k1}, b=${info.bm25.b}`}>
      <div className="text-2xs text-stone-500">Postings of “<b>{info.bm25.example_term.term}</b>” (df {info.bm25.example_term.df}, idf {info.bm25.example_term.idf}):</div>
      <div className="my-1 space-y-0.5">{info.bm25.example_term.postings.slice(0, 5).map((p) => <div key={p.i} className="flex justify-between gap-2 text-2xs"><span className="truncate">{p.title}</span><span className="shrink-0 font-mono text-stone-500">tf {p.tf} · len {p.doc_len}</span></div>)}</div>
      <Code title="save">{`bm25 = BM25Okapi([tokenize(c.text) for c in chunks])  # in memory`}</Code>
      <div className="h-2" />
      <Code title="search">{`scores = bm25.get_scores(tokenize(q))`}</Code>
    </Card>
  );
  return null;
}

// ------------------------------------------------------------------ the explorer
export function IndexExplorer({ initialQuery = EXAMPLE_QUESTIONS[0], initialTab = "hnsw", persona = "root", compact = false }: {
  initialQuery?: string; initialTab?: IndexTab; persona?: string; compact?: boolean;
}) {
  const [tab, setTab] = useState<IndexTab>(initialTab);
  const [input, setInput] = useState(initialQuery);
  const [query, setQuery] = useState(initialQuery);
  const [k, setK] = useState(5);
  const [nprobe, setNprobe] = useState(4);
  const [ef, setEf] = useState(50);
  const info = useData(() => api.data.index.info(persona), persona);
  const res = useData(() => api.data.index.search(query, { k, nprobe, ef, persona }), `${query}|${k}|${nprobe}|${ef}|${persona}`);
  const meta = INDEX_TABS.find((t) => t.id === tab)!;
  const r = res.data, i = info.data;
  const ready = r && i && r.query === query;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <form className="flex min-w-[18rem] flex-1 items-center rounded-lg card pl-3 ring-1 ring-stone-200 focus-within:ring-2 focus-within:ring-accent/40"
          onSubmit={(e) => { e.preventDefault(); if (input.trim()) setQuery(input.trim()); }}>
          <span className="text-xs text-stone-500">⌕</span>
          <input value={input} onChange={(e) => setInput(e.target.value)} className="min-w-0 flex-1 bg-transparent px-2 py-1.5 text-sm outline-none" placeholder="Ask the indexes a question…" />
          <button type="submit" className="btn-primary m-0.5 rounded-md px-3 py-1 text-xs">Search</button>
        </form>
        <label className="flex items-center gap-1 text-2xs text-stone-500">k
          <input type="number" min={1} max={20} value={k} onChange={(e) => setK(Math.max(1, Math.min(20, Number(e.target.value) || 5)))} className="w-12 rounded-lg bg-white px-1.5 py-1 text-xs ring-1 ring-black/10" />
        </label>
      </div>
      {!compact && (
        <div className="flex flex-wrap gap-1">
          {EXAMPLE_QUESTIONS.map((q) => (
            <button key={q} type="button" onClick={() => { setInput(q); setQuery(q); }}
              className={`max-w-[18rem] truncate rounded-full px-2.5 py-0.5 text-2xs ring-1 transition ${q === query ? "bg-accent text-white ring-accent" : "card text-stone-600 ring-stone-200 hover:bg-white"}`}>{q}</button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap gap-1 rounded-2xl bg-black/[0.04] p-1">
        {INDEX_TABS.map((t) => (
          <button key={t.id} type="button" onClick={() => setTab(t.id)}
            className={`rounded-xl px-3 py-1.5 text-left transition-all duration-300 ${tab === t.id ? "card shadow-sm ring-1 ring-stone-200" : "hover:bg-white"}`}>
            <div className={`text-small font-semibold ${tab === t.id ? "text-stone-900" : "text-stone-600"}`}>{t.label}</div>
            {t.kind && <div className="text-2xs text-stone-500">{t.kind}</div>}
          </button>
        ))}
      </div>
      <div className="text-small text-stone-600">{meta.line}</div>
      <Loading error={info.error || res.error} loading={!ready && (info.loading || res.loading)} />
      {!i && info.loading && <div className="text-2xs text-stone-500">The first time, the indexes are built from the 4,912 vectors (about 20 s once; they are then saved in data/app and load in a moment).</div>}
      {ready && (
        <div key={`${tab}`} className="animate-fade-in">
          {tab === "compare" ? <CompareViz res={r} /> : tab === "tfidf" || tab === "bm25" ? (
            <div className="space-y-3">
              <Stats items={[["chunks scored", fmtN(r[tab].compared)], ["time", `${r[tab].ms} ms`], ["query words", r.tokens.join(" · ") || "—"], ["vocabulary", fmtN(i.tfidf.vocabulary)]]} />
              <InvertedViz res={r} mode={tab} persona={persona} />
              <div className="grid gap-3 lg:grid-cols-2"><Storage tab={tab} info={i} /><Results rows={r[tab].top} /></div>
            </div>
          ) : (
            <div className={`grid gap-3 ${compact ? "" : "xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]"}`}>
              <div className="min-w-0 space-y-2">
                {tab === "ivf" && (
                  <label className="flex items-center gap-2 text-xs text-stone-600">nprobe (clusters searched)
                    <input type="range" min={1} max={16} value={nprobe} onChange={(e) => setNprobe(Number(e.target.value))} className="w-40 accent-accent" /><b className="font-mono">{nprobe}</b>
                  </label>
                )}
                {tab === "hnsw" && (
                  <label className="flex items-center gap-2 text-xs text-stone-600">ef (candidates kept on layer 0)
                    <input type="range" min={5} max={200} step={5} value={ef} onChange={(e) => setEf(Number(e.target.value))} className="w-40 accent-accent" /><b className="font-mono">{ef}</b>
                  </label>
                )}
                {tab === "flat" && <FlatViz info={i} res={r} />}
                {tab === "ivf" && <IvfViz info={i} res={r} />}
                {tab === "hnsw" && <HnswViz info={i} res={r} />}
                {tab === "pq" && <PqViz info={i} res={r} />}
                <div className="text-2xs text-stone-500">{tab !== "pq" && <>{i.map.note} The query (◆) is drawn at the centre of its 5 exact nearest chunks.</>}</div>
              </div>
              <div className="min-w-0 space-y-3">
                <Stats items={[
                  ["compared", fmtN(r[tab].compared)],
                  ["time", `${r[tab].ms} ms`],
                  ...(tab === "flat" ? [] : [[`recall@${r.k}`, r[tab as "ivf"].recall.toFixed(2), recallTone(r[tab as "ivf"].recall)] as [string, ReactNode, string]]),
                  ...(tab === "hnsw" ? [["Chroma recall", r.hnsw.chroma.recall.toFixed(2), recallTone(r.hnsw.chroma.recall)] as [string, ReactNode, string]] : []),
                ]} />
                <Results rows={r[tab].top} />
                <Storage tab={tab} info={i} />
              </div>
            </div>
          )}
        </div>
      )}
      {ready && <div className="text-2xs text-stone-500">Search shown without access filters (the raw index). Chunks the persona “{persona}” may not see are shown as 🔒. Query embedding: {i.model}.</div>}
    </div>
  );
}
