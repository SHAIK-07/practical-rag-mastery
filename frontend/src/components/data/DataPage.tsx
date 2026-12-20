// The Data tab: the knowledge base step by step, from the downloaded documents to the indexes, hashes, caches and the
// golden set (notebooks 00–03 and 10). Each step says what happens, how it is stored, and how it is written and read
// back, with real examples. Details open in the side drawer. Admin view: shows everything.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api } from "../../api";
import type { DataOverview } from "../../types";
import { Drawer } from "../Drawer";
import { Icon } from "../Icon";
import { Markdown } from "../Markdown";
import { AccessBadge, YearBadge } from "../ui";
import { Hash, KV, Loading, Panel, SearchBox, fmtBytes, fmtN, useData, useDebounced, type Nav, type Section } from "./common";
import { CacheView, EmbeddingsView, GoldenView, HashesView } from "./DataViews";
import { Glyph, StepIcon } from "./icons";
import { IndexExplorer } from "./IndexViz";
import { CacheExplainView, Code, HashExample, JsonBox, StepIntro, useExampleChunk } from "./Journey";

type Step = { id: Section; n?: number; label: string; about: string; group: string };
const STEPS: Step[] = [
  { id: "overview", label: "Overview", about: "the whole journey on one page", group: "" },
  { id: "files", n: 1, label: "Documents", about: "the original sources, as downloaded", group: "Build the knowledge base" },
  { id: "chunks", n: 2, label: "Chunks", about: "documents split into searchable pieces", group: "Build the knowledge base" },
  { id: "embeddings", n: 3, label: "Embeddings", about: "384 numbers per chunk", group: "Build the knowledge base" },
  { id: "indexes", n: 4, label: "Indexes", about: "Flat · IVF · HNSW · PQ · TF-IDF · BM25", group: "Build the knowledge base" },
  { id: "hashes", n: 5, label: "Hashes", about: "what changed, so only that is redone", group: "Keep it fresh and fast" },
  { id: "cache", n: 6, label: "Cache", about: "work reused, with safe keys", group: "Keep it fresh and fast" },
  { id: "golden", n: 7, label: "Golden set", about: "the answer key for the metrics", group: "Measure it" },
];

type Open = { kind: "file" | "chunk" | "embedding"; id: string } | null;

export function DataPage() {
  const [section, setSection] = useState<Section>(() => {
    const s = localStorage.getItem("data-section") as Section;
    return STEPS.some((x) => x.id === s) ? s : "overview";
  });
  const [open, setOpen] = useState<Open>(null);
  useEffect(() => { localStorage.setItem("data-section", section); }, [section]);
  const overview = useData(() => api.data.overview(), "overview");
  const nav: Nav = useMemo(() => ({
    go: setSection,
    file: (path) => setOpen({ kind: "file", id: path }),
    chunk: (id) => setOpen({ kind: "chunk", id }),
    embedding: (id) => setOpen({ kind: "embedding", id }),
  }), []);
  const o = overview.data;
  const count: Partial<Record<Section, string>> = o ? {
    files: fmtN(o.raw.official ?? o.raw.documents), chunks: fmtN(o.chunks.count), embeddings: fmtN(o.vectors.count), indexes: "6",
    cache: fmtN(Object.values(o.app_cache.namespaces).reduce((n, s) => n + s.entries, 0) + o.app_cache.query_vectors),
    golden: String(o.golden.questions),
  } : {};
  const active = STEPS.findIndex((s) => s.id === section);
  const line = useRail(active);

  return (
    <div className="flex h-full min-h-0 gap-3">
      <aside className="glass flex w-60 shrink-0 flex-col overflow-y-auto rounded-2xl p-3">
        <div className="px-2 pb-2 text-2xs leading-snug text-stone-500">How the knowledge base is built, step by step. <b className="text-stone-600">Admin view</b>: private returns (synthetic) included.</div>
        <div ref={line.root} className="relative">
          {/* the rail: a line from the first badge to the last, measured from the badges themselves, filled up to the current step */}
          {line.pos && <>
            <div className="absolute w-px bg-stone-200" style={{ left: line.pos.x - 1, top: line.pos.top, height: line.pos.full }} />
            <div className="absolute w-px bg-stone-900 transition-[height] duration-300"
              style={{ left: line.pos.x - 1, top: line.pos.top, height: line.pos.fill }} />
          </>}
          {STEPS.map((s, i) => (
            <div key={s.id}>
              {s.group && s.group !== STEPS[i - 1]?.group && <div className="ml-12 mt-3 pb-0.5 text-2xs font-medium text-stone-500">{s.group}</div>}
              <button type="button" onClick={() => setSection(s.id)}
                aria-current={section === s.id ? "step" : undefined}
                className={`relative flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors ${section === s.id ? "bg-white/85 shadow-[inset_0_1px_0_white,0_1px_3px_rgb(15_23_42/0.08)] ring-1 ring-stone-900/[0.06]" : "hover:bg-white/50"}`}>
                <span ref={(el) => { line.badges.current[i] = el; }}
                  className={`relative z-10 flex size-8 shrink-0 items-center justify-center tile rounded-lg transition-colors ${section === s.id ? "bg-stone-900 text-white" : i <= active ? "bg-white text-stone-800" : "bg-white/60 text-stone-500"}`}>
                  <Glyph id={s.id} className="size-4" />
                  {s.n && <span className="absolute -right-1.5 -bottom-1.5 flex size-4 items-center justify-center rounded-full card font-mono text-[10px] font-semibold text-stone-600 ring-1 ring-stone-300">{s.n}</span>}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 text-small font-semibold text-stone-800">{s.label}
                    {count[s.id] && <span className="font-mono text-2xs font-normal text-stone-500">{count[s.id]}</span>}
                  </span>
                  <span className="block truncate text-2xs text-stone-500">{s.about}</span>
                </span>
              </button>
            </div>
          ))}
        </div>
        {o && (
          <div className="mt-auto rounded-lg bg-stone-50 p-2.5 text-2xs text-stone-500 ring-1 ring-stone-200">
            index version <Hash value={o.chunks.index_version} n={16} />
            <div className="mt-1">a hash of every chunk id + text; it changes when any chunk changes, and every cache key includes it.</div>
          </div>
        )}
      </aside>

      <main className="glass min-w-0 flex-1 overflow-y-auto rounded-2xl p-5">
        <div key={section} className="animate-fade-in space-y-4">
          {section === "overview" && <Overview data={o} state={overview} nav={nav} />}
          {section === "files" && <DocumentsStep nav={nav} />}
          {section === "chunks" && <ChunksStep nav={nav} />}
          {section === "embeddings" && <EmbeddingsStep nav={nav} />}
          {section === "indexes" && <IndexesStep />}
          {section === "hashes" && <HashesStep nav={nav} />}
          {section === "cache" && <CacheStep onChange={overview.reload} />}
          {section === "golden" && <GoldenStep nav={nav} />}
          {active > 0 && active < STEPS.length - 1 && (
            <button type="button" onClick={() => setSection(STEPS[active + 1].id)}
              className="flex w-full items-center gap-3 rounded-lg btn-secondary px-4 py-3 text-left ring-1 ring-stone-200 transition hover:bg-white hover:ring-stone-300">
              <span className="text-2xs text-stone-500">Next step</span>
              <span className="text-small font-semibold text-stone-800">{STEPS[active + 1].n}. {STEPS[active + 1].label}</span>
              <span className="text-xs text-stone-500">{STEPS[active + 1].about}</span>
              <Icon name="arrowright" className="ml-auto size-4 text-stone-500" />
            </button>
          )}
        </div>
      </main>

      {open && (
        <Drawer wide onClose={() => setOpen(null)}
          title={<span className="flex items-center gap-2"><StepIcon size="sm" id={open.kind === "file" ? "files" : open.kind === "chunk" ? "chunks" : "embeddings"} /><span className="truncate font-mono text-xs text-stone-600">{open.id}</span></span>}>
          {open.kind === "file" && <FileDetail path={open.id} nav={nav} />}
          {open.kind === "chunk" && <ChunkDetail id={open.id} nav={nav} />}
          {open.kind === "embedding" && <EmbeddingsView id={open.id} onPick={(id) => setOpen({ kind: "embedding", id })} nav={nav} />}
        </Drawer>
      )}
    </div>
  );
}

/** Positions the rail line from the real badge centres, so it stays on them whatever the font size or zoom. */
function useRail(active: number) {
  const root = useRef<HTMLDivElement>(null);
  const badges = useRef<(HTMLSpanElement | null)[]>([]);
  const [pos, setPos] = useState<{ x: number; top: number; full: number; fill: number } | null>(null);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const measure = () => {
      const box = el.getBoundingClientRect();
      const centre = (b: HTMLElement) => { const r = b.getBoundingClientRect(); return { x: r.left - box.left + r.width / 2, y: r.top - box.top + r.height / 2 }; };
      const all = badges.current.filter((b): b is HTMLSpanElement => !!b);
      if (all.length < 2) return;
      const first = centre(all[0]), last = centre(all[all.length - 1]), now = centre(badges.current[active] ?? all[0]);
      setPos({ x: first.x, top: first.y, full: last.y - first.y, fill: Math.max(0, now.y - first.y) });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [active]);
  return { root, badges, pos };
}

// ------------------------------------------------------------------ overview
function Overview({ data: o, state, nav }: { data: DataOverview | null; state: { loading: boolean; error: string }; nav: Nav }) {
  if (!o) return <Loading {...state} />;
  const caches = Object.values(o.app_cache.namespaces).reduce((n, s) => n + s.entries, 0);
  const flow: { section: Section; n: number; title: string; value: string; sub: string; how: string }[] = [
    { section: "files", n: 1, title: "Documents", value: `${fmtN(o.raw.official ?? o.raw.documents)} official`,
      sub: `${o.raw.synthetic ? `+ ${o.raw.synthetic} synthetic returns · ` : ""}${fmtN(o.raw.files)} files · ${fmtBytes(o.raw.bytes)}`, how: "scraped by notebook 00" },
    { section: "chunks", n: 2, title: "Chunks", value: fmtN(o.chunks.count), sub: `${fmtBytes(o.chunks.bytes)} · chunks.jsonl`, how: "split by notebook 02" },
    { section: "embeddings", n: 3, title: "Embeddings", value: `${fmtN(o.vectors.count)} × ${o.vectors.dims}`, sub: o.vectors.model, how: "notebook 03" },
    { section: "indexes", n: 4, title: "Indexes", value: "HNSW + BM25", sub: `${fmtBytes(o.vectors.bytes)} · Chroma`, how: "+ Flat, IVF, PQ, TF-IDF to compare" },
    { section: "hashes", n: 5, title: "Hashes", value: o.manifest.exists ? `${fmtN(o.manifest.files)} sha256` : "not built", sub: "manifest + index records", how: "notebook 10" },
    { section: "cache", n: 6, title: "Caches", value: `${fmtN(o.embedding_cache.vectors)} + ${fmtN(caches + o.app_cache.query_vectors)}`, sub: "corpus vectors + app entries", how: "notebook 10" },
    { section: "golden", n: 7, title: "Golden set", value: `${o.golden.questions} questions`, sub: o.golden.labels.fresh ? "labels fresh" : "labels stale", how: "evidence + relevant chunk ids" },
  ];
  const maxFolder = Math.max(...o.raw.folders.map((f) => f.bytes));
  return (
    <div className="space-y-4">
      <div>
        <div className="text-lg font-semibold tracking-tight text-stone-900">From a downloaded page to an answer you can measure</div>
        <div className="text-small text-stone-500">Each box is a real store on disk; follow the numbers. Steps 1–4 build what search runs on, 5–6 keep it fresh and avoid repeated work, 7 is the answer key the metrics use.</div>
      </div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-7">
        {flow.map((f) => (
          <button key={f.title} type="button" onClick={() => nav.go(f.section)}
            className="relative rounded-lg btn-secondary p-3 text-left ring-1 ring-stone-200 transition hover:bg-white hover:ring-stone-300">
            <div className="mb-2 flex items-center justify-between">
              <StepIcon id={f.section} />
              <span className="font-mono text-2xs text-stone-500">{f.n}</span>
            </div>
            <div className="text-2xs font-semibold text-stone-500">{f.title}</div>
            <div className="font-mono text-sm font-semibold tabular-nums text-stone-900">{f.value}</div>
            <div className="truncate text-2xs text-stone-500">{f.sub}</div>
            <div className="mt-1 text-2xs text-stone-500">{f.how}</div>
          </button>
        ))}
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <Panel title="Sources by folder" sub={o.raw.official != null ? `${fmtN(o.raw.official)} official documents + ${o.raw.synthetic} synthetic returns (a PDF and a JSON each): ${fmtN(o.raw.files)} files in all` : `${fmtN(o.raw.documents)} documents in the source indexes`}>
          <div className="space-y-2">
            {o.raw.folders.map((f) => (
              <button key={f.folder} type="button" onClick={() => nav.go("files")} className="block w-full text-left">
                <div className="flex justify-between text-xs"><span className="font-mono text-stone-700">{f.folder}/</span><span className="text-stone-500">{fmtN(f.files)} files · {fmtBytes(f.bytes)}</span></div>
                <div className="mt-0.5 h-1.5 overflow-hidden rounded-full bg-stone-100">
                  <div className="h-1.5 rounded-full bg-stone-700" style={{ width: `${(f.bytes / maxFolder) * 100}%` }} />
                </div>
              </button>
            ))}
          </div>
        </Panel>
        <Panel title="Cache and index files" sub="notebook 10 · rebuild with scripts/reindex.py">
          <KV rows={[
            ["corpus vectors", `${fmtN(o.embedding_cache.vectors)} in ${o.embedding_cache.file}${o.embedding_cache.exists ? ` (${fmtBytes(o.embedding_cache.bytes)})` : " (not built)"}`],
            ["index records", `${fmtN(o.records.count)} chunk id → text hash in ${o.records.file}`],
            ["query vectors", `${fmtN(o.app_cache.query_vectors)} in the app cache`],
            ...Object.entries(o.app_cache.namespaces).map(([ns, s]) => [ns, `${fmtN(s.entries)} entries · ${fmtN(s.hits)} hits · ${fmtBytes(s.bytes)}`] as [string, string]),
            ["golden labels", `${o.golden.labels.file} · ${o.golden.labels.fresh ? "fresh" : "stale: computed live"} (index ${o.golden.labels.labels_version ?? "—"})`],
          ]} />
        </Panel>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ 1 · documents
const FOLDERS = ["", "efiling_help", "itd_pdfs", "law", "private_itrs"];
const fileIcon = (p: string) => <Icon name={p.endsWith(".json") ? "braces" : "file"} className={`size-4 ${p.endsWith(".pdf") ? "text-rose-600" : "text-stone-500"}`} />;

function DocumentsStep({ nav }: { nav: Nav }) {
  const [q, setQ] = useState("");
  const [folder, setFolder] = useState("");
  const dq = useDebounced(q);
  const list = useData(() => api.data.files(dq, folder), `${dq}|${folder}`);
  const sample = useData(() => api.data.file("efiling_help/e-filing-services__ITR1-FAQ.md").catch(() => null), "doc-example");
  return (
    <>
      <StepIntro n={1} title="Documents: what we collected" io={["official websites", "524 files + one index of their metadata"]}
        what={<>Notebook 00 reads the e-Filing portal's and incometaxindia.gov.in's own sitemaps, downloads each page or PDF, converts HTML to Markdown, and records one metadata entry per document. Nothing here is invented; the only synthetic files are the private ITRs. Click any document to open it with its hash and its chunks.</>}
        stored={<>Files under <code>data/raw/</code> (Markdown, PDF, JSON). One entry per document in <code>corpus_index.json</code>; every later step reads documents through it.{sample.data && <JsonBox label="corpus_index.json · one entry" value={sample.data.meta} max={70} />}</>}
        save={<>Notebook 00, once (re-runs reuse the files):<Code>{`xml = polite_get(sitemap_url)\nfor url in pages(xml):\n    md = html_to_markdown(polite_get(url))\n    save(f"data/raw/efiling_help/{name}.md", md)\n    index.append({path, title, source_url, act,\n                  latest_ay, access_level, owner_id})`}</Code></>}
        read={<>Never by scanning folders: through the index, so metadata comes with the text.<Code>{`for doc in json.load("corpus_index.json"):\n    text = read(DATA_RAW / doc["path"])`}</Code></>} />
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-[16rem] flex-1"><SearchBox value={q} onChange={setQ} placeholder="Search file names and titles…" /></div>
          <div className="flex flex-wrap gap-1">
            {FOLDERS.map((f) => (
              <button key={f || "all"} type="button" onClick={() => setFolder(f)}
                className={`rounded-full px-2.5 py-0.5 text-2xs font-medium ring-1 transition ${folder === f ? "bg-accent text-white ring-accent" : "card text-stone-600 ring-stone-200 hover:bg-white"}`}>{f || "all"}</button>
            ))}
          </div>
          <span className="text-2xs text-stone-500">{list.data ? `${fmtN(list.data.length)} files` : ""}</span>
        </div>
        <Loading error={list.error} loading={list.loading && !list.data} />
        <div className="grid gap-1.5 md:grid-cols-2 2xl:grid-cols-3">
          {(list.data ?? []).slice(0, 300).map((f) => (
            <button key={f.path} type="button" onClick={() => nav.file(f.path)}
              className="lift block w-full rounded-2xl card px-3 py-2 text-left ring-1 ring-stone-200 hover:bg-white">
              <div className="flex items-center gap-1.5">
                {fileIcon(f.path)}
                <span className="min-w-0 flex-1 truncate text-small font-medium text-stone-800">{f.title || f.path.split("/").pop()}</span>
                <AccessBadge access={f.access} />
              </div>
              <div className="mt-0.5 flex items-center gap-2 text-2xs text-stone-500">
                <span className="truncate font-mono">{f.path}</span>
                <span className="ml-auto shrink-0">{fmtBytes(f.bytes)} · {f.chunks} chunks</span>
              </div>
            </button>
          ))}
        </div>
      </div>
    </>
  );
}

function FileDetail({ path, nav }: { path: string; nav: Nav }) {
  const d = useData(() => api.data.file(path), path);
  const [tab, setTab] = useState<"original" | "chunks">("original");
  if (!d.data) return <Loading error={d.error} loading={d.loading} />;
  const f = d.data;
  const meta = f.meta as Record<string, string>;
  return (
    <div className="space-y-3">
      <Panel title={meta.title || path.split("/").pop()} sub={path}
        right={<span className={`rounded-full px-2 py-0.5 text-2xs font-semibold ring-1 ${f.status === "unchanged" ? "bg-emerald-50 text-emerald-700 ring-emerald-200" : "bg-amber-50 text-amber-800 ring-amber-200"}`}>{f.status}</span>}>
        <KV rows={[
          ["sha256 now", <Hash value={f.sha256} n={24} />],
          ["in manifest", f.manifest_sha256 ? <Hash value={f.manifest_sha256} n={24} /> : "not hashed yet"],
          ["size", fmtBytes(f.bytes)],
          ["source", meta.source_url ? <a href={meta.source_url} target="_blank" rel="noreferrer" className="text-accent hover:underline">{meta.source_url}</a> : ""],
          ["type · access", <span className="flex flex-wrap items-center gap-1">{meta.source_type} <AccessBadge access={meta.access_level} /> {meta.owner_id && meta.owner_id !== "shared" ? <span className="font-mono text-2xs">owner {meta.owner_id}</span> : null}</span>],
          ["act · years", <span className="flex items-center gap-1">{meta.act || ""} <YearBadge year={meta.latest_ay} /> <span className="text-stone-500">{meta.assessment_years}</span></span>],
          ["retrieved on", meta.retrieved_on],
        ]} />
      </Panel>
      <div className="flex gap-1">
        {(["original", "chunks"] as const).map((t) => (
          <button key={t} type="button" onClick={() => setTab(t)}
            className={`rounded-full px-3 py-1 text-xs font-medium ring-1 transition ${tab === t ? "bg-white text-stone-900 shadow-sm ring-black/10" : "text-stone-500 ring-transparent hover:bg-white"}`}>
            {t === "original" ? "Original content" : `Its chunks (${f.chunks.length})`}
          </button>
        ))}
      </div>
      {tab === "original" ? (
        f.suffix === ".pdf" ? (
          <iframe title={path} src={api.data.rawUrl(path)} className="h-[70vh] w-full rounded-2xl card ring-1 ring-stone-200" />
        ) : f.suffix === ".md" ? (
          <Panel><div className="prose-answer text-small"><Markdown text={f.text ?? ""} /></div></Panel>
        ) : (
          <Panel><pre className="overflow-auto text-2xs leading-relaxed text-stone-700">{f.text}</pre></Panel>
        )
      ) : (
        <div className="space-y-1.5">
          {f.chunks.map((c, i) => (
            <button key={c.id} type="button" onClick={() => nav.chunk(c.id)}
              className="block w-full rounded-2xl card px-3 py-2 text-left ring-1 ring-stone-200 transition hover:bg-white hover:shadow-sm">
              <div className="flex items-center gap-2 text-2xs text-stone-500">
                <span className="font-mono text-stone-700">#{i + 1}</span>
                {c.section ? <span>S{String(c.section)}</span> : null}
                <span className="truncate font-mono">{c.id}</span>
                <span className="ml-auto shrink-0">{c.tokens} tokens</span>
              </div>
              <div className="line-clamp-2 text-xs text-stone-700">{c.snippet}</div>
            </button>
          ))}
          {!f.chunks.length && <div className="text-sm text-stone-500">No chunks: {path.endsWith(".json") ? "the JSON twin of a synthetic return (the PDF is chunked)." : "this file is not in the chunk set."}</div>}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ 2 · chunks
function ChunksStep({ nav }: { nav: Nav }) {
  const [q, setQ] = useState("");
  const [page, setPage] = useState(0);
  const dq = useDebounced(q);
  useEffect(() => setPage(0), [dq]);
  const list = useData(() => api.data.chunks(dq, "", page * 48, 48), `${dq}|${page}`);
  const exampleId = useExampleChunk();
  const ex = useData(() => (exampleId ? api.data.chunk(exampleId) : Promise.resolve(null)), exampleId ?? "none");
  const total = list.data?.total ?? 0;
  return (
    <>
      <StepIntro n={2} title="Chunks: what search actually looks at" io={["524 documents", "4,912 chunks with metadata"]}
        what={<>Notebook 02 cuts each document where the document itself is structured: Act sections, FAQ questions, Markdown headings, PDF pages. Every chunk starts with a context header (Act + section, page › question, or title), so it still makes sense alone, and carries the document's metadata (access level, year, Act) for filtering.</>}
        stored={<>One JSON object per line in <code>data/chunks/chunks.jsonl</code>; the id is <code>path#page#n</code>.{ex.data && <JsonBox label="chunks.jsonl · one line" value={{ id: ex.data.id, text: ex.data.text, metadata: ex.data.metadata }} max={110} />}</>}
        save={<Code>{`for doc in corpus_index:\n    for piece in split_by_structure(doc):     # sections, FAQs, headings\n        text = context_header(doc, piece) + piece\n        write_jsonl({"id": f"{path}#{page}#{n}", "text": text,\n                     "metadata": {**doc_meta, "section": …}})`}</Code>}
        read={<>Loaded once into memory, looked up by id (citations, the trace, the reranker):<Code>{`chunks = {c["id"]: c for c in map(json.loads, open("chunks.jsonl"))}\nchunks["efiling_help/…md#0#257"]["text"]`}</Code></>} />
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-[16rem] flex-1"><SearchBox value={q} onChange={setQ} placeholder="Search chunk text or id (e.g. 80CCD(1B), section 202)…" /></div>
          <span className="text-2xs text-stone-500">{fmtN(total)} chunks</span>
          <span className="flex items-center gap-1 text-2xs text-stone-500">
            <button type="button" disabled={page === 0} onClick={() => setPage(page - 1)} className="rounded-full px-2 py-0.5 ring-1 ring-black/10 disabled:opacity-30">◀</button>
            {page + 1} / {Math.max(1, Math.ceil(total / 48))}
            <button type="button" disabled={(page + 1) * 48 >= total} onClick={() => setPage(page + 1)} className="rounded-full px-2 py-0.5 ring-1 ring-black/10 disabled:opacity-30">▶</button>
          </span>
        </div>
        <Loading error={list.error} loading={list.loading && !list.data} />
        <div className="grid gap-1.5 md:grid-cols-2 2xl:grid-cols-3">
          {(list.data?.rows ?? []).map((c) => (
            <button key={c.id} type="button" onClick={() => nav.chunk(c.id)}
              className="lift block w-full rounded-2xl card px-3 py-2 text-left ring-1 ring-stone-200 hover:bg-white">
              <div className="flex items-center gap-1.5 text-2xs">
                <span className="min-w-0 flex-1 truncate font-medium text-stone-800">{c.title || c.file}{c.section ? ` · S${c.section}` : ""}</span>
                <AccessBadge access={c.access} /><span className="text-stone-500">{c.tokens} tok</span>
              </div>
              <div className="line-clamp-2 text-xs text-stone-500">{c.snippet}</div>
            </button>
          ))}
        </div>
      </div>
    </>
  );
}

function ChunkDetail({ id, nav }: { id: string; nav: Nav }) {
  const d = useData(() => api.data.chunk(id), id);
  if (!d.data) return <Loading error={d.error} loading={d.loading} />;
  const c = d.data;
  const meta = c.metadata as Record<string, unknown>;
  return (
    <div className="space-y-3">
      <Panel title={String(meta.title ?? id)} sub={<span className="font-mono">{id}</span>}
        right={
          <div className="flex items-center gap-1">
            <button type="button" disabled={!c.prev} onClick={() => c.prev && nav.chunk(c.prev)} className="rounded-full px-2 py-0.5 text-xs ring-1 ring-black/10 disabled:opacity-30">◀</button>
            <span className="text-2xs text-stone-500">{c.position} / {c.of}</span>
            <button type="button" disabled={!c.next} onClick={() => c.next && nav.chunk(c.next)} className="rounded-full px-2 py-0.5 text-xs ring-1 ring-black/10 disabled:opacity-30">▶</button>
          </div>
        }>
        <div className="mb-3 flex flex-wrap gap-1.5">
          <button type="button" onClick={() => nav.embedding(id)} className="flex items-center gap-1.5 rounded-md btn-secondary px-2.5 py-1 text-2xs font-medium text-stone-700 ring-1 ring-stone-300 hover:bg-white"><Icon name="scatter" className="size-3.5" />See its embedding</button>
          <button type="button" onClick={() => nav.file(String(meta.path))} className="flex items-center gap-1.5 rounded-md btn-secondary px-2.5 py-1 text-2xs font-medium text-stone-700 ring-1 ring-stone-300 hover:bg-white"><Icon name="file" className="size-3.5" />Open the source document</button>
        </div>
        <KV rows={[
          ["text sha256", <Hash value={c.text_sha256} n={24} />],
          ["size", `${fmtN(c.tokens)} tokens · ${fmtN(c.chars)} characters`],
          ...Object.entries(meta).map(([k, v]) => [k, String(v ?? "")] as [string, string]),
        ]} />
      </Panel>
      <Panel title="Exact text sent to embedding, BM25 and the LLM" sub="it starts with the context header added in notebook 02">
        <pre className="overflow-auto whitespace-pre-wrap text-xs leading-relaxed text-stone-700">{c.text}</pre>
      </Panel>
    </div>
  );
}

// ------------------------------------------------------------------ 3 · embeddings
function EmbeddingsStep({ nav }: { nav: Nav }) {
  const exampleId = useExampleChunk();
  const [picked, setPicked] = useState<string | null>(null);
  const id = picked ?? exampleId;
  const ex = useData(() => (exampleId ? api.data.embedding(exampleId) : Promise.resolve(null)), exampleId ?? "none");
  const chunk = useData(() => (exampleId ? api.data.chunk(exampleId) : Promise.resolve(null)), `c-${exampleId}`);
  return (
    <>
      <StepIntro n={3} title="Embeddings: meaning as 384 numbers" io={["4,912 chunk texts", "4,912 vectors of 384 numbers"]}
        what={<>Notebook 03 runs <b>BAAI/bge-small-en-v1.5</b> locally (no API calls) on every chunk text. Texts with similar meaning get vectors pointing the same way, so “closest vector” means “closest meaning”. Questions are embedded with the same model, with a query prefix, at search time.</>}
        stored={<>In Chroma (<code>data/chroma_tax</code>), next to the text and the flat metadata, plus a copy in the embedding cache keyed by the text's hash.{ex.data && chunk.data && <JsonBox label="Chroma · one record" value={{ id: ex.data.id, embedding: ex.data.vector, document: chunk.data.text, metadata: chunk.data.metadata }} max={70} />}</>}
        save={<Code>{`vectors = model.embed(texts)              # passages, normalised\ncollection.add(ids=ids, embeddings=vectors,\n               documents=texts, metadatas=flat_meta)`}</Code>}
        read={<Code>{`q = model.query_embed(question)          # "query: " side of bge\ncollection.query(query_embeddings=[q], n_results=20,\n                 where=access_filter)   # filter, then HNSW search`}</Code>} />
      <Panel title="Inspect one chunk's vector" sub="the example is a chunk that answers G05; search to pick another">
        {id ? <EmbeddingsView id={id} onPick={setPicked} nav={nav} /> : <Loading error="" loading />}
      </Panel>
    </>
  );
}

// ------------------------------------------------------------------ 4 · indexes
function IndexesStep() {
  return (
    <>
      <StepIntro n={4} title="Indexes: finding the nearest without checking everything" io={["4,912 vectors + their words", "a structure that answers “nearest to this query?” fast"]}
        what={<>An index decides how vectors (or words) are laid out so a search touches as little as possible. <b>Exact kNN</b> (Flat) checks every vector. <b>ANN</b> indexes check a small part and accept missing a few: <b>IVF</b> by clusters, <b>HNSW</b> by a layered neighbour graph (what Chroma, and so the app, uses), <b>PQ</b> by compressing vectors. <b>TF-IDF</b> and <b>BM25</b> are inverted indexes of words (BM25 is the app's sparse search). Pick an index, press ▶, and watch one query go through it.</>}
        stored={<>Flat: one float matrix. IVF: centroids + one list per cluster. HNSW: vectors + a neighbour list per node and layer (Chroma's <code>data_level0.bin</code>, <code>link_lists.bin</code>). PQ: 8 bytes per vector + codebooks. TF-IDF/BM25: word → postings (chunk, count).</>}
        save={<>
          <b>Saved on disk:</b> Chroma's HNSW, in <code>data/chroma_tax</code> since notebook 03 (updated on every <code>add</code>/<code>upsert</code>, which is why the incremental sync in step 5 writes only changed chunks), and the Flat/IVF/PQ structures plus the HNSW drawing, built once per index version into <code>data/app/index_lab_*.pkl</code>.
          <b> Rebuilt at start:</b> BM25 and TF-IDF, from <code>chunks.jsonl</code> in about a second, as notebooks 04–09 do.</>}
        read={<>Every query: embed it → walk the index → top-k. The app's dense search is Chroma's HNSW; open any “Dense · HNSW” or “Sparse · BM25” step in a chat trace and press <b>How the index searched</b> to see this view for that query.</>} />
      <IndexExplorer />
    </>
  );
}

// ------------------------------------------------------------------ 5 · hashes
function HashesStep({ nav }: { nav: Nav }) {
  const exampleId = useExampleChunk();
  const h = useData(() => api.data.hashes(), "hashes-example");
  const file = h.data?.files.find((f) => f.path.endsWith("ITR1-FAQ.md")) ?? h.data?.files[0];
  return (
    <>
      <StepIntro n={5} title="Hashes: redo only what changed" io={["files and chunk texts", "a fingerprint for each; a plan of what to redo"]}
        what={<>A sha256 changes when even one byte changes, and never otherwise. Notebook 10 keeps a fingerprint of every source file (the manifest) and of every chunk in the index (the record manager). Re-running the pipeline then re-parses only changed files and re-embeds only changed chunks.</>}
        stored={<><code>data/cache/manifest.json</code>: path → sha256 + size. <code>index_records.sqlite</code>: chunk id → text hash.{file && <JsonBox label="manifest.json · one entry" value={{ path: file.path, sha256: file.sha256, bytes: file.bytes }} />}{h.data?.records.sample[0] && <JsonBox label="index_records · one row" value={{ collection: "tax_chunks", ...h.data.records.sample[0] }} />}</>}
        save={<Code>{`manifest = {p: sha256_file(p) for p in source_files()}\nrecords.upsert([(id, sha256(text)) for id, text in written])`}</Code>}
        read={<Code>{`diff = diff_manifest(saved, now)   # unchanged/changed/new/deleted\nplan = plan_sync(records, chunks)  # add/update/delete/unchanged\n# python scripts/reindex.py --dry-run`}</Code>} />
      <HashExample chunkId={exampleId} />
      <HashesView nav={nav} />
    </>
  );
}

// ------------------------------------------------------------------ 6 · cache
function CacheStep({ onChange }: { onChange: () => void }) {
  return (
    <>
      <StepIntro n={6} title="Caches: don't do the same work twice" io={["a question (and who asks it)", "a stored result, or a miss"]}
        what={<>Four caches sit in front of the expensive steps: the whole answer (semantic), the question's vector, the search results, and the LLM reply. A cache is only safe if its <b>key holds everything the result depends on</b>: the question, the settings, the index version, and who is asking (their access scope). Type a question below to see the four keys being built.</>}
        stored={<>The app's caches are in <code>data/app/cache.sqlite</code>: table <code>kv(ns, key, value, meta, hits)</code> for retrieval, LLM and semantic entries, and <code>embeddings</code> for query vectors. Corpus vectors are in <code>data/cache/embeddings.sqlite</code>.</>}
        save={<Code>{`key = sha256(json([queries, settings, scope, index_version]))\nkv.put("retrieval", key, {"candidates": ids, "scores": …})`}</Code>}
        read={<Code>{`hit = kv.get("retrieval", key)    # None → run the search\n# semantic: nearest stored question in the same scope,\n#           cosine ≥ 0.95 and guard terms (80C, 2026…) equal`}</Code>} />
      <CacheExplainView />
      <CacheView onChange={onChange} />
    </>
  );
}

// ------------------------------------------------------------------ 7 · golden set
function GoldenStep({ nav }: { nav: Nav }) {
  const golden = useData(() => api.data.golden(), "golden-example");
  const g = golden.data?.questions.find((q) => q.id === "G05");
  const qaEntry = g && {
    id: g.id, eval_type: g.eval_type, required_access: g.required_access, owner_id: g.owner_id,
    question: g.question, answer: g.answer, evidence: g.evidence, evidence_path: g.evidence_path
  };
  // labels_file is missing only from a backend started before this field existed
  const labelEntry = g && golden.data?.labels_file && { ...golden.data.labels_file, labels: { [g.id]: g.label_entry ?? "(not saved yet: worked out live)", "…": "12 more" } };
  return (
    <>
      <StepIntro n={7} title="Golden set: the answer key" io={["13 questions + evidence quotes", "the relevant chunk ids for each question"]}
        what={<>To score retrieval you need to know which chunks are right. Each golden question has an evidence sentence copied from a downloaded document; every chunk containing that sentence is relevant. With those ids, precision@k, recall@k, MRR and NDCG are simple counts: run a golden question on the Experiments board to see them drawn.</>}
        stored={<>Two files. <code>data/eval/golden_qa.json</code> is written by hand from the downloaded documents (notebook 00): the question, the answer and the evidence quote with its file. <code>data/eval/golden_labels.json</code> is computed (notebook 10 / <code>reindex.py</code>): the chunk ids that contain the quote, stamped with the index version.
          {qaEntry && <JsonBox label="golden_qa.json · one entry (G05)" value={qaEntry} max={140} />}
          {labelEntry && <JsonBox label="golden_labels.json · header + the same question" value={labelEntry} max={70} />}
          {golden.error && <div className="mt-1 text-2xs text-rose-600">{golden.error}</div>}</>}
        save={<>
          <Code>{`labels[q.id] = [c.id for c in chunks\n                if normalize(q.evidence) in normalize(c.text)]`}</Code>
          {g && (
            <div className="mt-2 space-y-1.5">
              <div className="text-2xs text-stone-500">For G05, the quote</div>
              <div className="rounded-lg bg-amber-50 px-2 py-1 text-xs italic text-amber-900 ring-1 ring-amber-200">“{g.evidence}”</div>
              <div className="text-2xs text-stone-500">is found in {g.relevant.length} chunk{g.relevant.length === 1 ? "" : "s"} (the same FAQ text appears in several ITR manuals), so all of them count as right:</div>
              <div className="space-y-1">
                {g.relevant.map((c) => (
                  <button key={c.id} type="button" onClick={() => nav.chunk(c.id)}
                    className="flex w-full items-center gap-2 rounded-lg bg-emerald-50/70 px-2 py-1 text-left ring-1 ring-emerald-200 hover:bg-emerald-50">
                    <span className="text-2xs font-bold text-emerald-700">✓</span>
                    <span className="truncate font-mono text-2xs text-emerald-900">{c.id}</span>
                  </button>
                ))}
              </div>
            </div>
          )}</>}
        read={<Code>{`relevant = set(labels[q.id])\nprecision_at_k = len(relevant & set(top_k)) / k\nrecall_at_k    = len(relevant & set(top_k)) / len(relevant)`}</Code>} />
      <GoldenView nav={nav} />
    </>
  );
}
