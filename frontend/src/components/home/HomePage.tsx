// The Home tab: what the app is, how a question flows through it, what each tab does, and whether this machine is set
// up (live checks from /api/setup, with the command that fixes each one). Works even when the backend is down: the
// quick start below is static, so a new user always sees what to run.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { api } from "../../api";
import type { KeyTest, Setup, SetupCheck } from "../../types";
import { LESSONS } from "../guide/lessons";
import { CodeBlock } from "../CodeBlock";
import { Icon, IconTile } from "../Icon";
import { Spinner } from "../ui";

type Tab = "chat" | "experiments" | "data" | "guide";
const LAB_COUNT = Object.values(LESSONS).reduce((n, l) => n + l.labs.length, 0);

export function HomePage({ offline, onTab, onRetry }: { offline: string; onTab: (t: Tab) => void; onRetry: () => void }) {
  const [setup, setSetup] = useState<Setup | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const load = useCallback((retry = false) => {
    setLoading(true);
    api.setup(retry).then((s) => { setSetup(s); setError(""); }).catch((e) => setError(String(e.message ?? e))).finally(() => setLoading(false));
  }, []);
  useEffect(() => { if (!offline) load(); }, [offline, load]);
  const down = offline || error;
  const todo = setup?.checks.filter((c) => c.required && c.status !== "ok").length ?? 0;
  // a ready machine reads the story first; anything missing keeps the setup steps near the top
  const setupLast = !down && !!setup?.ready;
  const setupSection = <SetupSection down={!!down} setup={setup} todo={todo} offline={offline} error={error} loading={loading} load={load} onRetry={onRetry} />;

  return (
    <div className="glass h-full overflow-y-auto rounded-2xl">
      <div className="mx-auto max-w-6xl space-y-12 px-6 py-10 lg:px-10">
        <Hero setup={setup} down={!!down} todo={todo} onTab={onTab} />
        <Highlights />
        <Section eyebrow="How it works" title="What happens when you ask a question"
          sub="Every box is a real step in the app's LangGraph pipeline. Each one can be switched on or off, and the trace under every answer shows what it did.">
          <Flow />
        </Section>
        {!setupLast && setupSection}
        <Section eyebrow="The curriculum" title="Eleven notebooks, one real result each"
          sub="Each lesson in the Guide pairs a notebook with its study guide and visual labs. The line under each title is what our run measured.">
          <Curriculum />
        </Section>
        <Section eyebrow="Inside the app" title="Four tabs, one knowledge base" sub="All four work on the same knowledge base of real, official documents, and none of them needs an account.">
          <Tour onTab={onTab} />
        </Section>
        {setupLast && setupSection}
        <Stack models={setup?.models} />
      </div>
    </div>
  );
}

function SetupSection({ down, setup, todo, offline, error, loading, load, onRetry }: {
  down: boolean; setup: Setup | null; todo: number; offline: string; error: string; loading: boolean; load: (retry?: boolean) => void; onRetry: () => void;
}) {
  return (
        <Section eyebrow="Get it running" title={down ? "Set up this machine" : setup?.ready ? "Everything is in place" : `${todo} thing${todo === 1 ? "" : "s"} to set up`}
          sub="Left: the four steps for a fresh copy. Right: a live check of this machine, with the command that fixes each item.">
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
            <QuickStart />
            {down ? <Offline message={offline || error} onRetry={() => { onRetry(); load(); }} />
              : setup ? <Checks setup={setup} loading={loading} onRefresh={() => { load(true); onRetry(); }} />
              : <div className="flex items-center justify-center rounded-xl card p-8 ring-1 ring-stone-200"><Spinner /></div>}
          </div>
        </Section>
  );
}

// ------------------------------------------------------------------ hero
function Hero({ setup, down, todo, onTab }: { setup: Setup | null; down: boolean; todo: number; onTab: (t: Tab) => void }) {
  const status = down ? { text: "Backend not running", tone: "text-rose-700", dot: "bg-rose-500" }
    : !setup ? { text: "Checking…", tone: "text-stone-500", dot: "bg-stone-400" }
    : setup.ready ? { text: "Ready", tone: "text-emerald-700", dot: "bg-emerald-500" }
    : { text: `${todo} setup step${todo === 1 ? "" : "s"} left`, tone: "text-amber-800", dot: "bg-amber-500" };
  return (
    <div className="grid items-start gap-10 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
      <div>
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <span className="font-medium text-stone-500">Practical RAG Mastery</span>
          <span className={`flex items-center gap-1.5 font-medium ${status.tone}`}>
            <span className={`size-1.5 rounded-full ${status.dot}`} />{status.text}
          </span>
        </div>
        <h1 className="mt-3 text-[44px] font-semibold leading-[1.08] tracking-[-0.025em] text-stone-900">
          An Indian Income&nbsp;Tax assistant<br /><span className="text-accent">you can take apart.</span>
        </h1>
        <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-stone-600">
          Retrieval-augmented generation, built up one strategy at a time across eleven notebooks: naive RAG, hybrid search, reranking,
          query rewriting, evaluation, agentic and corrective LangGraph pipelines, access control and caching. The data is real:
          e-Filing portal pages, CBDT documents and the Income-tax Act, 2025. This app runs every strategy live and shows what happens inside.
        </p>
        <div className="mt-6 flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => onTab("chat")} className="btn-primary inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium">Ask a question<Icon name="arrowright" className="size-4" /></button>
          <button type="button" onClick={() => onTab("guide")} className="rounded-lg btn-secondary px-4 py-2 text-sm font-medium text-stone-800 ring-1 ring-stone-300 transition hover:bg-white">Start the lessons</button>
          <button type="button" onClick={() => onTab("experiments")} className="rounded-lg px-3 py-2 text-sm font-medium text-stone-600 transition hover:text-stone-900">Compare pipelines</button>
        </div>
        <Stats setup={setup} />
      </div>
      <SampleAnswer />
    </div>
  );
}

/** Golden question G05 as stored in data/eval/golden_qa.json: the reference answer and its evidence quote from the
 *  downloaded ITR-2 user manual. Real data, so nothing on the Home page is invented. */
function SampleAnswer() {
  const steps = ["BM25", "Vectors", "RRF", "Rerank", "Gemini"];
  return (
    <div className="glass-strong hidden rounded-2xl p-4 lg:block">
      <div className="ml-auto max-w-[19rem] rounded-xl rounded-br-sm bg-stone-200/70 px-3.5 py-2 text-small text-stone-900">
        After I submit my ITR, how many days do I have to verify it?
      </div>
      <div className="mt-3 rounded-xl card p-4 text-stone-800 ring-1 ring-stone-200">
        <div className="text-small leading-relaxed">
          <b>30 days</b> from filing the ITR, by e-verification or by sending the signed ITR-V to CPC Bengaluru by speed post
          <span className="ml-1 rounded bg-accent/10 px-1 text-2xs font-semibold text-accent">1</span>
        </div>
        <div className="mt-3 border-l-2 border-amber-400 bg-amber-50/60 px-2.5 py-1.5 text-xs italic text-stone-700">
          [1] “…you will be required to verify your return within 30 days of filing of your ITR”
          <div className="mt-0.5 not-italic text-2xs text-stone-500">ITR-2 User Manual · incometax.gov.in</div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-1 text-2xs text-stone-500">
          <span className="mr-1 font-semibold text-stone-600">What happened</span>
          {steps.map((s, i) => (
            <span key={s} className="flex items-center gap-1">
              <span className="rounded bg-stone-100 px-1.5 py-0.5 font-mono text-stone-600">{s}</span>
              {i < steps.length - 1 && <span className="text-stone-300">→</span>}
            </span>
          ))}
        </div>
      </div>
      <div className="mt-2 text-2xs text-stone-500">Golden question G05: its reference answer and evidence quote</div>
    </div>
  );
}

function Stats({ setup }: { setup: Setup | null }) {
  const c = setup?.counts;
  const items: [string, string, string][] = [
    ["file", c ? c.documents.toLocaleString("en-IN") : "500+", "official documents"],
    ["layers", c ? c.chunks.toLocaleString("en-IN") : "4,912", "searchable chunks"],
    ["network", c ? String(c.act_sections) : "479", "Act sections in the citation graph"],
    ["book", c ? String(c.notebooks) : "11", "notebooks"],
    ["sparkle", String(LAB_COUNT), "visual labs"],
    ["target", c ? String(c.golden) : "13", "golden test questions"],
  ];
  return (
    <dl className="mt-8 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
      {items.map(([icon, v, l]) => (
        <div key={l} className="card flex items-center gap-3 rounded-xl px-3 py-2.5 ring-1 ring-stone-200">
          <IconTile name={icon} size="sm" />
          <div className="min-w-0">
            <dt className="sr-only">{l}</dt>
            <dd className="font-mono text-base font-semibold leading-tight tabular-nums text-stone-900">{v}</dd>
            <dd className="text-2xs leading-snug text-stone-500">{l}</dd>
          </div>
        </div>
      ))}
    </dl>
  );
}

function Section({ eyebrow, title, sub, children }: { eyebrow: string; title: string; sub: string; children: ReactNode }) {
  return (
    <section className="space-y-4">
      <div>
        <div className="text-xs font-medium text-stone-500">{eyebrow}</div>
        <h2 className="mt-0.5 text-xl font-semibold tracking-tight text-stone-900">{title}</h2>
        <p className="mt-1 max-w-3xl text-small text-stone-500">{sub}</p>
      </div>
      {children}
    </section>
  );
}

// ------------------------------------------------------------------ highlights
// Every figure here is a measured result from the notebooks or the app's tests (see the README and docs/concepts).
const HIGHLIGHTS: { icon: string; title: string; text: string; figure: string }[] = [
  { icon: "network", title: "One graph, every pipeline", figure: "11 presets",
    text: "A single LangGraph graph runs every strategy. Each node reads the pipeline's config and skips what is switched off." },
  { icon: "shield", title: "Access control inside retrieval", figure: "0 leaks · 13 questions × 4 users",
    text: "Filters run inside BM25 and vector search, before ranking, so a private return never reaches the prompt." },
  { icon: "target", title: "A golden set with proof", figure: "13 questions, every quote checked",
    text: "Every expected answer quotes a downloaded official document, and a check fails if the quote isn't there." },
  { icon: "ruler", title: "Numbers pinned by tests", figure: "MRR 0.449 → 0.61 with rerank",
    text: "The app's experiment runner reproduces the notebooks exactly, and pytest fails if a change moves the scores." },
  { icon: "layers", title: "A trace of every step", figure: "streamed over SSE",
    text: "Scores, filters, reranks, tokens and LLM calls appear under each answer as the step runs." },
  { icon: "scale", title: "Honest trade-offs", figure: "−28% tokens, evidence 10 → 8 of 12",
    text: "Compression saved tokens but lost evidence, and no query rewrite beat the baseline. The guides show both." },
];

/** The one dark band on the page: near-black panel, cards as faint white layers, the figures in mono. */
function Highlights() {
  return (
    <section className="relative overflow-hidden rounded-2xl bg-stone-950 p-6 text-white shadow-[0_24px_56px_-24px_rgb(15_23_42/0.55)] ring-1 ring-stone-900 lg:p-8">
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px bg-white/15" />
      <div className="text-xs font-medium text-stone-400">Why it's built this way</div>
      <h2 className="mt-0.5 text-xl font-semibold tracking-tight">The patterns that matter once RAG leaves the demo</h2>
      <p className="mt-1 max-w-3xl text-small text-stone-400">Each one is in the code and measured on the same golden questions, not just described.</p>
      <div className="mt-5 grid gap-3 md:grid-cols-2 lg:grid-cols-3">
        {HIGHLIGHTS.map((h) => (
          <div key={h.title} className="flex flex-col rounded-xl bg-white/[0.04] p-4 ring-1 ring-white/10 transition hover:bg-white/[0.07] hover:ring-white/20">
            <div className="flex items-center gap-3">
              <DarkTile name={h.icon} />
              <div className="text-sm font-semibold text-white">{h.title}</div>
            </div>
            <p className="mt-2.5 text-small leading-relaxed text-stone-300">{h.text}</p>
            <div className="mt-auto pt-3">
              <span className="inline-block rounded-md bg-white/10 px-2 py-0.5 font-mono text-2xs font-medium text-sky-200">{h.figure}</span>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

/** IconTile for dark surfaces: the light tile's white sheen would read as haze on black. */
function DarkTile({ name }: { name: string }) {
  return (
    <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent/25 text-sky-200 ring-1 ring-white/10">
      <Icon name={name} className="size-4" />
    </span>
  );
}

// ------------------------------------------------------------------ curriculum
// Titles and results as in the README's curriculum table (real numbers from our runs).
const COURSE: Record<string, [string, string]> = {
  "00_setup_and_data": ["Setup & real data", "~520 official documents; 13 golden questions with verified quotes"],
  "01_naive_rag": ["Naive RAG", "A stale FAQ said ₹50,000 while the Act says ₹75,000"],
  "02_document_parsing_and_chunking": ["Parsing & chunking", "531 of 536 Act sections found; every chunk knows its section"],
  "03_embeddings_and_hybrid_search": ["Embeddings & hybrid search", "6 models benchmarked; hybrid@8 finds the evidence for 10 of 12"],
  "04_query_transformations": ["Query transformations", "No rewrite beat the baseline here; invented filters hurt"],
  "05_reranking_and_compression": ["Reranking & context", "−28% tokens, evidence 10 → 8 of 12: a measured trade-off"],
  "06_rag_evaluation": ["Evaluation", "MRR 0.449 → 0.61 with rerank; RAGAS faithfulness 1.0"],
  "07_langgraph_agentic_rag": ["Agentic RAG", "Tax calculator: ₹14 lakh → ₹81,900 under the new regime"],
  "08_advanced_langgraph_patterns": ["Advanced LangGraph", "Out-of-corpus question: one rewrite, then a correct refusal"],
  "09_production_pipeline_and_rbac": ["Production & RBAC", "0 leaks across 13 questions × 4 users"],
  "10_caching_and_incremental_indexing": ["Caching & incremental indexing", "One edited chunk → 1 embedding instead of 4,912"],
};

function Curriculum() {
  const open = (lesson?: string) => { location.hash = lesson ? `#/guide/${encodeURIComponent(lesson)}` : "#/guide"; };
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {Object.entries(LESSONS).filter(([id]) => COURSE[id]).map(([id, m], i) => (
        <button key={id} type="button" onClick={() => open(id)} className="card group flex flex-col rounded-xl p-3.5 text-left ring-1 ring-stone-200">
          <div className="flex items-start gap-2.5">
            <IconTile name={m.icon} size="sm" />
            <span className="mt-1 font-mono text-2xs font-semibold text-stone-400">{String(i).padStart(2, "0")}</span>
            <span className="mt-0.5 min-w-0 text-small font-semibold leading-snug text-stone-900">{COURSE[id][0]}</span>
          </div>
          <span className="mt-2 text-xs leading-relaxed text-stone-600">{COURSE[id][1]}</span>
          <span className="mt-auto flex items-center gap-1 pt-3 text-2xs font-medium text-stone-400 transition group-hover:text-accent">
            {m.labs.length} lab{m.labs.length === 1 ? "" : "s"} · open lesson<Icon name="arrowright" className="size-3" />
          </span>
        </button>
      ))}
      <button type="button" onClick={() => open()} className="group flex flex-col justify-center rounded-xl bg-stone-900 p-3.5 text-left ring-1 ring-stone-900 transition hover:-translate-y-px hover:bg-stone-800">
        <span className="flex items-center gap-2.5"><DarkTile name="compass" /><span className="text-small font-semibold text-white">The whole journey</span></span>
        <span className="mt-2 text-xs leading-relaxed text-stone-400">The Guide's overview: every lesson and what it adds to the pipeline.</span>
        <span className="mt-3 flex items-center gap-1 text-2xs font-medium text-sky-300 group-hover:text-sky-200">Open the Guide<Icon name="arrowright" className="size-3" /></span>
      </button>
    </div>
  );
}

// ------------------------------------------------------------------ how a question flows
const NODES = [
  { id: "q", x: 70, y: 70, label: "Your question", sub: "and who is asking", tint: "#64748b" },
  { id: "rw", x: 230, y: 70, label: "Rewrite", sub: "optional: HyDE, multi-query", tint: "#8b5cf6" },
  { id: "bm", x: 400, y: 30, label: "BM25", sub: "exact words like 80CCD(1B)", tint: "#0ea5e9" },
  { id: "vec", x: 400, y: 110, label: "Vectors", sub: "meaning (HNSW, local)", tint: "#0ea5e9" },
  { id: "fuse", x: 570, y: 70, label: "Fuse", sub: "reciprocal rank (RRF)", tint: "#0ea5e9" },
  { id: "rr", x: 740, y: 70, label: "Rerank", sub: "cross-encoder (FlashRank)", tint: "#f59e0b" },
  { id: "ctx", x: 740, y: 200, label: "Context", sub: "best chunks, token budget", tint: "#10b981" },
  { id: "gem", x: 570, y: 200, label: "Gemini", sub: "1 call, grounded prompt", tint: "#ec4899" },
  { id: "chk", x: 400, y: 200, label: "Check", sub: "optional: CRAG, Self-RAG", tint: "#8b5cf6" },
  { id: "ans", x: 230, y: 200, label: "Answer", sub: "with citations [1] [2]", tint: "#16a34a" },
] as const;
const EDGES = [["q", "rw"], ["rw", "bm"], ["rw", "vec"], ["bm", "fuse"], ["vec", "fuse"], ["fuse", "rr"], ["rr", "ctx"], ["ctx", "gem"], ["gem", "chk"], ["chk", "ans"]] as const;
const at = (id: string) => NODES.find((n) => n.id === id)!;
const route = (ids: string[]) => "M" + ids.map((id) => `${at(id).x},${at(id).y}`).join(" L");

function Flow() {
  const still = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const paths = [route(["q", "rw", "bm", "fuse", "rr", "ctx", "gem", "chk", "ans"]), route(["q", "rw", "vec", "fuse", "rr", "ctx", "gem", "chk", "ans"])];
  return (
    <div className="overflow-x-auto rounded-xl card p-4 ring-1 ring-stone-200">
      <svg viewBox="-8 0 836 250" className="block w-full min-w-[720px]" role="img" aria-label="Question, rewrite, BM25 and vector search, fusion, rerank, context, Gemini, check, answer">
        {EDGES.map(([a, b], i) => (
          <line key={i} x1={at(a).x} y1={at(a).y} x2={at(b).x} y2={at(b).y} stroke="#d6d3d1" strokeWidth={1.5} strokeDasharray="4 5" />
        ))}
        {!still && paths.flatMap((d, p) => [0, 1, 2].map((k) => (
          <circle key={`${p}-${k}`} r={4.5} fill={p ? "#7c3aed" : "#0a6cf0"} opacity={0.85}>
            <animateMotion dur="7s" repeatCount="indefinite" begin={`-${k * 2.33 + p * 1.1}s`} path={d} />
          </circle>
        )))}
        {NODES.map((n) => (
          <g key={n.id}>
            <rect x={n.x - 74} y={n.y - 24} width={148} height={48} rx={8} fill="white" stroke="#d6d3d1" strokeWidth={1} />
            <circle cx={n.x - 60} cy={n.y} r={4} fill={n.tint} />
            <text x={n.x - 50} y={n.y - 3} fontSize={13} fontWeight={600} fill="#1c1917">{n.label}</text>
            <text x={n.x - 50} y={n.y + 13} fontSize={9.5} fill="#78716c">{n.sub}</text>
          </g>
        ))}
      </svg>
      <div className="mt-2 text-xs text-stone-500">Access control runs inside both searches, before ranking: a taxpayer never retrieves another person's return. Optional caches can skip whole steps.</div>
    </div>
  );
}

// ------------------------------------------------------------------ setup
const QUICK: { title: string; why: string; code: string }[] = [
  { title: "Install", why: "Python 3.13 and Node 22. Packages for the notebooks, backend and UI.",
    code: "python -m venv .venv\n.\\.venv\\Scripts\\Activate.ps1\npip install -r requirements.txt\ncd frontend; npm install; cd .." },
  { title: "Add your Gemini key", why: "Free from Google AI Studio. Used only to write answers; embeddings run locally.",
    code: "copy .env.example .env\n# open .env and set:\nGOOGLE_API_KEY=your-key-here" },
  { title: "Build the data, once", why: "Scrapes the official sources, chunks them and builds the vector index (data/ is not in git).",
    code: "cd notebooks\n..\\.venv\\Scripts\\jupyter nbconvert --to notebook --execute --inplace 00_setup_and_data.ipynb\n..\\.venv\\Scripts\\jupyter nbconvert --to notebook --execute --inplace 02_document_parsing_and_chunking.ipynb\n..\\.venv\\Scripts\\jupyter nbconvert --to notebook --execute --inplace 03_embeddings_and_hybrid_search.ipynb\ncd .." },
  { title: "Run the app", why: "Backend on :8000 in a new window, this UI on :5173.", code: ".\\scripts\\dev.ps1" },
];

function QuickStart() {
  return (
    <div className="space-y-2.5">
      {QUICK.map((s, i) => (
        <div key={s.title} className="rounded-xl card p-3.5 ring-1 ring-stone-200">
          <div className="flex items-center gap-2.5">
            <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-stone-900 font-mono text-xs font-semibold text-white">{i + 1}</span>
            <div className="text-sm font-semibold text-stone-900">{s.title}</div>
          </div>
          <div className="mt-1 pl-9.5 text-xs text-stone-500">{s.why}</div>
          <div className="mt-2 pl-9.5"><CodeBlock code={s.code} /></div>
        </div>
      ))}
      <div className="px-1 text-2xs text-stone-500">Windows PowerShell shown; the README has the macOS/Linux versions.</div>
    </div>
  );
}

const STATUS: Record<SetupCheck["status"], { icon: string; ring: string; text: string }> = {
  ok: { icon: "✓", ring: "bg-emerald-500 text-white", text: "text-emerald-700" },
  warn: { icon: "!", ring: "bg-amber-500 text-white", text: "text-amber-700" },
  missing: { icon: "✕", ring: "bg-rose-500 text-white", text: "text-rose-700" },
  optional: { icon: "○", ring: "bg-stone-200 text-stone-500", text: "text-stone-500" },
};

function Checks({ setup, loading, onRefresh }: { setup: Setup; loading: boolean; onRefresh: () => void }) {
  const groups: [string, SetupCheck[]][] = [["Needed", setup.checks.filter((c) => c.required)], ["Nice to have", setup.checks.filter((c) => !c.required)]];
  return (
    <div className="rounded-xl card p-4 ring-1 ring-stone-200">
      <div className="mb-2 flex items-center justify-between">
        <div className="text-small font-semibold text-stone-800">Live check of this machine</div>
        <button type="button" onClick={onRefresh} className="flex items-center gap-1.5 rounded-md px-2.5 py-1 text-2xs font-medium text-stone-700 ring-1 ring-stone-300 hover:bg-stone-50">
          {loading ? <Spinner className="size-3" /> : <Icon name="loop" className="size-3" />} Check again
        </button>
      </div>
      {groups.map(([name, list]) => (
        <div key={name} className="mt-3">
          <div className="mb-1.5 text-2xs font-medium text-stone-500">{name}</div>
          <div className="space-y-1.5">
            {list.map((c) => <CheckRow key={c.id} c={c} />)}
          </div>
        </div>
      ))}
      <div className="mt-3 text-2xs text-stone-500">Keys are never shown here: the backend only reports whether one is set.</div>
    </div>
  );
}

function CheckRow({ c }: { c: SetupCheck }) {
  const s = STATUS[c.status];
  const [open, setOpen] = useState(c.status === "missing" || c.status === "warn");
  return (
    <div className="rounded-lg bg-stone-50 px-3 py-2 ring-1 ring-stone-200">
      <button type="button" onClick={() => setOpen(!open)} className="flex w-full items-start gap-2.5 text-left">
        <span className={`mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full text-2xs font-bold ${s.ring}`}>{s.icon}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-small font-semibold text-stone-800">{c.label}</span>
          <span className="block text-xs text-stone-500">{c.detail}</span>
        </span>
        {(c.fix || c.link || c.id === "key") && <Icon name="chevron" className={`mt-1 size-3.5 text-stone-400 transition-transform ${open ? "rotate-90" : ""}`} />}
      </button>
      {open && (c.fix || c.link || c.id === "key") && (
        <div className="mt-2 space-y-2 pl-7.5">
          {c.fix && <CodeBlock code={c.fix} />}
          <div className="flex flex-wrap items-center gap-2">
            {c.id === "key" && c.status === "ok" && <KeyTestButton />}
            {c.link && <a href={c.link} target="_blank" rel="noreferrer" className="text-xs font-medium text-accent hover:underline">{c.id === "key" ? "Get a free key at Google AI Studio ↗" : "Open ↗"}</a>}
          </div>
        </div>
      )}
    </div>
  );
}

function KeyTestButton() {
  const [state, setState] = useState<{ loading: boolean; result?: KeyTest; error?: string }>({ loading: false });
  const run = () => {
    setState({ loading: true });
    api.testKey().then((result) => setState({ loading: false, result })).catch((e) => setState({ loading: false, error: String(e.message ?? e) }));
  };
  const r = state.result;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" onClick={run} disabled={state.loading} className="btn-primary flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold">
        {state.loading && <Spinner className="size-3" />} Test key
      </button>
      {r?.ok && <span className="text-xs text-emerald-700">✓ Google accepted the key and {r.display_name} is available. That was a metadata request: no tokens, not a Gemini call.</span>}
      {r && !r.ok && <span className="text-xs text-rose-700">✕ {r.message}</span>}
      {state.error && <span className="text-xs text-rose-700">✕ {state.error}</span>}
      {!r && !state.error && <span className="text-2xs text-stone-500">Asks Google for the model's details: no tokens, not counted as a Gemini call.</span>}
    </div>
  );
}

function Offline({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="rounded-xl card p-5 ring-1 ring-stone-200">
      <div className="flex items-center gap-2.5">
        <span className="flex size-6 items-center justify-center rounded-full bg-rose-500 text-xs font-bold text-white">✕</span>
        <div className="text-sm font-semibold text-stone-900">The backend isn't reachable</div>
      </div>
      <p className="mt-2 text-small text-stone-600">
        The live checks come from the backend on port 8000. Start it from the repo root; it needs the data from step 3 (notebooks 00, 02 and 03).
        A missing API key does <b>not</b> stop it: it starts, and this page then says what is left.
      </p>
      <div className="mt-3"><CodeBlock code={".\\scripts\\dev.ps1\n# or just the backend:\n.\\.venv\\Scripts\\uvicorn backend.app.main:app --port 8000"} /></div>
      <div className="mt-3 flex items-center gap-3">
        <button type="button" onClick={onRetry} className="btn-primary rounded-md px-4 py-1.5 text-xs font-semibold">Try again</button>
        <span className="truncate text-2xs text-stone-500">{message}</span>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ tour
const TOUR: { tab: Tab; title: string; icon: string; text: string; points: string[] }[] = [
  { tab: "chat", title: "Chat",
    icon: "chat",
    text: "Ask in plain English as one of four people: two taxpayers, a CA advisor or an admin. Answers stream in with citations.",
    points: ["Open “What happened” to see every step: scores, filters, reranks, tokens", "Pick a pipeline, from naive RAG to agentic", "Sessions survive restarts (LangGraph + SQLite)"] },
  { tab: "experiments", title: "Experiments",
    icon: "flask",
    text: "Build named pipelines from blocks, run your own question on several to compare them, or score them on the golden questions.",
    points: ["Precision, recall, MRR and NDCG, drawn on a metrics map", "Retrieval-only runs cost 0 Gemini calls", "Every run saved, compared side by side"] },
  { tab: "data", title: "Data",
    icon: "database",
    text: "Follow the knowledge base step by step: documents, chunks, embeddings, indexes, hashes, caches and the golden set.",
    points: ["Six indexes animated: Flat, IVF, HNSW, PQ, TF-IDF, BM25", "How each step is stored, written and read back", "Cache keys per user, and why they differ"] },
  { tab: "guide", title: "Guide",
    icon: "book",
    text: `One lesson per notebook, eleven in all, with ${LAB_COUNT} visual labs and animated diagrams.`,
    points: ["LIVE labs run on the real index", "Click any diagram step to see what it does", "What to try when a number is bad"] },
];

function Tour({ onTab }: { onTab: (t: Tab) => void }) {
  return (
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
      {TOUR.map((t) => (
        <button key={t.tab} type="button" onClick={() => onTab(t.tab)}
          className="group flex flex-col rounded-xl card p-4 text-left ring-1 ring-stone-200 transition hover:ring-stone-300">
          <IconTile name={t.icon} size="lg" tone="bg-accent/10 text-accent" />
          <span className="mt-3 text-[15px] font-semibold text-stone-900">{t.title}</span>
          <span className="mt-1 text-small leading-relaxed text-stone-600">{t.text}</span>
          <ul className="mt-3 space-y-1.5">
            {t.points.map((p) => <li key={p} className="flex gap-2 text-xs text-stone-500"><span className="mt-1.5 size-1 shrink-0 rounded-full bg-stone-400" />{p}</li>)}
          </ul>
          <span className="mt-auto flex items-center gap-1 pt-4 text-xs font-medium text-accent">Open {t.title}<Icon name="arrowright" className="size-3.5" /></span>
        </button>
      ))}
    </div>
  );
}

function Stack({ models }: { models?: Setup["models"] }) {
  const items = ["LangGraph", "LangChain", "FastAPI", "React 19 + Vite", "Tailwind CSS v4", "React Flow", "Chroma (HNSW)", "fastembed · bge-small", "rank-bm25", "FlashRank", models?.llm ?? "Gemini", "RAGAS", "SQLite"];
  return (
    <div className="rounded-2xl bg-stone-950 p-5 ring-1 ring-stone-900">
      <div className="text-xs font-medium text-stone-400">Built with</div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {items.map((s) => <span key={s} className="rounded-md bg-white/[0.06] px-2 py-0.5 font-mono text-2xs text-stone-200 ring-1 ring-white/10">{s}</span>)}
      </div>
      <p className="mt-3 text-xs leading-relaxed text-stone-400">
        Embeddings and reranking run locally on the CPU, so the Gemini quota ({models?.daily_limit ?? 500} requests a day{models?.llm_rpm ? `, ${models.llm_rpm} a minute` : ""}) goes only to answers. Change the model and limits in .env (Home lists the lines). The header shows how many this app has used today.
      </p>
    </div>
  );
}
