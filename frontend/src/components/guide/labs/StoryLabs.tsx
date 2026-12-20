import { useEffect, useMemo, useState, type ReactNode } from "react";
import { LabCard, PillButton, Segmented, rupees, useInView, useLab, useStepper } from "../common";

/* ------------------------------------------------------------------ a small animated state-machine drawing */
type GNode = { id: string; label: string; x: number; y: number; tone?: "start" | "tool" | "stop" | "llm" };
type GEdge = { from: string; to: string; bend?: number; label?: string };

const TONE: Record<string, string> = { start: "#1d1d1f", tool: "#0f766e", stop: "#b91c1c", llm: "#7c3aed" };

function GraphSvg({ nodes, edges, path, step, width = 720, height = 280 }: {
  nodes: GNode[]; edges: GEdge[]; path: string[]; step: number; width?: number; height?: number;
}) {
  const at = Object.fromEntries(nodes.map((n) => [n.id, n]));
  const walked = new Set(path.slice(0, step + 1).map((id, i) => (i ? `${path[i - 1]}>${id}` : "")));
  const visited = new Set(path.slice(0, step + 1));
  const current = path[step];
  const d = (e: GEdge) => {
    const a = at[e.from], b = at[e.to];
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    const bend = e.bend ?? 0;
    const nx = -(b.y - a.y), ny = b.x - a.x, len = Math.hypot(nx, ny) || 1;
    return `M${a.x},${a.y} Q${mx + (nx / len) * bend},${my + (ny / len) * bend} ${b.x},${b.y}`;
  };
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="block w-full min-w-[600px]">
      <defs>
        <marker id="gs-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 z" fill="#c7c7cc" />
        </marker>
        <marker id="gs-arrow-on" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 z" fill="#0a84ff" />
        </marker>
      </defs>
      {edges.map((e) => {
        const on = walked.has(`${e.from}>${e.to}`);
        return (
          <g key={`${e.from}>${e.to}`}>
            <path d={d(e)} fill="none" stroke={on ? "#0a84ff" : "#d4d4d8"} strokeWidth={on ? 2.2 : 1.4}
              strokeDasharray={on ? "6 4" : undefined} className={on ? "board-flow" : ""}
              markerEnd={on ? "url(#gs-arrow-on)" : "url(#gs-arrow)"} style={{ transition: "stroke 400ms" }} />
          </g>
        );
      })}
      {nodes.map((n) => {
        const on = visited.has(n.id), cur = current === n.id;
        const w = Math.max(70, n.label.length * 7.2 + 22);
        return (
          <g key={n.id} style={{ transform: `translate(${n.x}px, ${n.y}px)` }}>
            {cur && <rect x={-w / 2 - 6} y={-21} width={w + 12} height={42} rx={21} fill="#0a84ff" fillOpacity={0.15} className="animate-pulse" />}
            <rect x={-w / 2} y={-15} width={w} height={30} rx={15} fill={on ? "white" : "#fafafa"}
              stroke={cur ? "#0a84ff" : on ? "#93c5fd" : "#e4e4e7"} strokeWidth={cur ? 2 : 1} style={{ transition: "all 400ms" }} />
            <text textAnchor="middle" y={4} fontSize={11.5} fontWeight={cur ? 650 : 500}
              fill={on ? TONE[n.tone ?? ""] ?? "#1d1d1f" : "#a1a1aa"} fontFamily="ui-monospace, SFMono-Regular, monospace">{n.label}</text>
          </g>
        );
      })}
    </svg>
  );
}

export function StepControls({ step, count, onStep, playing, onPlay }: { step: number; count: number; onStep: (n: number) => void; playing: boolean; onPlay: () => void }) {
  return (
    <div className="flex items-center gap-1.5">
      <PillButton onClick={onPlay}>{playing ? "❚❚" : step >= count - 1 ? "↺ Replay" : "▶ Play"}</PillButton>
      <div className="flex gap-1">
        {Array.from({ length: count }, (_, i) => (
          <button key={i} type="button" onClick={() => onStep(i)} aria-label={`step ${i + 1}`}
            className={`h-1.5 rounded-full transition-all duration-300 ${i === step ? "w-5 bg-accent" : i < step ? "w-1.5 bg-accent/50" : "w-1.5 bg-black/15"}`} />
        ))}
      </div>
    </div>
  );
}

/** Shared play/pause/replay behaviour for step-through labs. */
export function usePlayer(count: number, ms: number, seen: boolean) {
  const [playing, setPlaying] = useState(true);
  const s = useStepper(count, ms, seen && playing);
  useEffect(() => { if (s.step >= count - 1) setPlaying(false); }, [s.step, count]);
  const toggle = () => {
    if (playing) setPlaying(false);
    else { if (s.step >= count - 1) s.restart(); setPlaying(true); }
  };
  return { ...s, playing, toggle, jump: (n: number) => { setPlaying(false); s.setStep(n); }, reset: () => { s.restart(); setPlaying(true); } };
}

/* ------------------------------------------------------------------ 04 · query transformations fan-out */
type Fan = { label: string; calls: number; input: ReactNode; outs: { text: string; tag?: string }[]; then: string; note: ReactNode };

const FANS: Record<string, Fan> = {
  rewrite: {
    label: "Rewrite", calls: 1,
    input: <><span className="text-stone-500">history:</span> “I'm salaried with 18 lakh. Can I file ITR-1?”<br /><span className="text-stone-500">follow-up:</span> “And if I also have an 80,000 gain from equity mutual funds?”</>,
    outs: [{ text: "Can a salaried individual with an income of 18 lakh and an 80,000 gain from equity mutual funds file ITR-1 for AY 2026-27?", tag: "standalone question" }],
    then: "search the rewritten question",
    note: <>Real run: the raw follow-up retrieved the Act and a deductions page ❌; the rewrite found <code>individual__return-applicable-1.md</code> ✅. Not optional in a chat product.</>,
  },
  multi: {
    label: "Multi-query", calls: 1,
    input: "“Can I switch regimes every year?”",
    outs: [
      { text: "can salaried individual switch between old and new tax regime every year" },
      { text: "section 115BAC switch frequency…" },
      { text: "opt in and opt out rules…" },
    ],
    then: "search each one, fuse the rankings with RRF",
    note: "Different wordings hit different documents; RRF rewards chunks several of them agree on. Real outputs from notebook 04 (shortened as in the guide).",
  },
  hyde: {
    label: "HyDE", calls: 1,
    input: "“Can I switch regimes every year?”",
    outs: [{ text: "📄 a short, FAQ-style answer the LLM writes from memory (it may contain wrong facts, e.g. quote the 1961 Act)", tag: "hypothetical document" }],
    then: "embed the fake answer, not the question",
    note: "Questions and answers look different in vector space. A fake answer looks like the real FAQ we want, so it lands near it. It is only used for searching and never shown.",
  },
  stepback: {
    label: "Step-back", calls: 1,
    input: "“I earn 18 lakh and 80,000 LTCG. Can I use ITR-1?”",
    outs: [
      { text: "I earn 18 lakh and 80,000 LTCG. Can I use ITR-1?", tag: "original" },
      { text: "What are the eligibility criteria and restrictions for filing ITR-1 regarding income sources and capital gains?", tag: "step-back" },
    ],
    then: "search both, fuse",
    note: "The broad question finds the rule page; the specific one finds the detail. Real output from notebook 04.",
  },
  decompose: {
    label: "Decompose", calls: 1,
    input: "G04: salaried, 18 lakh, LTCG under 112A: can they file ITR-1?",
    outs: [
      { text: "What are the eligibility conditions to file ITR-1 for AY 2026-27?" },
      { text: "Is a salaried individual with total income of Rs. 18 lakh eligible?" },
      { text: "Does LTCG under section 112A disqualify an individual from ITR-1?" },
    ],
    then: "answer each hop, then combine",
    note: "Multi-hop questions need evidence from several places; one search rarely brings it all. Real sub-questions from notebook 04.",
  },
  selfquery: {
    label: "Self-query", calls: 1,
    input: "“What does the Income-tax Act, 2025 itself say about the standard deduction?”",
    outs: [
      { text: "standard deduction on salary", tag: "query" },
      { text: "{ act: ITA_2025, source_type: law }", tag: "metadata filter" },
    ],
    then: "filter first, then rank",
    note: <>Danger (real): the LLM invents filters nobody asked for, and a filter runs <b>before</b> ranking, so the right page can vanish. Guard: keep a filter only if the user's own words name it.</>,
  },
};

export function FanoutLab() {
  const [kind, setKind] = useState("multi");
  const [ref, seen] = useInView<HTMLDivElement>();
  const fan = FANS[kind];
  const rowH = 64, h = Math.max(1, fan.outs.length) * rowH;
  return (
    <LabCard title="One question in, better searches out" kind="sketch"
      caption="Each technique spends one LLM call before retrieval to turn the user's words into searches that match how the documents are written. The example wording is the real notebook 04 output."
      actions={<Segmented value={kind} onChange={setKind} options={Object.entries(FANS).map(([v, f]) => ({ value: v, label: f.label }))} />}>
      <div ref={ref} key={kind + String(seen)} className="overflow-x-auto">
        {seen && (
          <div className="grid min-w-[640px] grid-cols-[14rem_5rem_1fr] items-center">
            <div className="rounded-2xl bg-white p-3 text-small leading-snug shadow-sm ring-1 ring-black/10 animate-pop">
              <div className="mb-1 text-2xs font-semibold tracking-wide text-stone-500 uppercase">user asks</div>{fan.input}
            </div>
            <svg viewBox={`0 0 80 ${h}`} style={{ height: h }} className="w-full" preserveAspectRatio="none">
              {fan.outs.map((_, i) => {
                const y = rowH / 2 + i * rowH;
                return <path key={i} d={`M0,${h / 2} C40,${h / 2} 40,${y} 80,${y}`} fill="none" stroke="#d946ef" strokeOpacity={0.55} strokeWidth={1.6}
                  pathLength={1} strokeDasharray={1} style={{ strokeDashoffset: 1, animation: `draw 0.6s ease ${300 + i * 150}ms forwards` }} vectorEffect="non-scaling-stroke" />;
              })}
            </svg>
            <div className="space-y-2" style={{ minHeight: h }}>
              {fan.outs.map((o, i) => (
                <div key={i} className="flex min-h-14 items-center gap-2 rounded-2xl bg-fuchsia-50 p-2.5 text-small ring-1 ring-fuchsia-200 animate-fade-up"
                  style={{ animationDelay: `${700 + i * 160}ms` }}>
                  {o.tag && <span className="shrink-0 rounded-full bg-fuchsia-100 px-1.5 text-2xs font-semibold text-fuchsia-700">{o.tag}</span>}
                  <span className={o.text.startsWith("{") ? "font-mono text-xs" : ""}>{o.text}</span>
                </div>
              ))}
            </div>
          </div>
        )}
        {seen && (
          <div className="mt-3 flex flex-wrap items-center gap-2 animate-fade-up" style={{ animationDelay: `${900 + fan.outs.length * 160}ms` }}>
            <span className="rounded-full bg-accent px-3 py-1 text-xs font-medium text-white">→ {fan.then}</span>
            <span className="rounded-full bg-fuchsia-50 px-2 py-0.5 text-2xs font-semibold text-fuchsia-700 ring-1 ring-fuchsia-200">+{fan.calls} LLM call</span>
            <p className="basis-full text-xs text-stone-500">{fan.note}</p>
          </div>
        )}
      </div>
    </LabCard>
  );
}

/* ------------------------------------------------------------------ 05 · context assembly */
type Block = { id: number; kind: "act" | "faq" | "web"; label: string; size: number };
const BLOCKS: Block[] = [
  { id: 1, kind: "act", label: "S19 slice", size: 390 }, { id: 2, kind: "faq", label: "FAQ page", size: 395 },
  { id: 3, kind: "act", label: "S29 slice", size: 390 }, { id: 4, kind: "web", label: "slabs page", size: 300 },
  { id: 5, kind: "faq", label: "FAQ", size: 280 }, { id: 6, kind: "web", label: "manual", size: 350 },
  { id: 7, kind: "faq", label: "same FAQ, other page", size: 395 }, { id: 8, kind: "web", label: "help page", size: 340 },
  { id: 9, kind: "faq", label: "FAQ", size: 330 }, { id: 10, kind: "web", label: "manual", size: 360 },
];
const CTX_STEPS = [
  { name: "Retrieved", text: "10 chunks, best first. Height = tokens." },
  { name: "Dedupe", text: "The portal repeats the same FAQ on several pages: pairs with cosine > 0.95 are dropped (real: 10 → 9)." },
  { name: "Expand parent", text: "S29's slice is swapped for the whole section (real: 1,566 → 3,920 chars). S19 would be 12,895 chars, over the 1,200-token cap, so it stays a slice." },
  { name: "Compress", text: "Long FAQ pages keep only the sentences closest to the question (real: 1,578 → 1,238 chars). Free: embedding-based, no LLM call." },
  { name: "Token budget", text: "Add chunks best-first until 2,500 tokens (the Context preset). One that doesn't fit is skipped and the next tried." },
  { name: "Edge order", text: "LLMs read the start and end of a long prompt best, so the best chunk goes first and the second-best last: #1, #3, #5, #4, #2." },
];
const TONE_BG: Record<Block["kind"], string> = { act: "bg-indigo-400", faq: "bg-rose-400", web: "bg-sky-400" };

export function ContextLab() {
  const [ref, seen] = useInView<HTMLDivElement>();
  const p = usePlayer(CTX_STEPS.length, 2300, seen);
  const s = p.step;
  const view = useMemo(() => {
    let items = BLOCKS.map((b) => ({ ...b, gone: false, skipped: false, grew: false, shrank: false }));
    if (s >= 1) items = items.map((b) => (b.id === 7 ? { ...b, gone: true } : b));
    if (s >= 2) items = items.map((b) => (b.id === 3 ? { ...b, size: 980, grew: true } : b));
    if (s >= 3) items = items.map((b) => (b.id === 2 ? { ...b, size: 310, shrank: true } : b.id === 5 ? { ...b, size: 200, shrank: true } : b));
    if (s >= 4) {
      let used = 0;
      items = items.map((b) => {
        if (b.gone) return b;
        if (used + b.size <= 2500) { used += b.size; return b; }
        return { ...b, skipped: true };
      });
    }
    const live = items.filter((b) => !b.gone && !b.skipped);
    const order = s >= 5 ? [1, 3, 5, 4, 2] : live.map((b) => b.id);
    const used = live.reduce((a, b) => a + b.size, 0);
    return { items, order, used };
  }, [s]);
  const slot = 62, maxH = 150;
  const xOf = (b: (typeof view.items)[number]) => {
    const i = view.order.indexOf(b.id);
    if (i >= 0) return i * slot;
    const rest = view.items.filter((x) => !view.order.includes(x.id));
    return (view.order.length + rest.indexOf(b) + 0.3) * slot;
  };
  return (
    <LabCard title="Building the context: less, but better" kind="sketch"
      caption="The six steps of notebook 05's build_context. Each step's numbers in the text are real; block heights are a sketch."
      actions={<StepControls step={s} count={CTX_STEPS.length} onStep={p.jump} playing={p.playing} onPlay={p.toggle} />}>
      <div ref={ref}>
        <div className="mb-3 flex flex-wrap gap-1.5">
          {CTX_STEPS.map((st, i) => (
            <button key={st.name} type="button" onClick={() => p.jump(i)}
              className={`rounded-full px-2.5 py-0.5 text-2xs transition ${i === s ? "bg-stone-900 text-white" : i < s ? "bg-black/10 text-stone-700" : "bg-black/5 text-stone-500"}`}>{i + 1}. {st.name}</button>
          ))}
        </div>
        <div className="overflow-x-auto">
          <div className="relative min-w-[680px]" style={{ height: maxH + 48 }}>
            {s >= 5 && (
              <svg className="absolute inset-x-0 top-0 animate-fade-in" style={{ width: view.order.length * slot, height: 36 }} viewBox={`0 0 ${view.order.length * slot} 36`}>
                <path d={`M8,6 Q${(view.order.length * slot) / 2},62 ${view.order.length * slot - 8},6`} fill="none" stroke="#7c3aed" strokeWidth={2} strokeDasharray="4 3" />
                <text x={(view.order.length * slot) / 2} y={30} textAnchor="middle" fontSize={9.5} fill="#7c3aed">LLM attention: high at the edges, low in the middle</text>
              </svg>
            )}
            {view.items.map((b) => {
              const hpx = (Math.min(b.size, 1000) / 1000) * maxH;
              return (
                <div key={b.id} className="absolute bottom-6 flex w-[54px] flex-col items-center transition-all duration-[800ms] ease-[cubic-bezier(0.22,1,0.36,1)]"
                  style={{ left: xOf(b), opacity: b.gone ? 0 : b.skipped ? 0.35 : 1, transform: b.gone ? "translateY(20px) scale(0.8)" : "none" }}>
                  <span className={`mb-0.5 text-2xs font-mono transition-colors ${b.grew ? "text-emerald-600" : b.shrank ? "text-sky-600" : "text-stone-500"}`}>{b.size}</span>
                  <div className={`w-full rounded-md transition-all duration-[800ms] ${TONE_BG[b.kind]} ${b.gone ? "ring-2 ring-red-500" : ""} ${b.skipped ? "grayscale" : ""}`} style={{ height: hpx }} />
                  <span className="absolute -bottom-5 font-mono text-2xs font-semibold text-stone-700">#{b.id}</span>
                </div>
              );
            })}
          </div>
        </div>
        <div className="mt-6 grid gap-3 md:grid-cols-[1fr_15rem]">
          <p key={s} className="rounded-2xl card p-3 text-small text-stone-700 ring-1 ring-stone-200 animate-fade-up"><b>{CTX_STEPS[s].name}.</b> {CTX_STEPS[s].text}</p>
          <div className="rounded-2xl card p-3 text-xs ring-1 ring-stone-200">
            <div className="mb-1 flex justify-between"><span className="text-stone-500">tokens in the prompt</span><b className="font-mono">{view.used.toLocaleString("en-IN")}</b></div>
            <div className="h-2 overflow-hidden rounded-full bg-black/5"><div className="h-full rounded-full bg-violet-500 transition-all duration-700" style={{ width: `${Math.min(100, (view.used / 4000) * 100)}%` }} /></div>
            <div className="mt-1 text-2xs text-stone-500">{s >= 4 ? "budget 2,500 reached" : "no budget yet"}</div>
          </div>
        </div>
        <p className="mt-3 text-xs text-stone-500"><b className="text-stone-700">Real result over 12 questions:</b> 31,022 → 22,379 tokens (−28%), but evidence in context fell from 10/12 to 8/12. Context engineering is a trade-off: measure each knob.
          <span className="ml-2 text-stone-500"><span className="text-indigo-400">■</span> Act <span className="text-rose-400">■</span> FAQ <span className="text-sky-400">■</span> web page</span></p>
      </div>
    </LabCard>
  );
}

/* ------------------------------------------------------------------ 06 · retrieval metrics, interactive */
function Gauge({ value, label, formula }: { value: number; label: string; formula: string }) {
  const r = 30, c = Math.PI * r;
  return (
    <div className="flex flex-col items-center rounded-2xl card p-3 ring-1 ring-stone-200">
      <svg viewBox="0 0 80 46" className="w-24">
        <path d="M10,40 A30,30 0 0 1 70,40" fill="none" stroke="#e7e5e4" strokeWidth={7} strokeLinecap="round" />
        <path d="M10,40 A30,30 0 0 1 70,40" fill="none" stroke="url(#gauge)" strokeWidth={7} strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={c * (1 - value)} style={{ transition: "stroke-dashoffset 700ms cubic-bezier(0.22,1,0.36,1)" }} />
        <defs><linearGradient id="gauge"><stop offset="0%" stopColor="#5e5ce6" /><stop offset="100%" stopColor="#0a84ff" /></linearGradient></defs>
        <text x={40} y={39} textAnchor="middle" fontSize={13} fontWeight={700} fill="#1d1d1f">{value.toFixed(2)}</text>
      </svg>
      <div className="text-xs font-semibold">{label}</div>
      <div className="mt-0.5 text-center font-mono text-2xs text-stone-500">{formula}</div>
    </div>
  );
}

export function MetricsLab() {
  const [rel, setRel] = useState([false, true, false, true, false, false]);
  const [k, setK] = useState(6);
  const [total, setTotal] = useState(3);
  const marked = rel.filter(Boolean).length;
  const R = Math.max(total, marked, 1);
  const inK = rel.slice(0, k).filter(Boolean).length;
  const first = rel.slice(0, k).findIndex(Boolean);
  const dcg = rel.slice(0, k).reduce((a, r, i) => a + (r ? 1 / Math.log2(i + 2) : 0), 0);
  const idcg = Array.from({ length: Math.min(R, k) }, (_, i) => 1 / Math.log2(i + 2)).reduce((a, b) => a + b, 0);
  return (
    <LabCard title="Score a ranking yourself" kind="play"
      caption="Click the six retrieved slots to mark which ones hold the evidence. The four metrics notebook 06 computes from scratch update instantly; watch how each one rewards a different thing.">
      <div className="grid gap-4 lg:grid-cols-[1fr_1.2fr]">
        <div className="space-y-3">
          <div className="space-y-1.5">
            {rel.map((r, i) => (
              <button key={i} type="button" onClick={() => setRel(rel.map((x, j) => (j === i ? !x : x)))}
                className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-small ring-1 transition-all duration-300 active:scale-[0.99] ${i >= k ? "opacity-40" : ""} ${r ? "bg-emerald-50 ring-emerald-300" : "card ring-stone-200 hover:bg-white"}`}>
                <span className="w-5 font-mono text-stone-500">{i + 1}</span>
                <span className={`flex size-5 items-center justify-center rounded-full text-2xs transition-all ${r ? "scale-110 bg-emerald-500 text-white" : "bg-black/5 text-transparent"}`}>✓</span>
                <span className="text-stone-600">{r ? "relevant: holds the evidence" : "not relevant"}</span>
                {i === k - 1 && <span className="ml-auto text-2xs text-accent">← k</span>}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-3 text-xs text-stone-600">k <input type="range" min={1} max={6} value={k} onChange={(e) => setK(+e.target.value)} className="w-28 accent-accent" /><b>{k}</b></label>
          <label className="flex items-center gap-3 text-xs text-stone-600">relevant chunks that exist <input type="range" min={1} max={6} value={R} onChange={(e) => setTotal(+e.target.value)} className="w-28 accent-violet-500" /><b>{R}</b></label>
        </div>
        <div>
          <div className="grid grid-cols-2 gap-2.5">
            <Gauge value={inK / k} label="Precision@k" formula={`${inK} relevant / ${k} shown`} />
            <Gauge value={inK / R} label="Recall@k" formula={`${inK} found / ${R} that exist`} />
            <Gauge value={first >= 0 ? 1 / (first + 1) : 0} label="MRR" formula={first >= 0 ? `1 / rank of first hit (${first + 1})` : "no hit in top k → 0"} />
            <Gauge value={idcg ? dcg / idcg : 0} label="NDCG@k" formula="Σ rel/log₂(rank+1) ÷ ideal" />
          </div>
          <ul className="mt-3 space-y-1 text-xs text-stone-600">
            <li><b>Precision</b>: how much of the prompt is useful (noise costs tokens and confuses the model).</li>
            <li><b>Recall</b>: did we find all the evidence? Missing evidence = a wrong or partial answer.</li>
            <li><b>MRR</b>: only the first hit counts. Move a ✓ from slot 2 to slot 1 and it doubles.</li>
            <li><b>NDCG</b>: every hit counts, discounted by position. The best single score for “is the ranking good?”.</li>
          </ul>
        </div>
      </div>
    </LabCard>
  );
}

/* ------------------------------------------------------------------ 07 · agent router walk-through */
const AGENT_NODES: GNode[] = [
  { id: "START", label: "START", x: 50, y: 140, tone: "start" },
  { id: "router", label: "router", x: 165, y: 140, tone: "llm" },
  { id: "transform", label: "transform → retrieve", x: 345, y: 40 },
  { id: "generate", label: "context → generate", x: 545, y: 40, tone: "llm" },
  { id: "extract_tax", label: "extract_tax", x: 330, y: 140, tone: "llm" },
  { id: "ask_salary", label: "ask_salary ⏸", x: 480, y: 140 },
  { id: "compute_tax", label: "compute_tax", x: 545, y: 215, tone: "tool" },
  { id: "out_of_scope", label: "out_of_scope", x: 330, y: 245, tone: "stop" },
  { id: "END", label: "finalize → END", x: 660, y: 140, tone: "start" },
];
const AGENT_EDGES: GEdge[] = [
  { from: "START", to: "router" }, { from: "router", to: "transform", bend: -20 }, { from: "router", to: "extract_tax" },
  { from: "router", to: "out_of_scope", bend: 20 }, { from: "transform", to: "generate" }, { from: "generate", to: "END", bend: -15 },
  { from: "extract_tax", to: "ask_salary" }, { from: "ask_salary", to: "compute_tax" }, { from: "compute_tax", to: "END", bend: -10 },
  { from: "out_of_scope", to: "END", bend: 25 },
];

type Scene = { label: string; question: string; path: string[]; state: (tax: string) => [string, string][][]; say: string[] };
const SCENES: Record<string, Scene> = {
  kb: {
    label: "Knowledge question", question: "What is the due date to file ITR for AY 2026-27?",
    path: ["START", "router", "transform", "generate", "END"],
    state: () => [[["question", "What is the due date…"]], [["route", "knowledge_base"]], [["chunks", "6 retrieved, reranked"]], [["answer", "grounded, with [n] citations"]], [["turns", "+1 saved to the checkpoint"]]],
    say: ["A new turn starts.", "The router (1 LLM call, structured output) reads the question: it's about filing rules → knowledge_base.",
      "The normal RAG pipeline: transform, hybrid search, rerank.", "Context is built and Gemini writes a cited answer.", "The turn is saved to the session's SQLite checkpoint."],
  },
  tax: {
    label: "Tax calculation", question: "How much tax do I need to pay?",
    path: ["START", "router", "extract_tax", "ask_salary", "compute_tax", "END"],
    state: (tax) => [[["question", "How much tax do I need to pay?"]], [["route", "calculator"]], [["salary", "None (not in the question)"]],
    [["interrupt", "“What is your gross annual salary?”"], ["user replies", "14 lakh"]], [["salary", "14,00,000"], ["new regime tax", tax]], [["answer", `${tax} (new regime)`]]],
    say: ["A new turn starts.", "Arithmetic, not search → calculator.", "An LLM call extracts the numbers. Salary is missing.",
      "interrupt() pauses the graph and saves its state. The UI asks the user; Command(resume=…) continues exactly here.",
      "Pure Python with constants from the e-Filing page: no retrieval, no hallucinated maths.", "Done, with the regime comparison."],
  },
  oos: {
    label: "Out of scope", question: "Who won the cricket match yesterday?",
    path: ["START", "router", "out_of_scope", "END"],
    state: () => [[["question", "Who won the cricket match…"]], [["route", "out_of_scope"]], [["answer", "polite refusal, 0 chunks"]], [["llm_calls", "1 (just the router)"]]],
    say: ["A new turn starts.", "Not about Indian income tax → out_of_scope.", "No search at all: a fixed polite answer.", "One cheap call instead of a full pipeline."],
  },
};

export function AgentLab() {
  const [scene, setScene] = useState("tax");
  const [ref, seen] = useInView<HTMLDivElement>();
  const sc = SCENES[scene];
  const p = usePlayer(sc.path.length, 2100, seen);
  useEffect(() => { p.reset(); }, [scene]); // eslint-disable-line react-hooks/exhaustive-deps
  const { data } = useLab<{ new: { total_tax: number } }>("/api/lab/tax?salary=1400000&deductions=0");
  const tax = data ? rupees(data.new.total_tax) : "…";
  const rows = sc.state(tax).slice(0, p.step + 1).flat();
  return (
    <LabCard title="A router decides what kind of work a question needs" kind="sketch"
      caption="A walk through the Chat tab's LangGraph (node names are the real ones). The ₹ figure comes live from the real calculator."
      actions={<Segmented value={scene} onChange={setScene} options={Object.entries(SCENES).map(([v, s]) => ({ value: v, label: s.label }))} />}>
      <div ref={ref}>
        <div className="mb-3 flex items-center gap-3">
          <div className="rounded-2xl rounded-br-md bg-accent px-3 py-1.5 text-small text-white shadow-sm">{sc.question}</div>
          <div className="ml-auto"><StepControls step={p.step} count={sc.path.length} onStep={p.jump} playing={p.playing} onPlay={p.toggle} /></div>
        </div>
        <div className="grid gap-3 lg:grid-cols-[1fr_16rem]">
          <div className="overflow-x-auto rounded-2xl card ring-1 ring-stone-200">
            <GraphSvg nodes={AGENT_NODES} edges={AGENT_EDGES} path={sc.path} step={p.step} height={280} />
          </div>
          <div className="space-y-2">
            <div className="rounded-2xl bg-stone-900 p-3 font-mono text-2xs text-stone-200 shadow-inner">
              <div className="mb-1 text-2xs text-stone-500">state</div>
              {rows.map(([k, v], i) => (
                <div key={k + i} className="animate-fade-up"><span className="text-sky-300">{k}</span>: <span className="text-amber-200">{v}</span></div>
              ))}
            </div>
            <p key={`${scene}-${p.step}`} className="rounded-2xl card p-3 text-xs text-stone-700 ring-1 ring-stone-200 animate-fade-up">{sc.say[p.step]}</p>
          </div>
        </div>
      </div>
    </LabCard>
  );
}

/* ------------------------------------------------------------------ 08 · CRAG + Self-RAG loops */
const LOOP_NODES: GNode[] = [
  { id: "retrieve", label: "retrieve", x: 70, y: 120 },
  { id: "grade", label: "grade", x: 210, y: 120, tone: "llm" },
  { id: "crag_rewrite", label: "crag_rewrite", x: 210, y: 30, tone: "llm" },
  { id: "give_up", label: "give_up", x: 210, y: 215, tone: "stop" },
  { id: "generate", label: "generate", x: 370, y: 120, tone: "llm" },
  { id: "self_check", label: "self_check", x: 520, y: 120, tone: "llm" },
  { id: "END", label: "END", x: 650, y: 120, tone: "start" },
];
const LOOP_EDGES: GEdge[] = [
  { from: "retrieve", to: "grade" }, { from: "grade", to: "crag_rewrite" }, { from: "crag_rewrite", to: "retrieve", bend: 25 },
  { from: "grade", to: "give_up" }, { from: "grade", to: "generate" }, { from: "generate", to: "self_check" },
  { from: "self_check", to: "generate", bend: 30 }, { from: "self_check", to: "END" }, { from: "give_up", to: "END", bend: 60 },
];
type LoopScene = { label: string; question: string; path: string[]; grades: (boolean[] | null)[]; say: string[]; searches: number[] };
const LOOPS: Record<string, LoopScene> = {
  ok: {
    label: "Vague but answerable", question: "verify deadline?",
    path: ["retrieve", "grade", "generate", "self_check", "END"],
    grades: [null, [true, false, true, false, true, false], null, null, null], searches: [1, 1, 1, 1, 1],
    say: ["Hybrid search, top 6.", "The grader (LLM) checks each chunk: 3 of 6 are relevant, enough to answer.",
      "Generate from the 3 relevant chunks.", "Self-RAG: is every claim grounded in them? Does it answer the question? Both yes.",
      "Real answer: “7 days for ERI requests, 30 days for ITR …”, grounded in the retrieved FAQ."],
  },
  bad: {
    label: "Not in the corpus", question: "What is the 2025 US IRS 401(k) contribution limit?",
    path: ["retrieve", "grade", "crag_rewrite", "retrieve", "grade", "give_up", "END"],
    grades: [null, [false, false, false, false, false, false], null, null, [false, false, false, false, false, false], null, null], searches: [1, 1, 1, 2, 2, 2, 2],
    say: ["Hybrid search, top 6.", "0 of 6 relevant. Answering now would invite a hallucination.",
      "CRAG rewrites the query: “income tax India provident fund contribution limit section 80C 2025”.",
      "Search again (attempt 2 of MAX_SEARCHES = 2).", "Still 0 of 6.", "Out of attempts: the loop is bounded, so it gives up.",
      "“I don't have enough information…”: a correct refusal."],
  },
};

export function LoopsLab() {
  const [scene, setScene] = useState("bad");
  const [ref, seen] = useInView<HTMLDivElement>();
  const sc = LOOPS[scene];
  const p = usePlayer(sc.path.length, 2000, seen);
  useEffect(() => { p.reset(); }, [scene]); // eslint-disable-line react-hooks/exhaustive-deps
  const grades = sc.grades[p.step];
  return (
    <LabCard title="Graphs that check their own work" kind="sketch"
      caption="CRAG grades the retrieval and retries with a better query; Self-RAG grades the answer. Every loop has a hard stop. Both scenarios replay real traces from notebook 08."
      actions={<Segmented value={scene} onChange={setScene} options={Object.entries(LOOPS).map(([v, s]) => ({ value: v, label: s.label }))} />}>
      <div ref={ref}>
        <div className="mb-3 flex items-center gap-3">
          <div className="rounded-2xl rounded-br-md bg-accent px-3 py-1.5 text-small text-white shadow-sm">{sc.question}</div>
          <span className="rounded-full bg-black/5 px-2 py-0.5 font-mono text-2xs text-stone-600">searches {sc.searches[p.step]}/2</span>
          <div className="ml-auto"><StepControls step={p.step} count={sc.path.length} onStep={p.jump} playing={p.playing} onPlay={p.toggle} /></div>
        </div>
        <div className="overflow-x-auto rounded-2xl card ring-1 ring-stone-200">
          <GraphSvg nodes={LOOP_NODES} edges={LOOP_EDGES} path={sc.path} step={p.step} height={250} />
        </div>
        <div className="mt-3 grid gap-3 md:grid-cols-[1fr_auto]">
          <p key={`${scene}-${p.step}`} className="rounded-2xl card p-3 text-small text-stone-700 ring-1 ring-stone-200 animate-fade-up">{sc.say[p.step]}</p>
          <div className="flex items-center gap-1.5">
            {(grades ?? Array(6).fill(null)).map((g, i) => (
              <span key={`${p.step}-${i}`} className={`flex h-12 w-9 items-center justify-center rounded-lg text-sm font-bold ring-1 transition-all ${g === null ? "card text-stone-300 ring-stone-200" : g ? "bg-emerald-50 text-emerald-600 ring-emerald-300 animate-pop" : "bg-rose-50 text-rose-500 ring-rose-200 animate-pop"}`}
                style={{ animationDelay: `${i * 110}ms` }}>{g === null ? "📄" : g ? "✓" : "✗"}</span>
            ))}
          </div>
        </div>
      </div>
    </LabCard>
  );
}
