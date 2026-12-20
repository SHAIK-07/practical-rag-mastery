// Golden metrics, drawn as a map: what this run produced (left) vs what the golden set holds (right).
// Each metric pill in the middle draws links to the boxes it compares, lights up the chunks it counts, and shows its
// formula with this run's real numbers. Inspired by the "RAG evaluation map" in the user's revision notes.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { GoldenMetrics, RankedChunk } from "../../types";
import { CountUp } from "../guide/common";
import { AccessBadge, useApp } from "../ui";

type Box = "q" | "ret" | "ans" | "gq" | "rel" | "ref";
type Rows = "relevant" | "first" | "gain" | "file" | "none";
type Ctx = {
  m: GoldenMetrics; k: number; ranked: RankedChunk[]; found: number; total: number; first: number | null; depth: number;
  dcg: number; idcg: number; gains: { rank: number; gain: number }[];
};
type Metric = {
  id: string; label: string; group: "r" | "g"; needs: "golden" | "live" | "judge"; links: Box[]; rows: Rows;
  value?: (c: Ctx) => number | null; show?: (c: Ctx) => string;
  formula: (c: Ctx) => string[]; how: string[]; low: string[]; watch: (c: Ctx) => string;
};

const LEFT: Box[] = ["q", "ret", "ans"];
const f3 = (n: number) => n.toFixed(3);
const COLOR = { r: "#0a84ff", g: "#8b5cf6" };

const METRICS: Metric[] = [
  {
    id: "hit", label: "Hit@k", group: "r", needs: "golden", links: ["ret", "rel"], rows: "relevant",
    value: (c) => (c.found ? 1 : 0), show: (c) => (c.found ? "1" : "0"),
    formula: (c) => [`Hit@${c.k} = 1 if any of the top ${c.k} is a labelled relevant chunk`, `${c.found} relevant in the top ${c.k} → ${c.found ? 1 : 0}`],
    how: ["Take the top k retrieved chunks.", "Is at least one of them in the golden list of relevant chunks?", "Averaged over questions it is the share of questions that got anything useful."],
    low: ["Nothing relevant came back: check the evidence file is chunked and visible to this persona (Data → Files).",
      "Hybrid search: BM25 catches exact codes like 44ADA or 80CCD(1B) that vectors blur.", "A bigger candidate pool or k."],
    watch: () => "Says nothing about how many or how high: a hit at rank k counts the same as rank 1.",
  },
  {
    id: "precision", label: "Precision@k", group: "r", needs: "golden", links: ["ret", "rel"], rows: "relevant",
    value: (c) => c.found / c.k, show: (c) => f3(c.found / c.k),
    formula: (c) => [`Precision@${c.k} = relevant chunks in the top ${c.k} ÷ ${c.k}`, `= ${c.found} ÷ ${c.k} = ${f3(c.found / c.k)}`],
    how: ["Run the question, take the top k chunks.", "Count how many are in the golden list of relevant chunks.", "Divide by k. Order inside the top k is ignored."],
    low: ["Off-topic chunks in the top k: add the cross-encoder reranker and send fewer chunks.",
      "Drop stale pages (freshness filter) and the wrong Act (self-query filter).", "A smaller k raises precision but can cost recall."],
    watch: (c) => `Capped by the labels: with ${c.total} relevant chunk${c.total === 1 ? "" : "s"} labelled, the best Precision@${c.k} here is ${Math.min(c.total, c.k)} ÷ ${c.k} = ${f3(Math.min(c.total, c.k) / c.k)}.`,
  },
  {
    id: "recall", label: "Recall@k", group: "r", needs: "golden", links: ["ret", "rel"], rows: "relevant",
    value: (c) => (c.total ? c.found / c.total : 0), show: (c) => f3(c.total ? c.found / c.total : 0),
    formula: (c) => [`Recall@${c.k} = relevant chunks found in the top ${c.k} ÷ all relevant chunks labelled`, `= ${c.found} ÷ ${c.total} = ${f3(c.total ? c.found / c.total : 0)}`],
    how: ["Count the labelled relevant chunks that made it into the top k.", "Divide by how many relevant chunks the golden labels list for this question."],
    low: ["Look at the grey (missed) chunks on the right: was the fact split by chunking, worded differently, or filtered out?",
      "Query rewriting (multi-query, HyDE), hybrid search and a bigger pool raise recall.", "Rerank a bigger pool, then cut to k."],
    watch: () => "Only as good as the labels: a relevant chunk nobody labelled can never count.",
  },
  {
    id: "mrr", label: "MRR", group: "r", needs: "golden", links: ["ret", "rel"], rows: "first",
    value: (c) => (c.first ? 1 / c.first : 0), show: (c) => f3(c.first ? 1 / c.first : 0),
    formula: (c) => [`MRR = 1 ÷ rank of the first relevant chunk (looking at the first ${c.depth})`,
    c.first ? `first relevant chunk at rank ${c.first} → 1 ÷ ${c.first} = ${f3(1 / c.first)}` : `no relevant chunk in the first ${c.depth} → 0`],
    how: ["Walk down the ranking until the first relevant chunk.", "Score 1 ÷ its rank: rank 1 → 1, rank 2 → 0.5, rank 3 → 0.33.", "Averaged over questions: the mean reciprocal rank."],
    low: ["The right chunk is found but too low: add the cross-encoder reranker (notebook 06: MRR 0.449 → 0.61 at k=6).",
      "Demote stale pages with the freshness penalty.", "Then edge ordering puts the best chunk where the LLM reads it."],
    watch: () => "Only the first relevant chunk counts: fine for one-fact questions, weak for questions that need several chunks.",
  },
  {
    id: "ndcg", label: "NDCG@k", group: "r", needs: "golden", links: ["ret", "rel"], rows: "gain",
    value: (c) => (c.idcg ? c.dcg / c.idcg : 0), show: (c) => f3(c.idcg ? c.dcg / c.idcg : 0),
    formula: (c) => [
      `DCG = Σ 1/log2(rank + 1) over relevant ranks = ${c.gains.length ? c.gains.map((g) => g.gain.toFixed(3)).join(" + ") : "0"} = ${f3(c.dcg)}`,
      `IDCG = the best possible: ${Math.min(c.total, c.k)} relevant at the top = ${f3(c.idcg)}`,
      `NDCG@${c.k} = ${f3(c.dcg)} ÷ ${f3(c.idcg)} = ${f3(c.idcg ? c.dcg / c.idcg : 0)}`],
    how: ["Each relevant chunk earns 1/log2(rank + 1): rank 1 → 1.0, rank 2 → 0.63, rank 3 → 0.5.", "Add them up (DCG).",
      "Divide by the best possible score (IDCG), so 1.0 means a perfect order."],
    low: ["Relevant chunks are there but late: rerank.", "Near-copies crowd the top: MMR or dedupe (the ITR-2 help pages exist twice, see Data → Hashes)."],
    watch: () => "Relevance here is yes/no. Graded labels (perfect / partly useful) would let NDCG reward the best chunk more.",
  },
  {
    id: "evidence", label: "Evidence@k", group: "r", needs: "golden", links: ["ret", "ref"], rows: "none",
    value: (c) => (c.m.metrics?.evidence ? 1 : 0), show: (c) => (c.m.metrics?.evidence ? "yes" : "no"),
    formula: (c) => [`Is the golden evidence quote inside the text of the top ${c.k}?`, `"${(c.m.evidence ?? "").slice(0, 110)}${(c.m.evidence ?? "").length > 110 ? "…" : ""}" → ${c.m.metrics?.evidence ? "found" : "not found"}`],
    how: ["Join the text of the top k chunks.", "Look for the exact evidence sentence from the golden set (spaces and case ignored). Notebook 03's main metric."],
    low: ["The quote may be split across two chunks: check the chunk boundaries (notebook 02).", "Otherwise the same fixes as recall."],
    watch: () => "Strict: the same fact in other words does not count.",
  },
  {
    id: "source", label: "Source@k", group: "r", needs: "golden", links: ["ret", "ref"], rows: "file",
    value: (c) => (c.m.metrics?.source ? 1 : 0), show: (c) => (c.m.metrics?.source ? "yes" : "no"),
    formula: (c) => {
      const ranks = c.ranked.filter((r) => r.from_evidence_file).map((r) => r.rank);
      return [`Does a top-${c.k} chunk come from the golden evidence file?`, `${c.m.evidence_path} → ${ranks.length ? `ranks ${ranks.join(", ")}` : "none"}`];
    },
    how: ["List the files the top k chunks come from.", "Is the golden evidence file among them?"],
    low: ["The right document is not found at all: is it indexed and visible to this persona (Data → Files)?", "Metadata filters (Act, year) may be too strict."],
    watch: () => "Lenient: the right file can still give the wrong chunk.",
  },
  {
    id: "citations", label: "Citation check", group: "g", needs: "live", links: ["ans", "ret"], rows: "none",
    value: (c) => (c.m.citation_check ? (c.m.citation_check.invalid.length ? 0 : 1) : null),
    show: (c) => (c.m.citation_check ? (c.m.citation_check.invalid.length ? `${c.m.citation_check.invalid.length} invalid` : "valid") : "—"),
    formula: (c) => (c.m.citation_check
      ? [`[n] markers in the answer: ${c.m.citation_check.used.length ? c.m.citation_check.used.join(", ") : "none"}`,
      `chunks sent: ${c.m.citation_check.sent} · invalid: ${c.m.citation_check.invalid.length ? c.m.citation_check.invalid.join(", ") : "none"}`]
      : ["No LLM answer in this run: link the LLM answer block to measure it."]),
    how: ["Find every [n] in the answer.", "Each n must point to one of the chunks that were sent. No golden data needed, so it can run on live traffic."],
    low: ["Invalid numbers mean the model invented a source: tighten the prompt, send fewer chunks."],
    watch: () => "Checks the numbers, not that the cited chunk supports the sentence: that is faithfulness.",
  },
  {
    id: "faithfulness", label: "Faithfulness", group: "g", needs: "judge", links: ["ans", "ret"], rows: "none",
    formula: () => ["claims in the answer supported by the retrieved chunks ÷ all claims in the answer"],
    how: ["An LLM splits the answer into claims.", "It checks each claim against the retrieved chunks.",
      "Not run here, to save the Gemini quota: notebook 06 measured it with RAGAS (Guide → lesson 06)."],
    low: ["Low: the generator adds facts the chunks don't hold. Ground the prompt, ask for citations, allow \"I don't know\"."],
    watch: () => "A faithful answer can still be wrong if the chunks are wrong: pair it with context recall.",
  },
  {
    id: "correctness", label: "Answer correctness", group: "g", needs: "judge", links: ["ans", "ref"], rows: "none",
    formula: () => ["0.75 × claim F1 vs the reference answer + 0.25 × semantic similarity (RAGAS)"],
    how: ["Split the answer and the reference into claims.", "True positives, extra claims and missing claims give an F1.",
      "Not run here: notebook 06's scorecard has it (LLM judge)."],
    low: ["Wrong facts → check faithfulness; missing facts → check recall (notebook 06's decision table)."],
    watch: () => "Tells you that an answer is wrong, not which half of the pipeline caused it.",
  },
];

function context(m: GoldenMetrics): Ctx {
  const ranked = m.ranked ?? [];
  const gains = ranked.filter((r) => r.relevant).map((r) => ({ rank: r.rank, gain: r.gain }));
  return {
    m, k: m.k, ranked, found: gains.length, total: m.metrics?.relevant_in_corpus ?? 0, first: m.metrics?.first_relevant_rank ?? null,
    depth: m.depth ?? m.k, dcg: gains.reduce((a, g) => a + g.gain, 0), idcg: (m.ideal_gains ?? []).reduce((a, g) => a + g, 0), gains,
  };
}

// ------------------------------------------------------------------ the map
export function MetricsMap({ m }: { m: GoldenMetrics }) {
  const { openGuidePage, openChunk } = useApp();
  const c = useMemo(() => context(m), [m]);
  const playable = useMemo(() => METRICS.filter((x) => x.needs !== "judge" && (x.id !== "citations" || m.citation_check)), [m]);
  const [sel, setSel] = useState(1);                 // precision first
  const [playing, setPlaying] = useState(false);
  const metric = METRICS[sel];
  const wrap = useRef<HTMLDivElement>(null);
  const refs = useRef<Record<string, HTMLElement | null>>({});
  const reg = (id: string) => (el: HTMLElement | null) => { refs.current[id] = el; };
  const [paths, setPaths] = useState<{ key: string; d: string; match?: boolean }[]>([]);
  const [size, setSize] = useState({ w: 0, h: 0 });

  useEffect(() => {
    if (!playing) return;
    const t = window.setInterval(() => setSel((i) => {
      const at = playable.findIndex((p) => p.id === METRICS[i].id);
      return METRICS.indexOf(playable[(at + 1) % playable.length]);
    }), 6500);
    return () => window.clearInterval(t);
  }, [playing, playable]);

  useLayoutEffect(() => {
    const host = wrap.current;
    if (!host) return;
    const compute = () => {
      const box = host.getBoundingClientRect();
      const pill = refs.current[`pill-${metric.id}`]?.getBoundingClientRect();
      if (!pill) return;
      const out: { key: string; d: string; match?: boolean }[] = [];
      const curve = (x1: number, y1: number, x2: number, y2: number) => {
        const mx = (x1 + x2) / 2;
        return `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`;
      };
      for (const b of metric.links) {
        const r = refs.current[b]?.getBoundingClientRect();
        if (!r) continue;
        const left = LEFT.includes(b);
        const y2 = r.top + Math.min(r.height / 2, 34) - box.top;
        out.push({
          key: `${metric.id}-${b}`, d: curve(left ? pill.left - box.left : pill.right - box.left, pill.top + pill.height / 2 - box.top,
            left ? r.right - box.left : r.left - box.left, y2)
        });
      }
      if (metric.rows === "relevant" || metric.rows === "first" || metric.rows === "gain") {
        for (const row of c.ranked.filter((r) => r.relevant && (metric.rows !== "first" || r.rank === c.first))) {
          const a = refs.current[`row-${row.id}`]?.getBoundingClientRect(), z = refs.current[`rel-${row.id}`]?.getBoundingClientRect();
          if (a && z) out.push({
            key: `${metric.id}-m-${row.id}`, match: true,
            d: curve(a.right - box.left, a.top + a.height / 2 - box.top, z.left - box.left, z.top + z.height / 2 - box.top)
          });
        }
      }
      setPaths(out);
      setSize({ w: host.scrollWidth, h: host.scrollHeight });
    };
    compute();
    const ro = new ResizeObserver(compute);
    ro.observe(host);
    return () => ro.disconnect();
  }, [metric, c]);

  if (m.unanswerable) return <Unanswerable m={m} />;
  const color = COLOR[metric.group];
  const lit = (r: RankedChunk) => (metric.rows === "relevant" || metric.rows === "gain" ? r.relevant
    : metric.rows === "first" ? r.rank === c.first : metric.rows === "file" ? r.from_evidence_file : false);
  const value = metric.value?.(c);
  const pick = (i: number) => { setPlaying(false); setSel(i); };
  const step = (d: number) => pick((sel + d + METRICS.length) % METRICS.length);

  return (
    <div className="space-y-3">
      {/* toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1">
          <div className="text-2xs font-semibold tracking-wide text-stone-500 uppercase">{m.id} · {m.eval_type} · top {c.k}{m.from_cache ? " · answer from the semantic cache" : ""}</div>
          <div className="truncate text-[15px] font-semibold tracking-tight text-stone-900">{m.question}</div>
        </div>
        <button type="button" onClick={() => step(-1)} className="rounded-full card px-3 py-1 text-xs text-stone-600 ring-1 ring-stone-200 hover:bg-white">◀ Prev</button>
        <button type="button" onClick={() => setPlaying(!playing)} className="btn-primary rounded-md px-3.5 py-1 text-xs font-semibold">{playing ? "⏸ Pause" : "▶ Play all"}</button>
        <button type="button" onClick={() => step(1)} className="rounded-full card px-3 py-1 text-xs text-stone-600 ring-1 ring-stone-200 hover:bg-white">Next ▶</button>
      </div>
      <div className="h-1 overflow-hidden rounded-full bg-black/5">
        {playing && <div key={sel} className="h-1 rounded-full bg-accent" style={{ animation: "mx-progress 6.5s linear both" }} />}
      </div>

      {/* the map: two columns and the metric pills between them */}
      <div ref={wrap} className="relative grid grid-cols-[minmax(0,1fr)_200px_minmax(0,1fr)] gap-x-10 gap-y-3">
        <svg className="pointer-events-none absolute inset-0 z-0" width={size.w} height={size.h} aria-hidden>
          {paths.map((p) => (
            <g key={p.key}>
              <path d={p.d} fill="none" stroke={color} strokeOpacity={p.match ? 0.35 : 0.9} strokeWidth={p.match ? 1.5 : 2.5} pathLength={100}
                strokeDasharray={100} style={{ strokeDashoffset: 100, animation: "draw 0.7s ease-out forwards" }} />
              {!p.match && (
                <>
                  <path d={p.d} fill="none" stroke={color} strokeOpacity={0.35} strokeWidth={6} strokeDasharray="3 12" className="board-flow" />
                  <circle r={4.5} fill={color} stroke="white" strokeWidth={1.5}><animateMotion dur="1.5s" repeatCount="indefinite" path={p.d} /></circle>
                </>
              )}
            </g>
          ))}
        </svg>

        <div className="relative z-10 text-center text-2xs font-bold tracking-widest text-stone-500">THIS RUN · pipeline</div>
        <div />
        <div className="relative z-10 text-center text-2xs font-bold tracking-widest text-stone-500">GOLDEN SET · labelled offline</div>

        {/* left column */}
        <div className="relative z-10 space-y-3">
          <Card id="q" reg={reg} on={metric.links.includes("q")} color={color} title="Query"><div className="text-xs text-stone-600">{m.question}</div></Card>
          <Card id="ret" reg={reg} on={metric.links.includes("ret")} color={color} title={`Retrieved · top ${c.k}`}
            sub={m.from_cache ? "the cached answer's sources" : "after fusion and post-processing"}>
            <ol className="space-y-1">
              {c.ranked.map((r) => (
                <li key={r.id} ref={reg(`row-${r.id}`)} title={r.id} onClick={() => openChunk(r.id)}
                  style={{ transitionDelay: `${(r.rank - 1) * 70}ms` }}
                  className={`flex cursor-pointer items-center gap-2 rounded-xl px-2 py-1 text-2xs ring-1 transition-all duration-300 ${lit(r)
                    ? "bg-emerald-50 ring-emerald-300" : metric.rows === "none" ? "card ring-stone-200" : "bg-white opacity-55 ring-stone-200"}`}>
                  <span className={`flex size-5 shrink-0 items-center justify-center rounded-full font-mono text-2xs font-bold ${r.relevant ? "bg-emerald-500 text-white" : "bg-stone-200 text-stone-600"}`}>{r.rank}</span>
                  <span className="min-w-0 flex-1 truncate text-stone-700">{r.title || r.file}{r.section ? ` · S${r.section}` : ""}</span>
                  {metric.rows === "gain" && r.relevant && <span className="font-mono text-2xs font-semibold text-emerald-700">+{r.gain.toFixed(2)}</span>}
                  <AccessBadge access={r.access} />
                </li>
              ))}
              {!c.ranked.length && <li className="text-xs text-stone-500">Nothing retrieved.</li>}
            </ol>
          </Card>
          <Card id="ans" reg={reg} on={metric.links.includes("ans")} color={color} title="Generated answer">
            <div className="line-clamp-4 text-xs text-stone-600">{m.answer?.replace(/[*#]/g, "") || "No LLM answer in this run (retrieval only)."}</div>
          </Card>
        </div>

        {/* metric pills */}
        <div className="relative z-10 flex flex-col gap-1.5 pt-1">
          {(["r", "g"] as const).map((g) => (
            <div key={g} className="space-y-1.5">
              <div className={`pt-1 text-center text-2xs font-bold tracking-widest ${g === "r" ? "text-accent" : "text-violet-600"}`}>{g === "r" ? "RETRIEVER" : "GENERATOR"}</div>
              {METRICS.filter((x) => x.group === g).map((x) => {
                const i = METRICS.indexOf(x), on = i === sel, v = x.value?.(c);
                return (
                  <button key={x.id} ref={reg(`pill-${x.id}`)} type="button" onClick={() => pick(i)}
                    className={`flex w-full items-center justify-between gap-2 rounded-full px-3 py-1.5 text-xs font-semibold ring-1 transition-all duration-300
                      ${on ? "scale-[1.04] text-white shadow-lg" : "bg-white text-stone-700 ring-black/10 hover:ring-black/20"} ${x.needs === "judge" && !on ? "opacity-60" : ""}`}
                    style={on ? { background: COLOR[x.group], boxShadow: `0 8px 20px -8px ${COLOR[x.group]}` } : undefined}>
                    <span>{x.label}</span>
                    <span className={`font-mono text-2xs ${on ? "text-white/90" : "text-stone-500"}`}>{x.needs === "judge" ? "LLM judge" : v === null || v === undefined ? "—" : x.show?.(c)}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </div>

        {/* right column */}
        <div className="relative z-10 space-y-3">
          <Card id="gq" reg={reg} on={metric.links.includes("gq")} color={color} title="Golden question"><div className="text-xs text-stone-600">{m.question}</div></Card>
          <Card id="rel" reg={reg} on={metric.links.includes("rel")} color={color} title={`Relevant chunks · ${c.total} labelled`}
            sub={m.labels ? (m.labels.fresh ? "from golden_labels.json" : "computed live: labels file is stale") : undefined}>
            <ol className="space-y-1">
              {(m.relevant ?? []).map((r) => {
                const inTop = r.found_at !== null && r.found_at <= c.k;
                return (
                  <li key={r.id} ref={reg(`rel-${r.id}`)} title={r.id} onClick={() => openChunk(r.id)}
                    className={`flex cursor-pointer items-center gap-2 rounded-xl px-2 py-1 text-2xs ring-1 transition-all duration-300 ${inTop && metric.rows !== "none" && metric.rows !== "file"
                      ? "bg-emerald-50 ring-emerald-300" : "card ring-stone-200"}`}>
                    <span className={`shrink-0 rounded-full px-1.5 py-px font-mono text-2xs font-semibold ${inTop ? "bg-emerald-500 text-white" : r.found_at ? "bg-amber-100 text-amber-800" : "bg-stone-200 text-stone-500"}`}>
                      {inTop ? `rank ${r.found_at}` : r.found_at ? `rank ${r.found_at}` : "missed"}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-stone-700">{r.title || r.file}{r.section ? ` · S${r.section}` : ""}</span>
                  </li>
                );
              })}
            </ol>
          </Card>
          <Card id="ref" reg={reg} on={metric.links.includes("ref")} color={color} title="Reference" sub={m.evidence_path}>
            <div className="space-y-1.5 text-xs">
              <div className="rounded-lg bg-amber-50/80 px-2 py-1 text-amber-900 ring-1 ring-amber-200"><span className="font-semibold">evidence:</span> “{m.evidence}”</div>
              <div className="line-clamp-3 text-stone-600"><span className="font-semibold text-stone-700">answer:</span> {m.reference_answer}</div>
            </div>
          </Card>
        </div>
      </div>

      {/* what the selected metric does, with this run's numbers */}
      <div key={metric.id} className="grid gap-3 rounded-3xl card p-4 ring-1 ring-stone-200 animate-fade-up md:grid-cols-[1.1fr_1fr]">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-lg font-semibold tracking-tight text-stone-900">{metric.label}</span>
            <Tag color={metric.group === "r" ? "bg-sky-50 text-sky-700 ring-sky-200" : "bg-violet-50 text-violet-700 ring-violet-200"}>{metric.group === "r" ? "Retriever" : "Generator"}</Tag>
            <Tag color="bg-stone-100 text-stone-600 ring-stone-200">{metric.needs === "golden" ? "needs golden labels · no LLM" : metric.needs === "live" ? "live: no golden data needed" : "needs an LLM judge"}</Tag>
            {value !== undefined && value !== null && (
              <span className="ml-auto font-mono text-2xl font-semibold" style={{ color }}>
                {/^\d/.test(metric.show?.(c) ?? "") ? <CountUp key={metric.id} value={value} ms={700} format={(n) => (metric.show?.(c) ?? "").includes(".") ? n.toFixed(3) : String(Math.round(n))} /> : metric.show?.(c)}
              </span>
            )}
          </div>
          <ol className="mt-2 list-decimal space-y-0.5 pl-5 text-small text-stone-600">{metric.how.map((h) => <li key={h}>{h}</li>)}</ol>
          <div className="mt-2 space-y-1 rounded-xl bg-[#152238] px-3 py-2 font-mono text-xs leading-relaxed text-[#e6edf8]">
            {metric.formula(c).map((line) => <div key={line}>{line}</div>)}
          </div>
          {metric.needs === "judge" && (
            <button type="button" onClick={() => openGuidePage("06_rag_evaluation")} className="mt-2 text-xs font-medium text-accent hover:underline">Open lesson 06 (RAGAS scorecard) ↗</button>
          )}
        </div>
        <div className="space-y-2">
          <div className="rounded-2xl bg-rose-50/80 px-3 py-2 ring-1 ring-rose-200">
            <div className="mb-0.5 text-2xs font-bold tracking-wide text-rose-700 uppercase">If it's low, check</div>
            <ul className="list-disc space-y-0.5 pl-4 text-xs text-rose-900/80">{metric.low.map((l) => <li key={l}>{l}</li>)}</ul>
          </div>
          <div className="text-xs text-stone-500"><b className="text-stone-600">Watch out:</b> {metric.watch(c)}</div>
          {m.labels && (
            <div className="text-2xs text-stone-500">Labels: {m.labels.source} · index {m.labels.index_version} · rule: {m.labels.rule ?? "evidence quote inside the chunk"}</div>
          )}
        </div>
      </div>
    </div>
  );
}

function Tag({ color, children }: { color: string; children: ReactNode }) {
  return <span className={`rounded-full px-2 py-px text-2xs font-semibold ring-1 ${color}`}>{children}</span>;
}

function Card({ id, reg, on, color, title, sub, children }: {
  id: Box; reg: (id: string) => (el: HTMLElement | null) => void; on: boolean; color: string; title: string; sub?: string; children: ReactNode;
}) {
  return (
    <div ref={reg(id)} className={`rounded-2xl card p-3 ring-1 transition-all duration-300 ${on ? "" : "opacity-70 ring-stone-200"}`}
      style={on ? { boxShadow: `0 0 0 2px ${color}, 0 12px 30px -14px ${color}` } : undefined}>
      <div className="mb-1.5 flex items-baseline gap-2">
        <span className="text-small font-semibold text-stone-800">{title}</span>
        {sub && <span className="truncate text-2xs text-stone-500">{sub}</span>}
      </div>
      {children}
    </div>
  );
}

function Unanswerable({ m }: { m: GoldenMetrics }) {
  const ok = m.refused;
  return (
    <div className="space-y-3 rounded-3xl card p-5 ring-1 ring-stone-200 animate-fade-up">
      <div className="text-2xs font-semibold tracking-wide text-stone-500 uppercase">{m.id} · no evidence in the corpus</div>
      <div className="text-[15px] font-semibold text-stone-900">{m.question}</div>
      <p className="text-sm text-stone-600">This golden question has no relevant chunks on purpose: the right behaviour is to refuse. Retrieval metrics don't apply; the check is whether the answer refused.</p>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="rounded-2xl bg-stone-50 p-3 text-xs"><b>Expected</b><div className="mt-1 text-stone-600">{m.reference_answer}</div></div>
        <div className={`rounded-2xl p-3 text-xs ring-1 ${m.answer ? (ok ? "bg-emerald-50 ring-emerald-200" : "bg-rose-50 ring-rose-200") : "bg-stone-50 ring-stone-200"}`}>
          <b>{m.answer ? (ok ? "✓ Refused" : "✗ Did not refuse") : "No LLM answer in this run"}</b>
          <div className="mt-1 line-clamp-4 text-stone-600">{m.answer?.replace(/[*#]/g, "")}</div>
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ compact card + modal
function Ring({ value, label, color }: { value: number; label: string; color: string }) {
  const [shown, setShown] = useState(false);
  useEffect(() => { const t = window.setTimeout(() => setShown(true), 60); return () => window.clearTimeout(t); }, []);
  const r = 17, len = 2 * Math.PI * r;
  return (
    <div className="flex flex-col items-center gap-0.5">
      <div className="relative size-11">
        <svg width={44} height={44} viewBox="0 0 44 44" className="-rotate-90">
          <circle cx={22} cy={22} r={r} fill="none" stroke="rgb(0 0 0 / 0.07)" strokeWidth={5} />
          <circle cx={22} cy={22} r={r} fill="none" stroke={color} strokeWidth={5} strokeLinecap="round" strokeDasharray={len}
            strokeDashoffset={shown ? len * (1 - Math.max(0, Math.min(1, value))) : len} style={{ transition: "stroke-dashoffset 1s cubic-bezier(0.22,1,0.36,1)" }} />
        </svg>
        <span className="absolute inset-0 flex items-center justify-center font-mono text-2xs font-semibold text-stone-800">
          <CountUp value={value} ms={900} format={(n) => n.toFixed(2)} />
        </span>
      </div>
      <div className="text-2xs font-medium text-stone-500">{label}</div>
    </div>
  );
}

export function MetricsCard({ m, onOpen }: { m: GoldenMetrics; onOpen: () => void }) {
  if (m.unanswerable)
    return (
      <div className="rounded-lg card p-3 text-xs ring-1 ring-stone-200">
        <b>{m.id}: refusal expected</b> · {m.answer ? (m.refused ? "✓ refused" : "✗ did not refuse") : "no LLM answer"}
        <button type="button" onClick={onOpen} className="ml-2 font-medium text-accent hover:underline">details</button>
      </div>
    );
  const c = context(m);
  return (
    <div className="space-y-2 rounded-lg card p-3 ring-1 ring-stone-200">
      <div className="flex items-center gap-2 text-xs">
        <span className="font-semibold text-stone-800">Golden {m.id}</span>
        <span className="text-stone-500">top {c.k} vs {c.total} labelled chunk{c.total === 1 ? "" : "s"}</span>
      </div>
      <div className="flex justify-between px-1">
        <Ring value={c.found / c.k} label={`P@${c.k}`} color="#0a6cf0" />
        <Ring value={c.total ? c.found / c.total : 0} label={`R@${c.k}`} color="#34c759" />
        <Ring value={c.first ? 1 / c.first : 0} label="MRR" color="#ff9f0a" />
        <Ring value={c.idcg ? c.dcg / c.idcg : 0} label={`NDCG@${c.k}`} color="#8b5cf6" />
      </div>
      <div className="flex gap-1" title="ranks 1..k: green = labelled relevant">
        {c.ranked.map((r) => (
          <span key={r.id} style={{ animationDelay: `${r.rank * 80}ms` }}
            className={`h-2 flex-1 rounded-full animate-pop ${r.relevant ? "bg-emerald-500" : "bg-black/10"}`} />
        ))}
      </div>
      <div className="flex items-center gap-2 text-2xs text-stone-500">
        <span>evidence {m.metrics?.evidence ? "✓" : "✗"} · source {m.metrics?.source ? "✓" : "✗"}</span>
        <button type="button" onClick={onOpen} className="ml-auto rounded-full bg-accent px-2.5 py-0.5 font-semibold text-white shadow-sm hover:brightness-110">Open metrics map ↗</button>
      </div>
    </div>
  );
}

export function MetricsModal({ m, onClose }: { m: GoldenMetrics; onClose: () => void }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-stone-900/25 p-4 animate-fade-in" onMouseDown={onClose}>
      <div className="glass-strong max-h-[92vh] w-full max-w-6xl overflow-y-auto rounded-3xl p-5 animate-pop" onMouseDown={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center gap-3">
          <div className="text-sm font-semibold text-stone-900">Metrics map</div>
          <span className="text-2xs text-stone-500">which part of the pipeline each metric compares with the golden set · click a metric or press Play</span>
          <button type="button" onClick={onClose} className="ml-auto flex size-7 items-center justify-center rounded-full bg-black/5 text-stone-500 hover:bg-black/10">✕</button>
        </div>
        <MetricsMap m={m} />
      </div>
    </div>,
    document.body,
  );
}
