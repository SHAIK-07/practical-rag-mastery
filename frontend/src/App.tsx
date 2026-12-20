import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, streamPost } from "./api";
import { ChatPanel } from "./components/ChatPanel";
import { ChunkDrawer, GuideDrawer } from "./components/Drawer";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { APP_NAME, APP_TAGLINE, Logo } from "./components/Logo";
import { PipelineBuilder } from "./components/PipelineBuilder";
import { SessionSidebar } from "./components/SessionSidebar";
import { Notice, SetupNeeded } from "./components/SetupNeeded";
import { Icon } from "./components/Icon";
import { AppContext, Spinner } from "./components/ui";

const Experiments = lazy(() => import("./components/Experiments").then((m) => ({ default: m.Experiments })));
const GuidePage = lazy(() => import("./components/guide/GuidePage").then((m) => ({ default: m.GuidePage })));
const DataPage = lazy(() => import("./components/data/DataPage").then((m) => ({ default: m.DataPage })));
const HomePage = lazy(() => import("./components/home/HomePage").then((m) => ({ default: m.HomePage })));

const TABS = ["home", "chat", "experiments", "data", "guide"] as const;
type Tab = (typeof TABS)[number];
const isTab = (t: string): t is Tab => (TABS as readonly string[]).includes(t);
const TAB_LABEL: Record<Tab, string> = { home: "Home", chat: "Chat", experiments: "Experiments", data: "Data", guide: "Guide" };
// The address bar names the page (#/experiments, #/guide/03_embeddings_and_hybrid_search), so a page can be linked
// from the README or a post, and Back works. localStorage is the fallback when the URL has no page.
function readRoute(): { tab: Tab; lesson: string } | null {
  const [t = "", l = ""] = location.hash.replace(/^#\/?/, "").split("/").map(decodeURIComponent);
  return isTab(t) ? { tab: t, lesson: t === "guide" ? l : "" } : null;
}
const routeHash = (tab: Tab, lesson: string) => `#/${tab}${tab === "guide" && lesson !== "README" ? `/${encodeURIComponent(lesson)}` : ""}`;
import type { Catalog, ChatTurn, Config, Golden, Health, Persona, Preset, Session, SessionDetail, StreamEvent, Usage } from "./types";

type DrawerState = { kind: "chunk"; id: string } | { kind: "guide"; name: string } | null;

function toChatTurns(detail: SessionDetail): ChatTurn[] {
  const turns: ChatTurn[] = detail.turns.map((t) => ({
    key: `t${t.turn}`, question: t.question, answer: t.answer, citations: t.citations ?? [], steps: t.steps, status: "done",
    llm_calls: t.llm_calls, ms: t.ms, persona: t.persona, config: t.config, route: t.route,
  }));
  if (detail.pending)
    turns.push({ key: `t${detail.pending.turn}`, question: detail.pending.question, answer: "", citations: [],
      steps: detail.pending.steps, status: "interrupted", ask: detail.pending.ask });
  return turns;
}

function applyEvent(turn: ChatTurn, e: StreamEvent): ChatTurn {
  switch (e.type) {
    case "step": return { ...turn, steps: [...turn.steps, e.step] };
    case "citations": return { ...turn, citations: e.citations };
    case "answer_reset": return { ...turn, answer: "" };
    case "token": return { ...turn, answer: turn.answer + e.text };
    case "interrupt": return { ...turn, status: "interrupted", ask: e.question };
    case "error": return { ...turn, status: "error", error: e.message };
    case "done":
      if (!("turn" in e)) return turn;
      return { ...turn, status: "done", answer: e.turn.answer, citations: e.turn.citations ?? turn.citations, llm_calls: e.turn.llm_calls,
        ms: e.turn.ms, persona: e.turn.persona, config: e.turn.config, route: e.turn.route };
    default: return turn;
  }
}

export default function App() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [presets, setPresets] = useState<Preset[]>([]);
  const [personas, setPersonas] = useState<Persona[]>([]);
  const [golden, setGolden] = useState<Golden[]>([]);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const [offline, setOffline] = useState("");
  const [sessions, setSessions] = useState<Session[]>([]);
  const [activeId, setActiveId] = useState<string | null>(() => localStorage.getItem("activeSession"));
  const [chats, setChats] = useState<Record<string, ChatTurn[]>>({});
  const [streaming, setStreaming] = useState<Set<string>>(new Set());
  const [tab, setTab] = useState<Tab>(() => readRoute()?.tab ?? (isTab(localStorage.getItem("tab") ?? "") ? localStorage.getItem("tab") as Tab : "home"));
  const [lesson, setLesson] = useState(() => {
    const r = readRoute();             // a link to #/guide opens the overview, whatever this browser saw last
    return r?.tab === "guide" ? r.lesson || "README" : localStorage.getItem("guide-lesson") || "README";
  });
  useEffect(() => { localStorage.setItem("tab", tab); }, [tab]);
  useEffect(() => { localStorage.setItem("guide-lesson", lesson); }, [lesson]);
  const firstRoute = useRef(true);
  useEffect(() => {
    const hash = routeHash(tab, lesson);
    if (location.hash !== hash) {
      if (firstRoute.current) history.replaceState(null, "", hash);
      else history.pushState(null, "", hash);
    }
    firstRoute.current = false;
    document.title = `${APP_NAME} · ${tab === "home" ? APP_TAGLINE : TAB_LABEL[tab]}`;
  }, [tab, lesson]);
  useEffect(() => {
    const onNav = () => {
      const r = readRoute();
      if (!r) return;
      setTab(r.tab);
      if (r.tab === "guide") setLesson(r.lesson || "README");
    };
    window.addEventListener("popstate", onNav);
    window.addEventListener("hashchange", onNav);
    return () => { window.removeEventListener("popstate", onNav); window.removeEventListener("hashchange", onNav); };
  }, []);
  const [drawer, setDrawer] = useState<DrawerState>(null);
  // the pipeline panel sits beside the chat on wide screens and floats over it below 1280px
  const [wide, setWide] = useState(() => matchMedia("(min-width: 1280px)").matches);
  useEffect(() => {
    const mq = matchMedia("(min-width: 1280px)");
    const on = () => setWide(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  const [showBuilder, setShowBuilder] = useState(() => matchMedia("(min-width: 1280px)").matches);
  useEffect(() => { setShowBuilder(wide); }, [wide]);
  const saveTimer = useRef<number | undefined>(undefined);

  const refreshUsage = useCallback(() => { api.usage().then(setUsage).catch(() => {}); }, []);
  const refreshSessions = useCallback(() => api.sessions().then(setSessions).catch(() => {}), []);

  const boot = useCallback(() => {
    Promise.all([api.health(), api.strategies(), api.presets(), api.personas(), api.golden(), api.sessions(), api.usage()])
      .then(([h, c, p, pe, g, s, u]) => {
        setHealth(h); setCatalog(c); setPresets(p); setPersonas(pe); setGolden(g); setSessions(s); setUsage(u); setOffline("");
        setActiveId((id) => (id && s.some((x) => x.id === id) ? id : s[0]?.id ?? null));
      })
      .catch((e) => setOffline(String(e.message ?? e)));
  }, []);
  useEffect(() => { boot(); }, [boot]);

  useEffect(() => {
    if (!activeId) return;
    localStorage.setItem("activeSession", activeId);
    if (chats[activeId] || streaming.has(activeId)) return;
    api.session(activeId).then((d) => setChats((c) => ({ ...c, [activeId]: toChatTurns(d) }))).catch(() => {});
  }, [activeId]); // eslint-disable-line react-hooks/exhaustive-deps

  const active = sessions.find((s) => s.id === activeId) ?? null;

  const updateLast = (sid: string, fn: (t: ChatTurn) => ChatTurn) =>
    setChats((c) => { const list = c[sid] ?? []; return list.length ? { ...c, [sid]: [...list.slice(0, -1), fn(list[list.length - 1])] } : c; });

  const stream = async (sid: string, url: string, message: string) => {
    setStreaming((s) => new Set(s).add(sid));
    await streamPost(url, { message }, (e) => {
      updateLast(sid, (t) => applyEvent(t, e));
      if ((e.type === "done" || e.type === "interrupt") && "llm_calls_today" in e)
        setUsage((u) => (u ? { ...u, calls_today: e.llm_calls_today } : u));
    }).catch((err) => updateLast(sid, (t) => ({ ...t, status: "error", error: String(err) })));
    updateLast(sid, (t) => (t.status === "streaming" ? { ...t, status: "error", error: "The stream ended without an answer." } : t));
    setStreaming((s) => { const n = new Set(s); n.delete(sid); return n; });
    refreshSessions();
  };

  const send = (text: string) => {
    if (!active) return;
    const turn: ChatTurn = { key: `live-${Date.now()}`, question: text, answer: "", citations: [], steps: [], status: "streaming" };
    setChats((c) => ({ ...c, [active.id]: [...(c[active.id] ?? []), turn] }));
    stream(active.id, `/api/sessions/${active.id}/chat`, text);
  };

  const reply = (text: string) => {
    if (!active) return;
    updateLast(active.id, (t) => ({ ...t, status: "streaming", ask: undefined }));
    stream(active.id, `/api/sessions/${active.id}/resume`, text);
  };

  const patchSession = (patch: Partial<Session>) => {
    if (!active) return;
    const id = active.id;
    setSessions((list) => list.map((s) => (s.id === id ? { ...s, ...patch } : s)));
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => { api.updateSession(id, patch).catch((e) => alert(e.message)); }, 250);
  };

  const create = async (persona: string, preset: string) => {
    const s = await api.createSession({ persona, preset });
    setSessions((list) => [s, ...list]);
    setChats((c) => ({ ...c, [s.id]: [] }));
    setActiveId(s.id); setTab("chat");
  };

  const ctx = useMemo(() => ({
    catalog, persona: active?.persona ?? "asha",
    openChunk: (id: string) => setDrawer({ kind: "chunk", id }),
    openGuide: (name: string) => setDrawer({ kind: "guide", name }),
    openGuidePage: (name: string) => { setLesson(name); setTab("guide"); },
  }), [catalog, active?.persona]);

  const pct = usage ? usage.calls_today / usage.limit : 0;
  // first run: the backend is up but the notebooks have not built the knowledge base yet
  const notReady = health?.ready === false ? health.not_ready ?? null : null;
  const noKey = health?.llm_ready === false;
  const keyNotice = noKey && (
    <Notice tone="rose" action={<button type="button" onClick={() => setTab("home")} className="rounded-md bg-white px-2.5 py-0.5 text-xs font-semibold text-rose-700 ring-1 ring-rose-200 hover:bg-rose-50">How to add it</button>}>
      <b>No Gemini API key.</b> Answers can't be written yet; every retrieval step still runs, and the Experiments board works without an answer block.
    </Notice>
  );
  const setupPage = (page: "chat" | "experiments" | "data") => notReady && (
    <SetupNeeded page={page} info={notReady} onHome={() => setTab("home")} onReady={boot} />
  );

  return (
    <AppContext.Provider value={ctx}>
      <div className="flex h-full flex-col">
        <header className="glass relative z-40 mx-3 mt-3 flex h-13 shrink-0 items-center gap-5 rounded-2xl px-3.5">
          <button type="button" onClick={() => setTab("home")} title={`${APP_NAME} · ${APP_TAGLINE}`} className="flex items-center gap-2 rounded-md">
            <Logo size={28} className="shrink-0 rounded-lg shadow-[0_2px_6px_-1px_rgb(15_23_42/0.35)]" />
            <span className="text-sm font-semibold tracking-tight text-stone-900">{APP_NAME}</span>
          </button>
          <nav className="relative grid grid-cols-5 rounded-xl bg-stone-900/[0.05] p-1 text-small shadow-[inset_0_1px_2px_rgb(15_23_42/0.06)]" aria-label="Pages">
            <span aria-hidden className="tile absolute inset-y-1 left-1 w-[calc((100%-0.5rem)/5)] rounded-lg bg-white transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
              style={{ transform: `translateX(${TABS.indexOf(tab) * 100}%)` }} />
            {TABS.map((t) => (
              <button key={t} type="button" onClick={() => setTab(t)} aria-current={tab === t ? "page" : undefined}
                className={`relative z-10 rounded-lg px-4 py-1 transition-colors ${tab === t ? "font-semibold text-stone-900" : "text-stone-500 hover:text-stone-900"}`}>
                {TAB_LABEL[t]}
              </button>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-3 text-xs text-stone-500">
            {health && health.llm_ready === false && tab !== "chat" && tab !== "experiments" && (
              <button type="button" onClick={() => setTab("home")} title="Answers need a Gemini API key. Open Home to see how to add it."
                className="flex items-center gap-1.5 rounded-lg bg-rose-50/80 px-2.5 py-1 font-medium text-rose-700 ring-1 ring-rose-200 hover:bg-rose-50">
                <span className="size-1.5 rounded-full bg-rose-500" />No API key
              </button>
            )}
            {health && (
              <span className="hidden whitespace-nowrap font-mono text-2xs xl:inline" title={`embeddings ${health.embed_model} · reranker ${health.rerank_model} · loaded in ${health.load_seconds}s`}>
                {health.chunks.toLocaleString("en-IN")} chunks · {health.llm_model}
              </span>
            )}
            {usage && (
              <span title={usage.note} className="flex items-center gap-2 rounded-lg bg-white/60 px-2.5 py-1 ring-1 ring-stone-900/5">
                <span className="relative h-1 w-12 overflow-hidden rounded-full bg-stone-200">
                  <span className={`absolute inset-y-0 left-0 rounded-full transition-all duration-500 ${pct > 0.9 ? "bg-red-500" : pct > 0.7 ? "bg-amber-500" : "bg-stone-700"}`}
                    style={{ width: `${Math.min(100, pct * 100)}%` }} />
                </span>
                <span className="whitespace-nowrap font-mono text-2xs text-stone-600">{usage.calls_today}/{usage.limit} Gemini</span>
              </span>
            )}
            {tab === "chat" && (
              <button type="button" onClick={() => setShowBuilder(!showBuilder)} aria-pressed={showBuilder}
                className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 font-medium ring-1 transition ${showBuilder ? "bg-stone-900 text-white ring-stone-900" : "btn-secondary text-stone-700 ring-stone-300"}`}>
                <Icon name="sliders" className="size-3.5" />Pipeline
              </button>
            )}
          </div>
        </header>

        <div className="flex min-h-0 flex-1 flex-col gap-3 p-3">
        <ErrorBoundary key={tab} label={TAB_LABEL[tab]}>
        {tab === "home" ? (
          <div key="home" className="min-h-0 flex-1 animate-fade-in">
            <Suspense fallback={<div className="glass flex h-full items-center justify-center rounded-2xl"><Spinner /></div>}>
              <HomePage offline={offline} onTab={setTab} onRetry={boot} />
            </Suspense>
          </div>
        ) : offline ? (
          <div className="glass m-auto max-w-xl rounded-2xl p-6 text-sm text-stone-800">
            <Icon name="plug" className="mb-3 size-6 text-stone-500" />
            <b>Can't reach the backend</b> <span className="text-stone-500">({offline})</span>. Start it from the repo root (the <button type="button" onClick={() => setTab("home")} className="font-semibold text-accent underline">Home</button> tab has the full setup):
            <pre className="mt-3 rounded-lg bg-stone-100 p-3 font-mono text-xs">.\.venv\Scripts\uvicorn backend.app.main:app --port 8000</pre>
          </div>
        ) : notReady && (tab === "chat" || tab === "experiments" || tab === "data") ? (
          <div key={`setup-${tab}`} className="flex min-h-0 flex-1 animate-fade-in">{setupPage(tab)}</div>
        ) : tab === "data" ? (
          <div key="data" className="min-h-0 flex-1 animate-fade-in">
            <Suspense fallback={<div className="glass flex h-full items-center justify-center rounded-2xl"><Spinner /></div>}>
              <DataPage />
            </Suspense>
          </div>
        ) : tab === "guide" ? (
          <div key="guide" className="flex min-h-0 flex-1 flex-col gap-3 animate-fade-in">
            {notReady && (
              <Notice action={<button type="button" onClick={() => setTab("home")} className="rounded-md bg-white px-2.5 py-0.5 text-xs font-semibold text-amber-800 ring-1 ring-amber-200 hover:bg-amber-50">What to run</button>}>
                <b>No knowledge base yet.</b> The study guides, diagrams and INTERACTIVE / ILLUSTRATIVE labs work; LIVE labs need notebooks {notReady.steps.map((s) => s.notebook).join(", ")} first.
              </Notice>
            )}
            <div className="min-h-0 flex-1">
              <Suspense fallback={<div className="glass flex h-full items-center justify-center rounded-2xl"><Spinner /></div>}>
                <GuidePage lesson={lesson} onLesson={setLesson} />
              </Suspense>
            </div>
          </div>
        ) : tab === "experiments" ? (
          <div key="experiments" className="flex min-h-0 flex-1 flex-col gap-3 animate-fade-in">
            {keyNotice}
            <div className="min-h-0 flex-1"><Suspense fallback={<div className="glass flex h-full items-center justify-center rounded-2xl"><Spinner /></div>}>
              <Experiments presets={presets} personas={personas} golden={golden} onUsage={refreshUsage} />
            </Suspense></div>
          </div>
        ) : (
          <div key="chat" className="flex min-h-0 flex-1 flex-col gap-3 animate-fade-in">
          {keyNotice}
          <div className="relative flex min-h-0 flex-1 gap-3">
            <SessionSidebar sessions={sessions} activeId={activeId} personas={personas} presets={presets} streaming={streaming}
              onSelect={setActiveId} onCreate={create}
              onRename={(id, title) => { setSessions((l) => l.map((s) => (s.id === id ? { ...s, title } : s))); api.updateSession(id, { title }); }}
              onDelete={async (id) => {
                await api.deleteSession(id);
                setSessions((l) => l.filter((s) => s.id !== id));
                setChats((c) => { const n = { ...c }; delete n[id]; return n; });
                if (id === activeId) setActiveId(sessions.find((s) => s.id !== id)?.id ?? null);
              }} />
            {active ? (
              <ChatPanel key={active.id} session={active} turns={chats[active.id] ?? []} golden={golden} personas={personas}
                busy={streaming.has(active.id)} onSend={send} onReply={reply} onPersona={(persona) => patchSession({ persona })} />
            ) : (
              <div className="glass flex flex-1 items-center justify-center rounded-2xl text-sm text-stone-500">Create a session on the left to start.</div>
            )}
            {active && showBuilder && (
              <aside className={`w-88 shrink-0 overflow-y-auto rounded-2xl p-4 animate-slide-in ${wide ? "glass" : "glass-strong absolute inset-y-0 right-0 z-30"}`}>
                <div className="mb-3 flex items-start gap-2">
                  <div className="flex-1 text-2xs leading-snug text-stone-500">
                    Pipeline for <b className="text-stone-700">this session</b>. Changes apply to the next question; each answer keeps the config it ran with.
                  </div>
                  {!wide && (
                    <button type="button" onClick={() => setShowBuilder(false)} aria-label="Close pipeline"
                      className="rounded-md p-1 text-stone-500 hover:bg-stone-100 hover:text-stone-800"><Icon name="x" className="size-4" /></button>
                  )}
                </div>
                <PipelineBuilder config={active.config} preset={active.preset} presets={presets} hasHistory={(chats[active.id]?.length ?? 0) > 0} dailyLimit={usage?.limit}
                  onChange={(config: Config, preset: string) => patchSession({ config, preset })} />
              </aside>
            )}
          </div>
          </div>
        )}
        </ErrorBoundary>

        {drawer?.kind === "chunk" && <ChunkDrawer id={drawer.id} persona={tab === "chat" ? ctx.persona : "root"} onClose={() => setDrawer(null)} />}
        {drawer?.kind === "guide" && <GuideDrawer name={drawer.name} onClose={() => setDrawer(null)} />}
        </div>
      </div>
    </AppContext.Provider>
  );
}
