import { useEffect, useState } from "react";
import { Mermaid } from "../../Markdown";
import { Avatar } from "../../SessionSidebar";
import { CountUp, GrowBar, LabCard, LabState, PillButton, Segmented, rupees, useInView, useLab } from "../common";

type Corpus = {
  chunks: number; documents: number; official_documents?: number; dims: number; embed_model: string;
  by_access: Record<string, number>; by_source: Record<string, number>; by_act: Record<string, number>; by_year: Record<string, number>;
  visible: Record<string, number>; private_by_owner: Record<string, number>;
  personas: { id: string; label: string; role: string; pan: string | null; visible: number }[];
};

const ACCESS_COLOR: Record<string, string> = { public: "#34c759", ca_advisor: "#ff9f0a", user_private: "#ff375f" };
const SOURCE_LABEL: Record<string, string> = { official_pdf: "incometaxindia.gov.in PDFs", law: "Income-tax Act text", official_web: "e-Filing portal pages", synthetic: "synthetic ITRs (private tier)" };

/* ------------------------------------------------------------------ 00 · corpus */
export function CorpusLab() {
  const { data, error, loading } = useLab<Corpus>("/api/lab/corpus");
  const [ref, seen] = useInView<HTMLDivElement>();
  const bars = (title: string, counts: Record<string, number>, color: (k: string) => string, label = (k: string) => k) => {
    const max = Math.max(...Object.values(counts));
    return (
      <div className="rounded-2xl card p-3.5 ring-1 ring-stone-200">
        <div className="mb-2 text-xs font-semibold text-stone-700">{title}</div>
        <div className="space-y-1.5">
          {Object.entries(counts).slice(0, 7).map(([k, v], i) => (
            <div key={k} className="grid grid-cols-[9.5rem_1fr_3rem] items-center gap-2 text-xs">
              <span className="truncate text-stone-600" title={label(k)}>{label(k)}</span>
              <GrowBar pct={v / max} show={seen} delay={i * 90} color={color(k)} height="h-2.5" />
              <span className="text-right font-mono text-stone-700">{v.toLocaleString("en-IN")}</span>
            </div>
          ))}
        </div>
      </div>
    );
  };
  return (
    <LabCard title="What the assistant actually knows" kind="live"
      caption="Counted right now from the vector store. Every chunk carries metadata (access level, source, Act, newest assessment year), and later lessons filter on it.">
      <div ref={ref}>
        <LabState loading={loading && !data} error={error} />
        {data && (
          <>
            <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
              {[[data.official_documents ?? data.documents, "official documents"], [data.chunks, "chunks"], [data.dims, "numbers per embedding"], [Object.keys(data.private_by_owner).length, "private ITR owners"]].map(([v, l], i) => (
                <div key={String(l)} className="rounded-2xl card p-3.5 text-center ring-1 ring-stone-200 animate-pop" style={{ animationDelay: `${i * 90}ms` }}>
                  <div className="text-2xl font-semibold tracking-tight text-stone-900"><CountUp value={Number(v)} start={seen} /></div>
                  <div className="text-2xs text-stone-500">{l}</div>
                </div>
              ))}
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              {bars("By access level", data.by_access, (k) => ACCESS_COLOR[k] ?? "#8e8e93")}
              {bars("By source", data.by_source, () => "#0a84ff", (k) => SOURCE_LABEL[k] ?? k)}
              {bars("By Act", data.by_act, (k) => (k === "ITA_2025" ? "#5e5ce6" : "#a1a1aa"), (k) => (k === "—" ? "no Act tag" : k.replace("ITA_", "Income-tax Act ")))}
              {bars("Newest assessment year on the page", data.by_year, (k) => (k.includes("2026") || k.includes("2025-26") ? "#30d158" : k === "—" ? "#d4d4d8" : "#a8a29e"),
                (k) => (k === "—" ? "no year mentioned" : k))}
            </div>
            <p className="mt-3 text-xs text-stone-500">Only a few hundred chunks mention AY 2026-27: many portal pages are stale. That is why freshness shows up again in lesson 05.</p>
          </>
        )}
      </div>
    </LabCard>
  );
}

/* ------------------------------------------------------------------ 09 · access control */
const CELLS = 200;

export function AccessLab() {
  const { data, error, loading } = useLab<Corpus>("/api/lab/corpus");
  const [who, setWho] = useState("asha");
  const [ref, seen] = useInView<HTMLDivElement>();
  if (!data) return <LabCard title="Who can see what" kind="live"><LabState loading={loading} error={error} /></LabCard>;
  const persona = data.personas.find((p) => p.id === who)!;
  const pub = data.by_access.public ?? 0, ca = data.by_access.ca_advisor ?? 0;
  const pubCells = Math.round((pub / data.chunks) * CELLS);
  const sees = (level: string, owner?: string) =>
    persona.role === "admin" || level === "public" || (level === "ca_advisor" && persona.role === "ca_advisor") ||
    (level === "user_private" && persona.role === "taxpayer" && owner === persona.pan);
  return (
    <LabCard title="Who can see what" kind="live"
      caption={<>Each square ≈ {Math.round(data.chunks / CELLS)} chunks; the red row is every private ITR chunk, one dot each. Pick a persona:
        what fades is removed <b>inside BM25 and dense search, before ranking</b>, so it can never reach the prompt.</>}
      actions={<Segmented value={who} onChange={setWho} options={data.personas.map((p) => ({ value: p.id, label: p.label.split(" · ")[0] }))} />}>
      <div ref={ref} className="grid gap-4 lg:grid-cols-[1fr_16rem]">
        <div>
          <div className="grid gap-[3px]" style={{ gridTemplateColumns: "repeat(25, minmax(0, 1fr))" }}>
            {Array.from({ length: CELLS }, (_, i) => {
              const level = i < pubCells ? "public" : "ca_advisor";
              const on = sees(level);
              return <span key={i} className="aspect-square rounded-[4px] transition-all duration-500"
                style={{ background: on ? ACCESS_COLOR[level] : "#e7e5e4", opacity: seen ? (on ? 1 : 0.55) : 0, transform: on ? "scale(1)" : "scale(0.72)", transitionDelay: `${(i % 25) * 12 + Math.floor(i / 25) * 25}ms` }} />;
            })}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            {Object.entries(data.private_by_owner).map(([owner, n]) =>
              Array.from({ length: n }, (_, j) => {
                const on = sees("user_private", owner);
                return <span key={owner + j} title={`ITR of ${owner}`} className="size-3.5 rounded-full transition-all duration-500"
                  style={{ background: on ? ACCESS_COLOR.user_private : "#e7e5e4", transform: on ? "scale(1.15)" : "scale(0.8)" }} />;
              }))}
            <span className="ml-1 text-2xs text-stone-500">private returns ({Object.keys(data.private_by_owner).length} owners)</span>
          </div>
          <div className="mt-3 flex gap-3 text-2xs text-stone-500">
            {Object.entries(ACCESS_COLOR).map(([k, c]) => <span key={k} className="flex items-center gap-1"><span className="size-2.5 rounded-sm" style={{ background: c }} />{k}</span>)}
          </div>
        </div>
        <div key={who} className="space-y-3 rounded-2xl card p-4 ring-1 ring-stone-200 animate-fade-up">
          <div className="flex items-center gap-2.5"><Avatar persona={who} /><div><div className="text-sm font-semibold">{persona.label}</div>
            <div className="text-2xs text-stone-500">{persona.role}{persona.pan ? ` · PAN ${persona.pan}` : ""}</div></div></div>
          <div className="text-3xl font-semibold tracking-tight"><CountUp key={who} value={persona.visible} ms={700} /></div>
          <div className="text-2xs text-stone-500">of {data.chunks.toLocaleString("en-IN")} chunks are searchable for {persona.label.split(" · ")[0]}</div>
          <GrowBar pct={persona.visible / data.chunks} show className="bg-accent" />
          <p className="text-xs text-stone-600">
            {persona.role === "admin" ? "Admin sees everything, including every private return." :
              persona.role === "ca_advisor" ? `Public + ${ca.toLocaleString("en-IN")} CA-only guidance chunks. No one's private return.` :
                "Public pages + only the chunks of their own return (matched on PAN)."}
          </p>
        </div>
      </div>
    </LabCard>
  );
}

/* ------------------------------------------------------------------ 06 · scorecard */
type Scorecard = {
  retrieval: Record<string, Record<string, number>>;
  answers: Record<string, { correct: number; partial: number; wrong: number; faithfulness: number }>;
  ragas: Record<string, Record<string, number>>;
};
const SYS_COLOR: Record<string, string> = { BM25: "#ff9f0a", dense: "#0a84ff", hybrid: "#5e5ce6", "hybrid+rerank": "#30d158" };

export function ScorecardLab() {
  const { data, error, loading } = useLab<Scorecard>("/api/lab/scorecard");
  const [ref, seen] = useInView<HTMLDivElement>();
  return (
    <LabCard title="Our real scorecard (notebook 06)" kind="live"
      caption="Read from data/eval/scorecard_06.json: retrieval metrics at k = 6 on the 12 answerable golden questions, plus answer grades and RAGAS.">
      <div ref={ref}>
        <LabState loading={loading && !data} error={error} />
        {data && (
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-2xl card p-4 ring-1 ring-stone-200">
              <div className="mb-3 flex flex-wrap gap-3 text-2xs">{Object.keys(data.retrieval).map((s) => <span key={s} className="flex items-center gap-1"><span className="size-2.5 rounded-sm" style={{ background: SYS_COLOR[s] }} />{s}</span>)}</div>
              {Object.keys(Object.values(data.retrieval)[0]).map((metric, mi) => (
                <div key={metric} className="mb-2.5">
                  <div className="mb-1 text-2xs font-medium text-stone-600">{metric}</div>
                  {Object.entries(data.retrieval).map(([sys, m], si) => (
                    <div key={sys} className="grid grid-cols-[1fr_2.5rem] items-center gap-2">
                      <GrowBar pct={m[metric]} show={seen} delay={mi * 80 + si * 60} color={SYS_COLOR[sys]} height="h-1.5" />
                      <span className="text-right font-mono text-2xs">{m[metric].toFixed(2)}</span>
                    </div>
                  ))}
                </div>
              ))}
            </div>
            <div className="space-y-4">
              <div className="rounded-2xl card p-4 ring-1 ring-stone-200">
                <div className="mb-2 text-xs font-semibold">Answers graded (13 questions)</div>
                {Object.entries(data.answers).map(([sys, a]) => {
                  const total = a.correct + a.partial + a.wrong;
                  return (
                    <div key={sys} className="mb-2">
                      <div className="mb-1 text-2xs text-stone-600">{sys}</div>
                      <div className="flex h-5 overflow-hidden rounded-full text-2xs font-semibold text-white">
                        {([["correct", "#30d158"], ["partial", "#ff9f0a"], ["wrong", "#ff453a"]] as const).map(([k, c], i) => (
                          <div key={k} className="flex items-center justify-center transition-[width] duration-1000" style={{ background: c, width: seen ? `${(a[k] / total) * 100}%` : 0, transitionDelay: `${i * 150}ms` }}>{a[k] > 0 && a[k]}</div>
                        ))}
                      </div>
                    </div>
                  );
                })}
                <div className="text-2xs text-stone-500">green correct · amber partial · red wrong</div>
              </div>
              <div className="rounded-2xl card p-4 ring-1 ring-stone-200">
                <div className="mb-2 text-xs font-semibold">RAGAS</div>
                {Object.keys(Object.values(data.ragas)[0]).map((metric, mi) => (
                  <div key={metric} className="mb-1.5 grid grid-cols-[8.5rem_1fr] items-center gap-2 text-2xs">
                    <span className="truncate text-stone-600" title={metric}>{metric.replace("llm_context_precision_with_reference", "context precision").replace("_", " ")}</span>
                    <div className="space-y-0.5">
                      {Object.entries(data.ragas).map(([sys, m], si) => (
                        <div key={sys} className="grid grid-cols-[1fr_2.5rem] items-center gap-2">
                          <GrowBar pct={m[metric]} show={seen} delay={mi * 80 + si * 60} color={SYS_COLOR[sys]} height="h-1.5" />
                          <span className="text-right font-mono text-2xs">{m[metric].toFixed(2)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
              <p className="text-xs text-stone-500">Rerank lifts MRR from 0.45 to 0.61 (the right chunk moves up), yet one more answer becomes a refusal: better ranking is not automatically better answers.</p>
            </div>
          </div>
        )}
      </div>
    </LabCard>
  );
}

/* ------------------------------------------------------------------ 07 · tax calculator */
type TaxPart = { taxable_income: number; slab_tax: number; rebate_87A: number; cess: number; total_tax: number; note: string };
type Tax = { new: TaxPart; old: TaxPart; rules_verified: boolean };

export function TaxLab() {
  const [salary, setSalary] = useState(1_400_000);
  const [ded, setDed] = useState(350_000);
  const [url, setUrl] = useState(`/api/lab/tax?salary=1400000&deductions=350000`);
  useEffect(() => { const t = setTimeout(() => setUrl(`/api/lab/tax?salary=${salary}&deductions=${ded}`), 180); return () => clearTimeout(t); }, [salary, ded]);
  const { data, error } = useLab<Tax>(url);
  const max = data ? Math.max(data.new.total_tax, data.old.total_tax, 1) : 1;
  const lakh = (n: number) => `${(n / 100000).toLocaleString("en-IN", { maximumFractionDigits: 2 })} lakh`;
  const better = data && (data.new.total_tax === data.old.total_tax ? null : data.new.total_tax < data.old.total_tax ? "new" : "old");
  return (
    <LabCard title="The calculator tool (why some questions skip retrieval)" kind="live"
      caption={<>“How much tax on 14 lakh?” needs arithmetic, not search. The router sends it to this tool. Its slab, rebate and cess constants come from the
        downloaded AY 2026-27 e-Filing page{data?.rules_verified ? " and are verified against it ✓" : ""}. Scope: resident individuals below 60, up to ₹50 lakh.</>}>
      <div className="grid gap-4 md:grid-cols-[18rem_1fr]">
        <div className="space-y-4 rounded-2xl card p-4 ring-1 ring-stone-200">
          <label className="block text-xs text-stone-600">Gross salary <b className="float-right font-mono text-stone-900">{rupees(salary)} <span className="font-sans font-normal text-stone-500">({lakh(salary)})</span></b>
            <input type="range" min={300_000} max={5_000_000} step={50_000} value={salary} onChange={(e) => setSalary(+e.target.value)} className="mt-2 w-full accent-accent" /></label>
          <label className="block text-xs text-stone-600">Old-regime deductions (80C, 80D…) <b className="float-right font-mono text-stone-900">{rupees(ded)}</b>
            <input type="range" min={0} max={500_000} step={10_000} value={ded} onChange={(e) => setDed(+e.target.value)} className="mt-2 w-full accent-violet-500" /></label>
          <div className="flex flex-wrap gap-1.5">
            {[[1_275_000, 0], [1_400_000, 350_000], [2_500_000, 200_000]].map(([s, d]) => (
              <PillButton key={s} onClick={() => { setSalary(s); setDed(d); }}>{lakh(s)}{d ? ` · ${lakh(d)} ded.` : ""}</PillButton>
            ))}
          </div>
        </div>
        <div className="space-y-3">
          {error && <div className="text-xs text-red-600">{error}</div>}
          {data && (["new", "old"] as const).map((r) => {
            const t = data[r];
            return (
              <div key={r} className={`rounded-2xl p-4 ring-1 transition-all duration-500 ${better === r ? "bg-emerald-50/80 ring-emerald-300" : "card ring-stone-200"}`}>
                <div className="mb-2 flex items-baseline gap-2">
                  <b className="text-sm">{r === "new" ? "New regime" : "Old regime"}</b>
                  {better === r && <span className="rounded-full bg-emerald-500 px-2 text-2xs font-semibold text-white animate-pop">lower by {rupees(Math.abs(data.new.total_tax - data.old.total_tax))}</span>}
                  <span className="ml-auto text-xl font-semibold tracking-tight">{rupees(t.total_tax)}</span>
                </div>
                <GrowBar pct={t.total_tax / max} show className={r === "new" ? "bg-accent" : "bg-violet-500"} />
                <div className="mt-2 grid grid-cols-4 gap-2 text-2xs text-stone-600">
                  <span>taxable<br /><b className="font-mono text-stone-800">{rupees(t.taxable_income)}</b></span>
                  <span>slab tax<br /><b className="font-mono text-stone-800">{rupees(t.slab_tax)}</b></span>
                  <span>87A rebate<br /><b className="font-mono text-emerald-700">−{rupees(t.rebate_87A)}</b></span>
                  <span>4% cess<br /><b className="font-mono text-stone-800">{rupees(t.cess)}</b></span>
                </div>
                {t.note && <div className="mt-1 text-2xs text-amber-700">{t.note}</div>}
              </div>
            );
          })}
        </div>
      </div>
    </LabCard>
  );
}

/* ------------------------------------------------------------------ 07 · the real LangGraph */
export function LangGraphLab() {
  const { data, error, loading } = useLab<{ mermaid: string }>("/api/lab/graph");
  return (
    <LabCard title="The app's real graph, drawn by LangGraph" kind="live"
      caption="This is app.state.graph.get_graph().draw_mermaid(): every node of the Chat tab's pipeline. Dotted edges are conditional (a function of the state decides). Click to enlarge.">
      <LabState loading={loading && !data} error={error} />
      {data && <Mermaid code={data.mermaid} />}
    </LabCard>
  );
}

/* ------------------------------------------------------------------ 08 · Graph RAG reference graph */
type Ref = {
  section: string; heading: string; cites: { section: string; heading: string }[]; cited_by: { section: string; heading: string }[];
  nodes: number; edges: number; most_cited: { section: string; heading: string; cited_by: number }[]
};

/** "S19" for a section; a Schedule is not a section, so "Schedule III" (no S). */
const refName = (s: string) => /^schedule\s/i.test(s) ? `Schedule ${s.split(/\s+/).pop()}` : `S${s}`;
/** The heading, unless it only repeats the name (Schedules are headed "SCHEDULE III"). */
const refHeading = (s: string, heading: string) => (heading || "").trim().toLowerCase() === s.trim().toLowerCase() ? "" : (heading || "").trim();
const SHOWN = 7;

export function RefGraphLab() {
  const [section, setSection] = useState("19");
  const [input, setInput] = useState("19");
  const { data, error, loading } = useLab<Ref>(`/api/lab/refgraph?section=${encodeURIComponent(section)}`);
  const W = 720, H = 320, cx = W / 2, cy = H / 2;
  const place = (list: Ref["cites"], side: -1 | 1) => list.slice(0, SHOWN).map((n, i, arr) => ({
    ...n, x: cx + side * 245, y: arr.length === 1 ? cy : 48 + (i * (H - 72)) / (arr.length - 1),
  }));
  const label = (n: { section: string; heading: string }) => {
    const h = refHeading(n.section, n.heading);
    const room = Math.max(6, 30 - refName(n.section).length);
    return { name: refName(n.section), rest: h.length > room ? h.slice(0, room - 1) + "…" : h };
  };
  const count = (n: number) => n > SHOWN ? ` · first ${SHOWN}` : "";
  const left = data ? place(data.cited_by, -1) : [], right = data ? place(data.cites, 1) : [];
  const go = (s: string) => { setSection(s); setInput(s); };
  return (
    <LabCard title="Graph RAG: follow the Act's cross-references" kind="live"
      caption={<>Sections of the Income-tax Act, 2025 cite each other (“…as referred to in section 202…”). We parsed those mentions into a graph
        ({data ? `${data.nodes} sections, ${data.edges} citations` : "…"}). When a chunk from one section is retrieved, its neighbours can be pulled in too. Click a neighbour to walk the graph.</>}
      actions={
        <form onSubmit={(e) => { e.preventDefault(); go(input.trim()); }} className="flex items-center gap-1">
          <span className="text-xs text-stone-500">S</span>
          <input value={input} onChange={(e) => setInput(e.target.value)} className="w-28 rounded-full bg-white px-2 py-0.5 text-xs ring-1 ring-black/10 outline-none focus:ring-accent/50" />
        </form>}>
      {data && (
        <div className="mb-2 flex flex-wrap items-center gap-1.5 text-2xs text-stone-500">most cited:
          {data.most_cited.map((m) => <PillButton key={m.section} active={m.section === section} title={m.heading} onClick={() => go(m.section)}>{refName(m.section)} · {m.cited_by}</PillButton>)}
        </div>
      )}
      <LabState loading={loading && !data} error={error} />
      {data && (
        <div className="overflow-x-auto rounded-2xl card ring-1 ring-stone-200">
          <svg key={data.section} viewBox={`0 0 ${W} ${H}`} className="block w-full min-w-[640px]">
            {[...left.map((n) => ({ n, from: n, to: { x: cx, y: cy } })), ...right.map((n) => ({ n, from: { x: cx, y: cy }, to: n }))].map(({ n, from, to }, i) => (
              <path key={`${n.section}-${i}`} d={`M${from.x},${from.y} C${(from.x + to.x) / 2},${from.y} ${(from.x + to.x) / 2},${to.y} ${to.x},${to.y}`}
                fill="none" stroke={n.x < cx ? "#ff9f0a" : "#0a84ff"} strokeOpacity={0.5} strokeWidth={1.5} pathLength={1} strokeDasharray={1}
                className="animate-[draw_0.9s_ease_forwards]" style={{ strokeDashoffset: 1, animationDelay: `${i * 70}ms` }} />
            ))}
            {[...left, ...right].map((n, i) => (
              <g key={n.section + (n.x < cx ? "L" : "R")} onClick={() => go(n.section)} className="cursor-pointer animate-pop" style={{ animationDelay: `${200 + i * 60}ms`, transformOrigin: `${n.x}px ${n.y}px` }}>
                <rect x={n.x - 95} y={n.y - 15} width={190} height={30} rx={15} fill="white" stroke={n.x < cx ? "#ffcf8a" : "#a9d2ff"} />
                <text x={n.x} y={n.y + 4} textAnchor="middle" fontSize={11} fill="#1d1d1f">
                  <tspan fontWeight={600}>{label(n).name}</tspan>{label(n).rest && <> {label(n).rest}</>}
                </text>
              </g>
            ))}
            <g className="animate-pop" style={{ transformOrigin: `${cx}px ${cy}px` }}>
              <circle cx={cx} cy={cy} r={46} fill="url(#refg)" />
              <defs><radialGradient id="refg"><stop offset="0%" stopColor="#ffb340" /><stop offset="100%" stopColor="#ff7a00" /></radialGradient></defs>
              <text x={cx} y={cy - 2} textAnchor="middle" fontSize={refName(data.section).length > 6 ? 12 : 18} fontWeight={700} fill="white">{refName(data.section)}</text>
              <text x={cx} y={cy + 15} textAnchor="middle" fontSize={9} fill="white">{refHeading(data.section, data.heading).slice(0, 18)}</text>
            </g>
            {left.length === 0 && <text x={cx - 245} y={cy + 4} textAnchor="middle" fontSize={11} fill="#a8a29e">nothing in the Act cites it</text>}
            {right.length === 0 && <text x={cx + 245} y={cy + 4} textAnchor="middle" fontSize={11} fill="#a8a29e">it cites no other section</text>}
            <text x={cx - 245} y={14} textAnchor="middle" fontSize={10} fill="#a16207">cited by {data.cited_by.length}{count(data.cited_by.length)}</text>
            <text x={cx + 245} y={14} textAnchor="middle" fontSize={10} fill="#1d4ed8">cites {data.cites.length}{count(data.cites.length)}</text>
          </svg>
        </div>
      )}
      {data && <p className="mt-2 text-xs text-stone-500">{refName(data.section)}{refHeading(data.section, data.heading) && `: ${refHeading(data.section, data.heading).replace(/\.$/, "")}`}. Sections come first, in number order, then the Schedules.</p>}
    </LabCard>
  );
}
