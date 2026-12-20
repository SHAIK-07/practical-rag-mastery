import {
  Background, BackgroundVariant, Controls, MarkerType, MiniMap, ReactFlow, ReactFlowProvider, addEdge, useEdgesState, useNodesState,
  useReactFlow, type Connection, type Edge, type IsValidConnection,
} from "@xyflow/react";
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { api, streamPost } from "../api";
import type { Citation, Config, ExperimentRow, ExperimentRun, Golden, GoldenMetrics, Param, Persona, Preset, StreamEvent } from "../types";
import { BLOCK, BLOCKS, bestPerRow, blocksForStep, compile, filterSummary, fromConfig, layout, link, makeNode, validLink, type BlockNode } from "./board/blocks";
import { BlockView, FlowEdgeView, ICON_TONE, type FlowEdge } from "./board/BoardParts";
import { Icon, IconTile } from "./Icon";
import { CLASSICS, Compare, HowToRead, RowsTable, RunList } from "./board/Results";
import { GoldenPicker } from "./GoldenPicker";
import { Markdown } from "./Markdown";
import { MetricsCard, MetricsModal } from "./metrics/MetricsMap";
import { ParamControl } from "./PipelineBuilder";
import { Select } from "./Select";
import { personaOptions } from "./SessionSidebar";
import { StepCard } from "./TraceTimeline";
import { LlmBadge, Spinner, fmtMs, stageStyle, useApp } from "./ui";

const nodeTypes = { block: BlockView };
const edgeTypes = { flow: FlowEdgeView };
// React Flow 13 reads a bare number as pixels (0.15 meant no margin at all), so give units. Never zoom a small board past 100%.
const FIT = { padding: "36px", maxZoom: 1, duration: 600 } as const;
const STORAGE = "rag-board-v1";
const EXTRA_PARAMS: Param[] = [{ key: "token_budget", label: "tokens to keep", type: "int", min: 500, max: 8000, step: 500 }];

type Props = { presets: Preset[]; personas: Persona[]; golden: Golden[]; onUsage: () => void };
type RunState = {
  running: boolean; threadId?: string; answer: string; citations: Citation[]; ask?: string; error?: string;
  llm?: number; ms?: number; question?: string; metrics?: GoldenMetrics;
};

function loadBoard(defaults: Config, hybrid?: Preset) {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE) ?? "null");
    if (saved?.nodes?.length) {
      const nodes: BlockNode[] = saved.nodes.filter((n: { type: string }) => BLOCK[n.type])
        .map((n: { id: string; type: string; position: { x: number; y: number }; params: Config }) =>
          ({ ...makeNode(n.type, n.position, defaults, n.params), id: n.id }));
      const ids = new Set(nodes.map((n) => n.id));
      const edges = saved.edges.filter((e: Edge) => ids.has(e.source) && ids.has(e.target)).map((e: Edge) => link(e.source, e.target));
      return { nodes, edges };
    }
  } catch { /* fall through to the preset */ }
  return fromConfig(hybrid?.config ?? defaults, defaults, { width: window.innerWidth - 640, height: window.innerHeight - 220 });   // ≈ the canvas
}

function runName(nodes: BlockNode[], active: Set<string>, config: Config) {
  const on = (t: string) => nodes.some((n) => n.data.type === t && active.has(n.id));
  const parts = [
    [on("sparse") && "BM25", on("dense") && "Dense", on("personal_lane") && "Personal"].filter(Boolean).join("+"),
    on("weighted") ? `W${config.alpha}` : on("rrf") ? "RRF" : "",
    ...["multi_query", "hyde", "step_back", "decompose", "self_query"].filter(on).map((t) => BLOCK[t].label),
    on("fresh_filter") && "fresh", on("mmr") && "MMR", on("rerank") && "Rerank",
  ].filter(Boolean);
  return `${parts.join(" · ")} @${config.top_k}`;
}

function Board({ presets, personas, golden, onUsage }: Props) {
  const { catalog, openGuide } = useApp();
  const defaults = catalog!.defaults;
  const initial = useMemo(() => loadBoard(defaults, presets.find((p) => p.id === "hybrid")), []); // eslint-disable-line react-hooks/exhaustive-deps
  const [nodes, setNodes, onNodesChange] = useNodesState<BlockNode>(initial.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState<FlowEdge>(initial.edges);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [persona, setPersona] = useState("asha");
  const [question, setQuestion] = useState(golden.find((g) => g.id === "G10")?.question ?? "");
  const [run, setRun] = useState<RunState>({ running: false, answer: "", citations: [] });
  const [reply, setReply] = useState("");
  const [sheet, setSheet] = useState(false);
  const [goldenRun, setGoldenRun] = useState<{ label: string | null; rows: ExperimentRow[]; total: number; error?: string }>({ label: null, rows: [], total: 0 });
  const [runs, setRuns] = useState<ExperimentRun[]>([]);
  const [chosen, setChosen] = useState<string[]>([]);
  const [hint, setHint] = useState("");
  const [mapOf, setMapOf] = useState<GoldenMetrics | null>(null);
  const isGolden = useMemo(() => golden.some((g) => g.question.trim().toLowerCase() === question.trim().toLowerCase()), [golden, question]);
  const flow = useReactFlow<BlockNode, FlowEdge>();
  const wrapper = useRef<HTMLDivElement>(null);

  const { config, active, problems } = useMemo(() => compile(nodes, edges, defaults), [nodes, edges, defaults]);
  const llmPerQuestion = useMemo(() => {
    if (!catalog) return 0;
    let n = 0;
    for (const s of catalog.strategies) {
      if (s.key === "rewrite_followup" || (s.key === "self_rag" && !config.generate)) continue;
      if (config[s.key] === true) n += s.llm_calls;
    }
    return n;
  }, [catalog, config]);
  const goldenCalls = catalog ? catalog.strategies.filter((s) => s.stage === "Query" && s.key !== "rewrite_followup" && config[s.key] === true).reduce((n, s) => n + s.llm_calls, 0) * 12 : 0;

  useEffect(() => { api.runs().then((r) => { setRuns(r); setChosen(r.slice(0, 4).map((x) => x.id)); }).catch(() => {}); }, []);
  useEffect(() => {
    const t = window.setTimeout(() => localStorage.setItem(STORAGE, JSON.stringify({
      nodes: nodes.map((n) => ({ id: n.id, type: n.data.type, position: n.position, params: n.data.params })),
      edges: edges.map((e) => ({ source: e.source, target: e.target })),
    })), 300);
    return () => window.clearTimeout(t);
  }, [nodes, edges]);
  useEffect(() => { if (!hint) return; const t = window.setTimeout(() => setHint(""), 2600); return () => window.clearTimeout(t); }, [hint]);

  // ---------------------------------------------------------------- what the canvas shows
  const shownNodes = useMemo(() => nodes.map((n) => (active.has(n.id) ? n : { ...n, data: { ...n.data, status: "ignored" as const } })), [nodes, active]);
  const statusOf = useMemo(() => new Map(nodes.map((n) => [n.id, n.data.status])), [nodes]);
  const shownEdges = useMemo(() => edges.map((e) => {
    const s = statusOf.get(e.source), t = statusOf.get(e.target);
    const state = !active.has(e.source) || !active.has(e.target) ? "ignored"
      : s === "done" && (t === "done" || t === "skipped") ? "done"
        : run.running && s === "done" && t === "queued" ? "flowing" : "idle";
    return { ...e, data: { state } } as FlowEdge;
  }), [edges, statusOf, active, run.running]);

  // ---------------------------------------------------------------- editing
  const typeOf = useCallback((id: string) => nodes.find((n) => n.id === id)?.data.type ?? "", [nodes]);
  const isValidConnection: IsValidConnection<FlowEdge> = useCallback((c) => validLink(typeOf(c.source), typeOf(c.target)), [typeOf]);
  const onConnect = useCallback((c: Connection) => {
    if (!validLink(typeOf(c.source), typeOf(c.target))) return;
    setEdges((es) => addEdge(link(c.source, c.target), es));
  }, [setEdges, typeOf]);

  const addBlock = (type: string, position?: { x: number; y: number }) => {
    if (nodes.some((n) => n.data.type === type)) { setHint(`${BLOCK[type].label} is already on the board`); return; }
    const box = wrapper.current?.getBoundingClientRect();
    const pos = position ?? flow.screenToFlowPosition({ x: (box?.left ?? 0) + (box?.width ?? 800) / 2, y: (box?.top ?? 0) + (box?.height ?? 600) / 2 });
    const node = { ...makeNode(type, { x: pos.x - 105, y: pos.y - 30 }, defaults), selected: true };
    setNodes((ns) => [...ns.map((n) => ({ ...n, selected: false })), node]);
    setSelectedId(node.id);
    setHint("Drag from a block's right dot to the next block's left dot to link them");
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    const type = e.dataTransfer.getData("application/rag-block");
    if (type) addBlock(type, flow.screenToFlowPosition({ x: e.clientX, y: e.clientY }));
  };
  const canvas = () => ({ width: wrapper.current?.clientWidth ?? 1000, height: wrapper.current?.clientHeight ?? 700 });
  const loadPreset = (id: string) => {
    const p = presets.find((x) => x.id === id);
    if (!p) return;
    const board = fromConfig(p.config, defaults, canvas());
    setNodes(board.nodes); setEdges(board.edges); setSelectedId(null);
    setRun({ running: false, answer: "", citations: [] });
    window.setTimeout(() => flow.fitView(FIT), 50);
  };
  const arrange = () => {
    setNodes((ns) => { const c = canvas(); return layout(ns, bestPerRow(ns, c.width, c.height)); });
    window.setTimeout(() => flow.fitView(FIT), 50);
  };
  const clear = () => {
    setNodes([makeNode("question", { x: 0, y: 0 }, defaults), makeNode("answer", { x: 600, y: 0 }, defaults)]);
    setEdges([]); setSelectedId(null);
    window.setTimeout(() => flow.fitView({ padding: "30%", maxZoom: 1, duration: 600 }), 50);
  };
  const setParam = (key: string, value: unknown) =>      // params are global config keys: keep every block that shows one in step
    setNodes((ns) => ns.map((n) => (key in n.data.params ? { ...n, data: { ...n.data, params: { ...n.data.params, [key]: value as number | boolean } } } : n)));

  // ---------------------------------------------------------------- running one question
  const applyEvent = (e: StreamEvent) => {
    if (e.type === "step") {
      const hits = blocksForStep(e.step);
      setNodes((ns) => ns.map((n) => {
        const hit = hits.find((h) => h.type === n.data.type);
        if (!hit || !active.has(n.id)) return n;
        const prev = n.data.status === "done" ? n.data : { ...n.data, ms: 0, llm: 0, steps: [], blocked: {} };
        const blocked = hit.lane ? { ...prev.blocked, [hit.lane]: hit.count ?? 0 } : prev.blocked;
        return { ...n, data: { ...prev, blocked,
          status: e.step.status === "error" ? "error" : e.step.status === "skipped" && n.data.status !== "done" ? "skipped" : "done",
          summary: hit.lane ? filterSummary(n.data.type, blocked ?? {}) : hit.summary,
          ms: hit.lane ? prev.ms : (prev.ms ?? 0) + (e.step.ms || 0), llm: (prev.llm ?? 0) + (e.step.llm_calls || 0), steps: [...prev.steps, e.step] } };
      }));
    } else if (e.type === "answer_reset") setRun((r) => ({ ...r, answer: "" }));
    else if (e.type === "token") setRun((r) => ({ ...r, answer: r.answer + e.text }));
    else if (e.type === "citations") setRun((r) => ({ ...r, citations: e.citations }));
    else if (e.type === "interrupt") setRun((r) => ({ ...r, ask: e.question }));
    else if (e.type === "error") setRun((r) => ({ ...r, error: e.message }));
    else if (e.type === "metrics") setRun((r) => ({ ...r, metrics: e.metrics }));
    else if (e.type === "done" && "turn" in e) {
      setRun((r) => ({ ...r, answer: e.turn.answer, citations: e.turn.citations ?? r.citations, llm: e.turn.llm_calls, ms: e.turn.ms }));
      setNodes((ns) => ns.map((n) => (n.id === "answer" ? { ...n, data: { ...n.data, status: "done", summary: e.turn.answer.replace(/[*#\n]+/g, " ").slice(0, 140) } } : n)));
    }
  };
  const finish = () => {
    setRun((r) => ({ ...r, running: false }));
    setNodes((ns) => ns.map((n) => (n.data.status === "queued" ? { ...n, data: { ...n.data, status: "skipped" } } : n)));
    onUsage();
  };
  const stream = async (url: string, body: unknown) => {
    await streamPost(url, body, (e) => {
      if (e.type === "thread") setRun((r) => ({ ...r, threadId: e.thread_id }));
      else applyEvent(e);
    }).catch((err) => setRun((r) => ({ ...r, error: String(err) })));
    finish();
  };
  const runQuestion = () => {
    if (!question.trim() || run.running) return;
    if (problems.length) { setHint(problems[0]); return; }
    setSelectedId(null);
    setNodes((ns) => ns.map((n) => ({ ...n, selected: false, data: { ...n.data, status: active.has(n.id) ? "queued" : "idle", summary: undefined, ms: undefined, llm: undefined, steps: [] } })));
    setRun({ running: true, answer: "", citations: [], question: question.trim() });
    stream("/api/experiments/run", { question: question.trim(), persona, config });
  };
  const resume = () => {
    if (!reply.trim() || !run.threadId) return;
    setRun((r) => ({ ...r, running: true, ask: undefined }));
    setNodes((ns) => ns.map((n) => (n.data.status === "skipped" && active.has(n.id) ? { ...n, data: { ...n.data, status: "queued" } } : n)));
    stream("/api/experiments/resume", { thread_id: run.threadId, message: reply.trim() });
    setReply("");
  };

  // ---------------------------------------------------------------- golden set
  const runGolden = async (cfg: Config, label: string) => {
    setSheet(true);
    setGoldenRun({ label, rows: [], total: 0 });
    await streamPost("/api/experiments", { name: label, persona: "root", config: cfg }, (e) => {
      if (e.type === "start") setGoldenRun((g) => ({ ...g, total: e.questions }));
      else if (e.type === "row") setGoldenRun((g) => ({ ...g, rows: [...g.rows, e.row] }));
      else if (e.type === "done" && "run" in e) { setRuns((r) => [e.run, ...r]); setChosen((c) => [e.run.id, ...c].slice(0, 4)); }
      else if (e.type === "error") setGoldenRun((g) => ({ ...g, error: e.message }));
    });
  };
  const goldenBoard = async () => {
    if (problems.filter((p) => !p.includes("Answer")).length) { setHint(problems[0]); return; }
    await runGolden(config, runName(nodes, active, config)); setGoldenRun((g) => ({ ...g, label: null })); onUsage();
  };
  const goldenClassics = async () => {
    for (const id of CLASSICS) {
      const p = presets.find((x) => x.id === id);
      if (p) await runGolden({ ...p.config, top_k: config.top_k }, `${p.label} @${config.top_k}`);
    }
    setGoldenRun((g) => ({ ...g, label: null }));
  };

  // ---------------------------------------------------------------- inspector data
  const selected = nodes.find((n) => n.id === selectedId) ?? null;
  const selDef = selected ? BLOCK[selected.data.type] : null;
  const strategy = selDef?.catalogKey ? catalog?.strategies.find((s) => s.key === selDef.catalogKey) : undefined;
  const paramMeta = useMemo(() => {
    const all = [...(catalog?.strategies.flatMap((s) => s.params) ?? []), ...(catalog?.global_params ?? []), ...EXTRA_PARAMS];
    return Object.fromEntries(all.map((p) => [p.key, p]));
  }, [catalog]);
  const groups = [...new Set(BLOCKS.filter((b) => !b.fixed).map((b) => b.group))];
  const onBoard = new Set(nodes.map((n) => n.data.type));
  const chosenRuns = chosen.map((id) => runs.find((r) => r.id === id)).filter(Boolean) as ExperimentRun[];

  return (
    <div className="flex h-full min-h-0 flex-col gap-2.5">
      {/* toolbar */}
      <div className="glass relative z-20 flex shrink-0 flex-wrap items-center gap-2 rounded-2xl px-3 py-2">
        <div className="w-48"><Select size="sm" value="" placeholder="Start from a preset…" menuWidth={320} onChange={loadPreset}
          options={presets.map((p) => ({ value: p.id, label: p.label, description: p.about }))} /></div>
        <button type="button" onClick={arrange} className="flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs text-stone-600 transition hover:bg-stone-100"><Icon name="grid" className="size-3.5" />Arrange</button>
        <button type="button" onClick={clear} className="flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs text-stone-600 transition hover:bg-stone-100"><Icon name="x" className="size-3.5" />Clear</button>
        <div className="mx-1 h-5 w-px bg-black/10" />
        <div className="w-44"><Select size="sm" value={persona} onChange={setPersona} menuWidth={280} options={personaOptions(personas)} /></div>
        <div className="relative flex min-w-64 flex-1 items-center rounded-lg card ring-1 ring-stone-200 focus-within:ring-2 focus-within:ring-accent/40">
          <GoldenPicker golden={golden} onPick={setQuestion} className="ml-0.5 h-7" />
          <input value={question} onChange={(e) => setQuestion(e.target.value)} onKeyDown={(e) => e.key === "Enter" && runQuestion()}
            placeholder="Test question for the board…" className="min-w-0 flex-1 bg-transparent px-2 py-1.5 text-sm outline-none" />
        </div>
        <button type="button" onClick={runQuestion} disabled={run.running || !question.trim()}
          className="btn-primary flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold disabled:opacity-40">
          {run.running ? <Spinner className="border-white/40 border-t-white" /> : <svg viewBox="0 0 24 24" className="size-3" fill="currentColor" aria-hidden><path d="M7 5v14l12-7z" /></svg>} Run question
          <span className="rounded bg-white/20 px-1.5 text-2xs">{llmPerQuestion} LLM</span>
        </button>
        <button type="button" onClick={goldenBoard} disabled={!!goldenRun.label}
          className="flex items-center gap-1.5 rounded-lg btn-secondary px-3 py-1.5 text-xs font-semibold text-stone-700 ring-1 ring-stone-300 transition hover:bg-white disabled:opacity-40">
          <Icon name="flag" className="size-3.5" />Golden set <span className="text-2xs font-normal text-stone-500">{goldenCalls ? `${goldenCalls} LLM` : "free"}</span>
        </button>
        <button type="button" onClick={() => setSheet(!sheet)}
          className={`rounded-lg px-3 py-1.5 text-xs font-medium ring-1 transition ${sheet ? "bg-stone-900 text-white ring-stone-900" : "btn-secondary text-stone-600 ring-stone-300 hover:bg-white"}`}>
          Results {runs.length ? `(${runs.length})` : ""}
        </button>
      </div>

      <div className="relative flex min-h-0 flex-1 gap-2.5">
        {/* palette */}
        <aside className="glass w-44 shrink-0 overflow-y-auto rounded-2xl p-2.5 xl:w-56">
          <div className="mb-2 px-1 text-2xs leading-snug text-stone-500">Drag a block onto the board (or click it), then link the dots.</div>
          {groups.map((group) => (
            <div key={group} className="mb-2.5">
              <div className={`mb-1 px-1 text-2xs font-semibold ${stageStyle(BLOCKS.find((b) => b.group === group)!.stage).text}`}>{group}</div>
              <div className="space-y-1">
                {BLOCKS.filter((b) => b.group === group).map((b) => {
                  const used = onBoard.has(b.type);
                  const s = catalog?.strategies.find((x) => x.key === b.catalogKey);
                  return (
                    <button key={b.type} type="button" draggable={!used} disabled={used} title={s?.about}
                      onDragStart={(e) => { e.dataTransfer.setData("application/rag-block", b.type); e.dataTransfer.effectAllowed = "move"; }}
                      onClick={() => addBlock(b.type)}
                      className={`flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-xs transition ${used ? "cursor-default opacity-50" : "cursor-grab hover:bg-stone-100 active:cursor-grabbing"}`}>
                      <IconTile name={b.icon} tone={ICON_TONE[b.stage]} size="sm" />
                      <span className="min-w-0 flex-1 truncate font-medium text-stone-700">{b.label}</span>
                      {used ? <span className="text-2xs text-emerald-500">✓</span> : <LlmBadge calls={b.type === "rrf" || b.type === "weighted" ? 0 : s?.llm_calls ?? 0} />}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </aside>

        {/* the white board */}
        <div ref={wrapper} className="relative min-w-0 flex-1 overflow-hidden rounded-2xl bg-white/45 ring-1 ring-stone-900/[0.06]"
          onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; }} onDrop={onDrop}>
          <ReactFlow<BlockNode, FlowEdge> nodes={shownNodes} edges={shownEdges} onNodesChange={onNodesChange} onEdgesChange={onEdgesChange}
            onConnect={onConnect} isValidConnection={isValidConnection} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
            defaultEdgeOptions={{ type: "flow", markerEnd: { type: MarkerType.ArrowClosed, color: "#94a3b8", width: 16, height: 16 } }}
            connectionLineStyle={{ stroke: "#0a6cf0", strokeWidth: 2.5, strokeDasharray: "6 4" }}
            onNodeClick={(_, n) => setSelectedId(n.id)} onPaneClick={() => setSelectedId(null)}
            deleteKeyCode={["Backspace", "Delete"]} fitView fitViewOptions={FIT} minZoom={0.25} maxZoom={1.6} snapToGrid snapGrid={[10, 10]}>
            <Background variant={BackgroundVariant.Dots} gap={22} size={1.4} color="#d6d3d1" />
            <Controls showInteractive={false} position="bottom-left" />
            <MiniMap pannable zoomable position="bottom-right" width={132} height={84} nodeBorderRadius={10} maskColor="rgb(245 245 244 / 0.7)"
              className="hidden opacity-60 transition-opacity hover:opacity-100 xl:block"
              nodeColor={(n) => ({ done: "#34c759", queued: "#9cc8ff", error: "#f87171", ignored: "#e2e8f0" } as Record<string, string>)[(n as BlockNode).data.status] ?? "#cbd5e1"} />
          </ReactFlow>
          {problems.length > 0 && (
            <div className="pointer-events-none absolute top-3 left-3 space-y-1">
              {problems.map((p) => <div key={p} className="flex items-center gap-1.5 rounded-md bg-amber-50 px-2.5 py-1 text-2xs text-amber-800 ring-1 ring-amber-200 animate-fade-up"><Icon name="alert" className="size-3.5" />{p}</div>)}
            </div>
          )}
          {hint && <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 rounded-md bg-stone-900 px-3 py-1.5 text-xs text-white shadow-sm animate-pop">{hint}</div>}
        </div>

        {/* inspector */}
        <aside className="glass w-60 shrink-0 overflow-y-auto rounded-2xl p-4 lg:w-72 xl:w-[22rem]">
          {selected && selDef ? (
            <div key={selected.id} className="space-y-3 animate-fade-up">
              <div className="flex items-center gap-2.5">
                <IconTile name={selDef.icon} tone={ICON_TONE[selDef.stage]} size="lg" />
                <div className="min-w-0 flex-1">
                  <div className="text-[15px] font-semibold tracking-tight text-stone-900">{selDef.label}</div>
                  <div className={`text-2xs font-medium ${stageStyle(selDef.stage).text}`}>{selDef.group}{active.has(selected.id) ? "" : " · not connected"}</div>
                </div>
                {!selDef.fixed && (
                  <button type="button" title="remove block" onClick={() => { setNodes((ns) => ns.filter((n) => n.id !== selected.id)); setEdges((es) => es.filter((e) => e.source !== selected.id && e.target !== selected.id)); setSelectedId(null); }}
                    className="rounded-full bg-black/5 px-2.5 py-1 text-2xs text-stone-500 transition hover:bg-red-50 hover:text-red-600">Remove</button>
                )}
              </div>
              {strategy && <p className="text-xs leading-relaxed text-stone-600">{strategy.about}</p>}
              {selDef.type === "question" && <p className="text-xs text-stone-600">Where the run starts. Everything linked from here (left to right) is part of the pipeline.</p>}
              {selDef.type === "answer" && <p className="text-xs text-stone-600">The end of the pipeline. Without an LLM answer block, the run lists the retrieved chunks instead (0 LLM calls).</p>}
              {strategy && (
                <button type="button" onClick={() => openGuide(strategy.doc.split("/").pop()!.replace(".md", ""))} className="flex items-center gap-1.5 text-xs font-medium text-accent hover:underline"><Icon name="book" className="size-3.5" />Study guide</button>
              )}
              {Object.keys(selected.data.params).length > 0 && (
                <div className="space-y-2 rounded-2xl card p-3 ring-1 ring-stone-200">
                  {Object.entries(selected.data.params).map(([k, v]) => paramMeta[k] && (
                    <ParamControl key={k} param={paramMeta[k]} value={v} onChange={(val) => setParam(k, val)} />
                  ))}
                  {"pool" in selected.data.params && <div className="text-2xs text-stone-500">pool is shared by every retriever on the board</div>}
                </div>
              )}
              <div>
                <div className="mb-1 text-2xs font-semibold text-stone-500">Last run</div>
                {selected.data.steps.length ? (
                  <ol className="space-y-1">{selected.data.steps.map((s, i) => <StepCard key={i} step={s} maxMs={Math.max(1, ...selected.data.steps.map((x) => x.ms || 0))} />)}</ol>
                ) : selected.id === "answer" && run.answer ? (
                  <div className="text-xs text-stone-500">See the answer: click the empty board.</div>
                ) : (
                  <div className="rounded-2xl bg-black/[0.03] p-3 text-xs text-stone-500">Run a question to see what this block did.</div>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-3 animate-fade-in">
              <div className="text-[15px] font-semibold tracking-tight text-stone-900">Run</div>
              {!run.question && !run.answer && (
                <p className="text-xs leading-relaxed text-stone-500">
                  Build a pipeline on the board, type a test question and press <b>Run question</b>. Each block lights up with what it did;
                  click one to see its details. <b>Golden set</b> scores the retrieval part on the 12 golden questions.
                </p>
              )}
              {run.question && <div className="rounded-2xl rounded-br-md bg-accent px-3 py-2 text-small text-white">{run.question}</div>}
              {run.running && !run.answer && <div className="flex items-center gap-2 text-xs"><Spinner /><span className="shimmer-text font-medium">running the pipeline…</span></div>}
              {run.answer && (
                <div className={`prose-answer rounded-2xl card px-3.5 py-2.5 text-small ring-1 ring-stone-200 ${run.running ? "caret" : ""}`}>
                  <Markdown text={run.answer} />
                </div>
              )}
              {run.ask && (
                <form className="rounded-2xl bg-amber-50 p-3 ring-1 ring-amber-200 animate-pop" onSubmit={(e) => { e.preventDefault(); resume(); }}>
                  <div className="mb-2 text-xs text-amber-900"><b>Paused:</b> {run.ask}</div>
                  <div className="flex gap-1.5">
                    <input autoFocus value={reply} onChange={(e) => setReply(e.target.value)} placeholder="e.g. 14 lakh"
                      className="min-w-0 flex-1 rounded-full bg-white px-3 py-1 text-xs ring-1 ring-amber-200 outline-none" />
                    <button className="rounded-full bg-amber-500 px-3 py-1 text-xs font-semibold text-white">Resume</button>
                  </div>
                </form>
              )}
              {run.error && <div className="rounded-2xl bg-red-50 px-3 py-2 text-xs text-red-700 ring-1 ring-red-200">{run.error}</div>}
              {run.citations.length > 0 && (
                <div className="space-y-0.5">
                  {run.citations.map((c) => <div key={c.n} className="truncate text-2xs text-stone-600"><span className="font-semibold text-accent">[{c.n}]</span> {c.title}</div>)}
                </div>
              )}
              {run.ms !== undefined && !run.running && (
                <div className="flex flex-wrap gap-1.5 text-2xs">
                  <span className="rounded bg-stone-100 px-2 py-0.5 font-mono text-stone-600">{fmtMs(run.ms)}</span>
                  <span className="rounded-full bg-fuchsia-50 px-2 py-0.5 text-fuchsia-700">{run.llm} LLM call{run.llm === 1 ? "" : "s"}</span>
                </div>
              )}
              {run.metrics && <MetricsCard m={run.metrics} onOpen={() => setMapOf(run.metrics!)} />}
              {!run.running && run.ms !== undefined && (
                <div className="flex items-center gap-2 rounded-xl bg-white/50 px-3 py-2 text-2xs leading-snug text-stone-600 ring-1 ring-stone-200">
                  <span className="min-w-0 flex-1">This one-question test is not saved to Results. To compare this board with others, score it on all 12 golden questions.</span>
                  <button type="button" onClick={goldenBoard} disabled={!!goldenRun.label}
                    className="btn-secondary shrink-0 rounded-md px-2 py-1 text-2xs font-semibold text-accent ring-1 ring-stone-300 disabled:opacity-40">Golden set</button>
                </div>
              )}
              {!run.running && !run.metrics && isGolden && (
                <div className="rounded-2xl bg-sky-50/70 px-3 py-2 text-2xs text-sky-800 ring-1 ring-sky-200">
                  Golden question: after the run you get precision@k, recall@k, MRR and NDCG against its labelled chunks.
                </div>
              )}
              <div className="rounded-2xl card p-3 text-2xs text-stone-500 ring-1 ring-stone-200">
                <div className="mb-1 font-semibold text-stone-600">This board compiles to</div>
                <div className="flex flex-wrap gap-1">
                  {Object.entries(config).filter(([, v]) => v === true).map(([k]) => <span key={k} className="rounded-full card px-2 py-px font-mono text-2xs ring-1 ring-stone-200">{k}</span>)}
                  <span className="rounded-full card px-2 py-px font-mono text-2xs ring-1 ring-stone-200">top_k {String(config.top_k)}</span>
                  <span className="rounded-full card px-2 py-px font-mono text-2xs ring-1 ring-stone-200">fusion {String(config.fusion)}</span>
                </div>
              </div>
            </div>
          )}
        </aside>

        {/* results sheet */}
        {sheet && (
          <div className="glass-strong absolute inset-x-0 bottom-0 z-30 flex h-[86%] flex-col overflow-hidden rounded-2xl bg-canvas/95! animate-fade-up">
            <div className="flex items-center gap-3 border-b border-stone-200 px-5 py-3">
              <Icon name="flag" className="size-4 text-accent" />
              <div className="text-sm font-semibold text-stone-900">Golden set results</div>
              <span className="hidden text-2xs text-stone-500 lg:inline">how well each pipeline finds the right chunk for 12 questions with a known answer</span>
              <button type="button" onClick={goldenClassics} disabled={!!goldenRun.label}
                className="ml-auto rounded-lg btn-secondary px-3 py-1 text-xs font-medium text-stone-700 ring-1 ring-stone-300 transition hover:bg-white disabled:opacity-40">
                Run the 4 classics
              </button>
              <button type="button" onClick={goldenBoard} disabled={!!goldenRun.label} title={`scores ${runName(nodes, active, config)} on the 12 golden questions and saves it here`}
                className="btn-primary flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-semibold disabled:opacity-40">
                <Icon name="flag" className="size-3.5" />Score this board
              </button>
              <button type="button" aria-label="close results" onClick={() => setSheet(false)} className="flex size-7 items-center justify-center rounded-full bg-black/5 text-stone-500 hover:bg-black/10"><Icon name="x" className="size-3.5" /></button>
            </div>
            <div className="flex min-h-0 flex-1">
              <aside className="w-64 shrink-0 overflow-y-auto border-r border-stone-200 p-3 xl:w-72">
                <div className="mb-2 px-1">
                  <div className="text-2xs font-semibold tracking-wider text-stone-500 uppercase">Runs ({runs.length})</div>
                  <div className="text-2xs leading-snug text-stone-500">Tick runs to compare them. Each bar is one question, green = found.</div>
                  <div className="mt-1.5 rounded-lg bg-accent/[0.06] px-2 py-1.5 text-2xs leading-snug text-stone-600 ring-1 ring-accent/15">
                    Only <b>Golden set</b> runs are saved here: they score the board on all 12 questions. <b>Run question</b> tests one question and shows its result on the board only.
                  </div>
                </div>
                <RunList runs={runs} chosen={chosen}
                  onToggle={(id) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]))}
                  onDelete={async (id) => { await api.deleteRun(id); setRuns((x) => x.filter((y) => y.id !== id)); setChosen((c) => c.filter((x) => x !== id)); }} />
              </aside>
              <div className="min-w-0 flex-1 space-y-6 overflow-y-auto px-5 py-4">
                {goldenRun.error && <div className="rounded-xl bg-red-50 px-4 py-2 text-sm text-red-700">{goldenRun.error}</div>}
                {(goldenRun.label || goldenRun.rows.length > 0) && (
                  <section>
                    <div className="mb-1.5 flex items-center gap-2 text-xs text-stone-600">
                      {goldenRun.label && <Spinner />}<b>{goldenRun.label ? `Running ${goldenRun.label}` : "Last run"}</b> · {goldenRun.rows.length} of {goldenRun.total} questions
                    </div>
                    <RowsTable rows={goldenRun.rows} total={goldenRun.total} onOpen={setMapOf} />
                  </section>
                )}
                <HowToRead k={chosenRuns[0]?.summary.k ?? config.top_k} />
                <Compare runs={chosenRuns} onOpen={setMapOf} />
              </div>
            </div>
          </div>
        )}
        {mapOf && <MetricsModal m={mapOf} onClose={() => setMapOf(null)} />}
      </div>
    </div>
  );
}

export function Experiments(props: Props) {
  const { catalog } = useApp();
  if (!catalog) return null;
  return <ReactFlowProvider><Board {...props} /></ReactFlowProvider>;
}
