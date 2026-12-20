import { Children, isValidElement, memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api } from "../../api";
import { ErrorBoundary } from "../ErrorBoundary";
import { Markdown } from "../Markdown";
import { Icon, IconTile } from "../Icon";
import { Spinner } from "../ui";
import { useLab } from "./common";
import { LABS } from "./labs";
import { LESSONS, fallbackMeta, type LessonMeta } from "./lessons";

type GuideItem = { name: string; title: string; number: string; short: string; llm_calls: string | null };

const HOME = "README";

const slug = (s: string) => "h-" + s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "");
function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (isValidElement(node)) return textOf((node.props as { children?: ReactNode }).children);
  return "";
}
const metaFor = (name: string): LessonMeta => LESSONS[name] ?? fallbackMeta;

/* ------------------------------------------------------------------ page */
export function GuidePage({ lesson, onLesson }: { lesson: string; onLesson: (name: string) => void }) {
  const { data: all } = useLab<GuideItem[]>("/api/guides");
  const lessons = useMemo(() => (all ?? []).filter((g) => g.name !== HOME), [all]);
  const [md, setMd] = useState<{ name: string; text: string } | null>(null);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState(0);
  const [active, setActive] = useState("");
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setError("");
    api.guide(lesson).then((g) => setMd({ name: lesson, text: g.markdown })).catch((e) => setError(String(e.message ?? e)));
    scroller.current?.scrollTo({ top: 0 });
    setProgress(0);
  }, [lesson]);

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const p = el.scrollTop / Math.max(1, el.scrollHeight - el.clientHeight);
    setProgress(p);
    const anchors = [...el.querySelectorAll<HTMLElement>("[data-toc]")];
    let current = "";
    for (const a of anchors) if (a.getBoundingClientRect().top - el.getBoundingClientRect().top < 140) current = a.id;
    setActive(current);
  };

  const index = lessons.findIndex((g) => g.name === lesson);
  const item = lessons[index];
  const ready = md?.name === lesson;

  return (
    <div className="flex h-full min-h-0 gap-3">
      {/* lesson rail */}
      <aside className="glass hidden w-60 shrink-0 flex-col overflow-hidden rounded-2xl md:flex">
        <div className="border-b border-stone-200 px-4 py-3">
          <div className="text-small font-semibold text-stone-900">RAG field guide</div>
          <div className="mt-1 text-xs text-stone-500">
            {lessons.length} lessons · {lessons.reduce((a, g) => a + metaFor(g.name).labs.length, 0)} visual labs
          </div>
        </div>
        <nav className="flex-1 space-y-0.5 overflow-y-auto p-2">
          <RailItem active={lesson === HOME} onClick={() => onLesson(HOME)} icon="home" title="Overview" sub="the whole journey" />
          {lessons.map((g) => {
            const m = metaFor(g.name);
            return <RailItem key={g.name} active={lesson === g.name} onClick={() => onLesson(g.name)} icon={m.icon}
              title={g.short} sub={`Lesson ${g.number}${m.labs.length ? ` · ${m.labs.length} lab${m.labs.length > 1 ? "s" : ""}` : ""}`} />;
          })}
        </nav>
      </aside>

      {/* content */}
      <main className="glass relative min-w-0 flex-1 overflow-hidden rounded-2xl">
        <div className="absolute inset-x-0 top-0 z-10 h-0.5 bg-transparent">
          <div className="h-full bg-accent transition-[width] duration-150" style={{ width: `${progress * 100}%` }} />
        </div>
        <div ref={scroller} onScroll={onScroll} className="h-full overflow-y-auto scroll-smooth">
          {error && <div className="m-6 rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</div>}
          {!ready && !error && <div className="flex h-full items-center justify-center"><Spinner /></div>}
          {ready && md && (lesson === HOME
            ? <Landing key={HOME} lessons={lessons} markdown={md.text} onLesson={onLesson} />
            : <Lesson key={lesson} item={item} markdown={md.text} onLesson={onLesson}
                prev={index > 0 ? lessons[index - 1] : undefined} next={lessons[index + 1]} />)}
        </div>
      </main>

      {/* table of contents */}
      {ready && md && lesson !== HOME && (
        <Toc markdown={md.text} labs={metaFor(lesson).labs} active={active}
          onJump={(id) => scroller.current?.querySelector(`#${CSS.escape(id)}`)?.scrollIntoView({ behavior: "smooth", block: "start" })} />
      )}
    </div>
  );
}

function RailItem({ active, onClick, icon, title, sub }: {
  active: boolean; onClick: () => void; icon: string; title: string; sub: string;
}) {
  return (
    <button type="button" onClick={onClick} aria-current={active ? "page" : undefined}
      className={`flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors ${active ? "bg-white/85 shadow-[inset_0_1px_0_white,0_1px_3px_rgb(15_23_42/0.08)] ring-1 ring-stone-900/[0.06]" : "hover:bg-white/50"}`}>
      <IconTile name={icon} size="sm" tone={active ? "bg-stone-900 text-white" : "bg-stone-100 text-stone-600"} />
      <span className="min-w-0 flex-1">
        <span className={`block truncate text-small ${active ? "font-medium text-stone-900" : "text-stone-700"}`}>{title}</span>
        <span className="block text-2xs text-stone-500">{sub}</span>
      </span>
    </button>
  );
}

/* ------------------------------------------------------------------ one lesson */
function headings(markdown: string) {
  const out: { id: string; text: string; level: number }[] = [];
  let fence = false;
  for (const line of markdown.split("\n")) {
    if (line.startsWith("```")) fence = !fence;
    if (fence) continue;
    const m = /^(#{2,3})\s+(.*)$/.exec(line);
    if (m) {
      const text = m[2].replace(/[*`_]/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").trim();
      out.push({ id: slug(text), text, level: m[1].length });
    }
  }
  return out;
}

function Heading({ level, children }: { level: 2 | 3; children?: ReactNode }) {
  const id = slug(textOf(Children.toArray(children)).replace(/[*`_]/g, "").trim());
  const Tag = level === 2 ? "h2" : "h3";
  return <Tag id={id} data-toc className="scroll-mt-6">{children}</Tag>;
}

const HEADINGS = {
  h2: ({ children }: { children?: ReactNode }) => <Heading level={2}>{children}</Heading>,
  h3: ({ children }: { children?: ReactNode }) => <Heading level={3}>{children}</Heading>,
};

/* memo: the page re-renders on every scroll event (progress bar, TOC); the lesson itself must not. */
const Lesson = memo(function Lesson({ item, markdown, onLesson, prev, next }: {
  item?: GuideItem; markdown: string; onLesson: (n: string) => void; prev?: GuideItem; next?: GuideItem;
}) {
  const name = item?.name ?? "";
  const m = metaFor(name);
  const body = markdown.replace(/^# .*\n/, "");
  return (
    <article className="mx-auto max-w-5xl px-6 pt-8 pb-16 lg:px-10">
      {/* hero */}
      <header className="mb-8 border-b border-stone-200 pb-6">
        <div className="flex items-start gap-4">
          <IconTile name={m.icon} size="lg" />
          <div className="min-w-0">
            <div className="font-mono text-xs text-stone-500">Lesson {item?.number}</div>
            <h1 className="text-2xl leading-tight font-semibold tracking-tight text-stone-900">{item?.short}</h1>
            <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-stone-600">{m.line}</p>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {m.concepts.map((c) => (
                <span key={c} className="rounded-md bg-stone-100 px-2 py-0.5 text-xs text-stone-700">{c}</span>
              ))}
              {item?.llm_calls && <span className="rounded-md bg-violet-50 px-2 py-0.5 text-xs text-violet-700">notebook LLM calls: {item.llm_calls}</span>}
            </div>
          </div>
        </div>
      </header>

      {m.labs.length > 0 && (
        <section className="mb-10">
          <SectionTitle id="h-labs" kicker="See it" title="Visual labs" sub="Animations of each idea. LIVE labs run on this app's real index with local models: 0 Gemini calls." />
          <div className="space-y-5">
            {m.labs.map((id) => {
              const { Component } = LABS[id];
              return <div key={id} id={`lab-${id}`} data-toc className="scroll-mt-6"><ErrorBoundary compact label={LABS[id].title}><Component /></ErrorBoundary></div>;
            })}
          </div>
        </section>
      )}

      <section>
        <SectionTitle id="h-guide" kicker="Read it" title="The study guide" sub={`docs/concepts/${name}.md: problem, input → output, real results, and what to do if a number needs to improve.`} />
        <div className="prose-answer text-sm">
          <Markdown text={body} onGuide={onLesson}
            components={HEADINGS} />
        </div>
      </section>

      <nav className="mt-10 grid gap-3 sm:grid-cols-2">
        {prev ? <NavCard dir="prev" item={prev} onClick={() => onLesson(prev.name)} /> : <NavCard dir="prev" home onClick={() => onLesson(HOME)} />}
        {next ? <NavCard dir="next" item={next} onClick={() => onLesson(next.name)} /> : <NavCard dir="next" home onClick={() => onLesson(HOME)} />}
      </nav>
    </article>
  );
});

function SectionTitle({ id, kicker, title, sub }: { id: string; kicker: string; title: string; sub: string }) {
  return (
    <div id={id} data-toc className="mb-4 scroll-mt-6">
      <div className="text-2xs font-medium text-stone-500">{kicker}</div>
      <h2 className="text-lg font-semibold tracking-tight text-stone-900">{title}</h2>
      <p className="mt-0.5 text-small text-stone-500">{sub}</p>
    </div>
  );
}

function NavCard({ dir, item, home, onClick }: { dir: "prev" | "next"; item?: GuideItem; home?: boolean; onClick: () => void }) {
  const m = item ? metaFor(item.name) : null;
  return (
    <button type="button" onClick={onClick}
      className={`group flex items-center gap-3 rounded-lg card p-3.5 text-left ring-1 ring-stone-200 transition hover:ring-stone-300 ${dir === "next" ? "flex-row-reverse text-right" : ""}`}>
      <Icon name="chevron" className={`size-4 text-stone-400 ${dir === "prev" ? "rotate-180" : ""}`} />
      {m && <IconTile name={m.icon} />}
      <span className="min-w-0 flex-1">
        <span className="block text-2xs text-stone-500">{dir === "prev" ? "Previous" : "Next"}{item ? ` · lesson ${item.number}` : ""}</span>
        <span className="block truncate text-sm font-semibold text-stone-800">{home ? "Back to the overview" : item?.short}</span>
      </span>
    </button>
  );
}

function Toc({ markdown, labs, active, onJump }: { markdown: string; labs: string[]; active: string; onJump: (id: string) => void }) {
  const hs = useMemo(() => headings(markdown), [markdown]);
  const entry = (id: string, text: string, indent = 0) => (
    <button key={id} type="button" onClick={() => onJump(id)}
      className={`block w-full truncate border-l-2 py-1 text-left text-xs transition-colors ${indent ? "pl-5" : "pl-3"} ${active === id ? "border-stone-900 font-medium text-stone-900" : "border-transparent text-stone-500 hover:text-stone-800"}`}>
      {text}
    </button>
  );
  return (
    <aside className="glass hidden w-56 shrink-0 overflow-y-auto rounded-2xl p-4 xl:block">
      <div className="mb-2 text-2xs font-medium text-stone-500">On this page</div>
      {labs.length > 0 && entry("h-labs", "Visual labs")}
      {labs.map((id) => entry(`lab-${id}`, LABS[id as keyof typeof LABS].title, 1))}
      {entry("h-guide", "The study guide")}
      {hs.map((h) => entry(h.id, h.text, h.level === 3 ? 1 : 0))}
    </aside>
  );
}

/* ------------------------------------------------------------------ landing */
const Landing = memo(function Landing({ lessons, markdown, onLesson }: { lessons: GuideItem[]; markdown: string; onLesson: (n: string) => void }) {
  const { data: corpus } = useLab<{ chunks: number; documents: number; official_documents?: number }>("/api/lab/corpus");
  const labs = lessons.reduce((a, g) => a + metaFor(g.name).labs.length, 0);
  const nextUp = lessons[0];
  const body = markdown.replace(/^# .*\n/, "");
  const facts = [`${lessons.length} lessons`, `${labs} visual labs`,
    ...(corpus ? [`${(corpus.official_documents ?? corpus.documents).toLocaleString("en-IN")} official documents`, `${corpus.chunks.toLocaleString("en-IN")} chunks`] : [])];
  return (
    <div className="mx-auto max-w-4xl px-6 pt-10 pb-16 lg:px-10">
      <header className="mb-8">
        <h1 className="text-3xl font-semibold tracking-tight text-stone-900">The RAG field guide</h1>
        <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-stone-600">
          From a naive “embed, search, answer” pipeline to an agent that checks its own work, one concept at a time, on real
          Indian income-tax data. Each lesson has animations you can play and labs you can poke.
        </p>
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 font-mono text-xs text-stone-500">
          {facts.map((f) => <span key={f}>{f}</span>)}
          <span className="flex items-center gap-1.5"><span className="size-1.5 rounded-full bg-emerald-500" />labs run on this app's real index</span>
        </div>
        {nextUp && (
          <button type="button" onClick={() => onLesson(nextUp.name)} className="btn-primary mt-5 inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium">
            Start with lesson {nextUp.number}: {nextUp.short}<Icon name="arrowright" className="size-4" />
          </button>
        )}
      </header>

      <ol className="card mb-12 divide-y divide-stone-900/[0.06] overflow-hidden rounded-2xl ring-1 ring-stone-200">
        {lessons.map((g) => <LessonRow key={g.name} item={g} onClick={() => onLesson(g.name)} />)}
      </ol>

      <section>
        <div className="mb-4">
          <div className="text-2xs font-medium text-stone-500">Reference</div>
          <h2 className="text-lg font-semibold tracking-tight text-stone-900">About the notebooks</h2>
        </div>
        <div className="prose-answer text-sm">
          <Markdown text={body} onGuide={onLesson} />
        </div>
      </section>
    </div>
  );
});

function LessonRow({ item, onClick }: { item: GuideItem; onClick: () => void }) {
  const m = metaFor(item.name);
  return (
    <li>
      <button type="button" onClick={onClick} className="group flex w-full items-start gap-4 px-4 py-3.5 text-left transition-colors duration-200 hover:bg-white/75">
        <span className="w-6 pt-1.5 font-mono text-xs text-stone-500">{item.number}</span>
        <IconTile name={m.icon} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="text-sm font-semibold text-stone-900 transition-colors group-hover:text-accent">{item.short}</span>
            {m.labs.length > 0 && <span className="text-2xs text-stone-500">{m.labs.length} lab{m.labs.length > 1 ? "s" : ""}</span>}
          </span>
          <span className="mt-0.5 block text-small leading-relaxed text-stone-600">{m.line}</span>
          <span className="mt-1.5 flex flex-wrap gap-1">
            {m.concepts.slice(0, 5).map((c) => <span key={c} className="rounded bg-stone-100 px-1.5 py-px text-2xs text-stone-600">{c}</span>)}
          </span>
        </span>
        <Icon name="chevron" className="mt-1.5 size-4 text-stone-300 transition duration-200 group-hover:translate-x-0.5 group-hover:text-accent" />
      </button>
    </li>
  );
}
