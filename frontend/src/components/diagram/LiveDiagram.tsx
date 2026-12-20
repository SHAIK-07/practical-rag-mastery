import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useInView } from "../guide/common";
import { Spinner } from "../ui";
import { explain, fromGuide } from "./glossary";

type MermaidApi = typeof import("mermaid").default;
let mermaidPromise: Promise<MermaidApi> | null = null;

/** mermaid is big: load it the first time a diagram is shown. It is used only for layout; the motion is ours. */
function loadMermaid() {
  mermaidPromise ??= import("mermaid").then(({ default: m }) => {
    m.initialize({
      theme: "base",
      securityLevel: "strict",
      themeVariables: {
        fontFamily: "-apple-system, BlinkMacSystemFont, Inter, Segoe UI, sans-serif",
        primaryColor: "#eef4ff", primaryBorderColor: "#9dbcf7", primaryTextColor: "#1d1d1f",
        secondaryColor: "#f3eefe", tertiaryColor: "#eefaf4", lineColor: "#8a94a6",
        clusterBkg: "#f7f8fb", clusterBorder: "#d9deea", edgeLabelBackground: "#ffffff",
      },
    });
    return m;
  });
  return mermaidPromise;
}

type GNode = { id: string; label: string; el: SVGGElement; level: number; x: number; y: number };
type GEdge = { id: string; from: string; to: string; el: SVGGElement; path: SVGPathElement | null; label: Element | null };
type Graph = { nodes: Map<string, GNode>; edges: GEdge[]; order: string[] };

const STEP_MS = 130;
const WALK_MS = 1800;
const clean = (s: string | null) => (s ?? "").replace(/\s+/g, " ").trim();

/** Reads nodes and edges from mermaid's flowchart SVG (g.node[data-id], g.edge[data-ast="e:A>B"]). */
function readGraph(svg: SVGSVGElement): Graph | null {
  const nodeEls = [...svg.querySelectorAll<SVGGElement>("g.node[data-id]")];
  if (!nodeEls.length) return null;
  const nodes = new Map<string, GNode>();
  for (const el of nodeEls) {
    const m = /translate\(\s*([-\d.]+)[ ,]+([-\d.]+)/.exec(el.getAttribute("transform") ?? "");
    nodes.set(el.dataset.id!, { id: el.dataset.id!, label: clean(el.textContent), el, level: -1, x: m ? +m[1] : 0, y: m ? +m[2] : 0 });
  }
  const labels = new Map([...svg.querySelectorAll(".edgeLabel[data-id]")].map((l) => [l.getAttribute("data-id")!, l]));
  const edges: GEdge[] = [];
  for (const el of svg.querySelectorAll<SVGGElement>("g.edge[data-ast]")) {
    const [from, to] = (el.getAttribute("data-ast") ?? "").replace(/^e:/, "").split(">").map((s) => s.replace(/#\d+$/, ""));   // "GOLD#2" = 2nd edge to GOLD
    if (!nodes.has(from) || !nodes.has(to)) continue;
    const id = el.getAttribute("data-id") ?? `${from}>${to}`;
    edges.push({ id, from, to, el, path: el.querySelector("path"), label: labels.get(id) ?? null });
  }
  // levels: shortest hop distance from the roots (nodes nothing points to)
  const incoming = new Set(edges.map((e) => e.to));
  let frontier = [...nodes.keys()].filter((id) => !incoming.has(id));
  if (!frontier.length) frontier = [nodeEls[0].dataset.id!];
  frontier.forEach((id) => (nodes.get(id)!.level = 0));
  while (frontier.length) {
    const next: string[] = [];
    for (const id of frontier)
      for (const e of edges)
        if (e.from === id && nodes.get(e.to)!.level < 0) { nodes.get(e.to)!.level = nodes.get(id)!.level + 1; next.push(e.to); }
    frontier = next;
  }
  const maxLevel = Math.max(0, ...[...nodes.values()].map((n) => n.level));
  nodes.forEach((n) => { if (n.level < 0) n.level = maxLevel + 1; });
  const order = [...nodes.values()].sort((a, b) => a.level - b.level || a.y - b.y || a.x - b.x).map((n) => n.id);
  return { nodes, edges, order };
}

/** Reads the drawn graph and owns selection + walk-through. Used by the inline diagram and the full-screen view. */
function useLiveGraph(svg: string, initialSel: string | null = null) {
  const host = useRef<HTMLDivElement>(null);
  const [graph, setGraph] = useState<Graph | null>(null);
  const [sel, setSel] = useState<string | null>(initialSel);
  const [walk, setWalk] = useState(-1);

  // read the drawn graph once, and give every node and edge its entrance delay
  useLayoutEffect(() => {
    const root = host.current?.querySelector("svg");
    if (!root) return;
    const g = readGraph(root);
    setGraph(g);
    if (!g) return;
    g.nodes.forEach((n) => n.el.style.setProperty("--d", `${n.level * STEP_MS}ms`));
    for (const e of g.edges) {
      const delay = `${g.nodes.get(e.from)!.level * STEP_MS + 80}ms`;
      e.el.style.setProperty("--d", delay);
      (e.label as SVGElement | null)?.style?.setProperty("--d", delay);
      try { if (e.path) e.path.style.setProperty("--len", String(Math.ceil(e.path.getTotalLength()))); } catch { /* not measurable: no draw-in */ }
    }
  }, [svg]);

  // highlight the selected step, its neighbours and arrows; send dots along its outgoing arrows
  useEffect(() => {
    const root = host.current?.querySelector("svg");
    if (!root || !graph) return;
    root.querySelectorAll(".mm-on, .mm-sel").forEach((el) => el.classList.remove("mm-on", "mm-sel"));
    root.querySelectorAll(".mm-dot").forEach((el) => el.remove());
    if (!sel) return;
    graph.nodes.get(sel)?.el.classList.add("mm-on", "mm-sel");
    for (const e of graph.edges) {
      if (e.from !== sel && e.to !== sel) continue;
      e.el.classList.add("mm-on");
      e.label?.classList.add("mm-on");
      graph.nodes.get(e.from === sel ? e.to : e.from)?.el.classList.add("mm-on");
      const d = e.path?.getAttribute("d");
      if (e.from === sel && d && e.path?.parentNode) {
        for (const offset of [0, 0.5]) {
          const dot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
          dot.setAttribute("r", "4");
          dot.setAttribute("class", "mm-dot");
          const motion = document.createElementNS("http://www.w3.org/2000/svg", "animateMotion");
          motion.setAttribute("dur", "1.4s");
          motion.setAttribute("repeatCount", "indefinite");
          motion.setAttribute("begin", `${offset * 1.4}s`);
          motion.setAttribute("path", d);
          dot.appendChild(motion);
          e.path.parentNode.appendChild(dot);
        }
      }
    }
  }, [sel, graph]);

  // ▶ walk through the flow, one step at a time
  useEffect(() => {
    if (walk < 0 || !graph) return;
    setSel(graph.order[walk]);
    const t = window.setTimeout(() => setWalk(walk + 1 < graph.order.length ? walk + 1 : -1), WALK_MS);
    return () => window.clearTimeout(t);
  }, [walk, graph]);

  const onClick = (ev: React.MouseEvent) => {
    if (!graph) return;
    const n = (ev.target as Element).closest?.("g.node[data-id]") as SVGGElement | null;
    setWalk(-1);
    setSel(n?.dataset.id && n.dataset.id !== sel ? n.dataset.id : null);
  };
  const pick = (id: string) => { setWalk(-1); setSel(id); };
  const toggleWalk = () => setWalk(walk >= 0 ? -1 : 0);
  return { host, graph, sel, walk, onClick, pick, toggleWalk };
}

function WalkBar({ live }: { live: ReturnType<typeof useLiveGraph> }) {
  const { graph, sel, walk, toggleWalk } = live;
  if (!graph) return <span className="mr-auto">diagram</span>;
  return (
    <>
      <span className="size-1.5 rounded-full bg-accent" />
      <span>{walk >= 0 ? `Step ${walk + 1} of ${graph.order.length}` : sel ? "Click another step, or the background to reset" : "Click any step to see what it does"}</span>
      <button type="button" onClick={toggleWalk}
        className="ml-auto rounded-full bg-accent/10 px-2.5 py-0.5 font-medium text-accent transition hover:bg-accent/15">
        {walk >= 0 ? "❚❚ Stop" : "▶ Walk through"}
      </button>
    </>
  );
}

export function Mermaid({ code, context = "", onGuide }: { code: string; context?: string; onGuide?: (name: string) => void }) {
  const id = "m" + useId().replace(/[^a-zA-Z0-9]/g, "");
  const [svg, setSvg] = useState("");
  const [error, setError] = useState("");
  const [zoom, setZoom] = useState(false);
  const [viewRef, seen] = useInView<HTMLElement>(0.2);
  const live = useLiveGraph(svg);
  const { host, graph, sel, onClick, pick } = live;

  useEffect(() => {
    let alive = true;
    loadMermaid()
      .then((m) => m.render(id, code))
      .then((r) => { if (alive) setSvg(r.svg); })
      .catch((e) => { if (alive) setError(String(e?.message ?? e)); });
    return () => { alive = false; };
  }, [id, code]);

  if (error)
    return (
      <div className="my-3 rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs">
        <div className="mb-1 font-medium text-amber-800">Diagram could not be drawn: {error.slice(0, 200)}</div>
        <pre className="overflow-x-auto font-mono text-2xs text-stone-600">{code}</pre>
      </div>
    );
  if (!svg) return <div className="my-3 flex h-24 items-center justify-center rounded-2xl glass-subtle"><Spinner /></div>;

  return (
    <>
      <figure ref={viewRef} className="not-prose my-4 overflow-hidden rounded-2xl card ring-1 ring-stone-200">
        <div className="flex items-center gap-2 border-b border-stone-200 px-3 py-1.5 text-2xs text-stone-500">
          <WalkBar live={live} />
          <button type="button" onClick={() => { if (live.walk >= 0) live.toggleWalk(); setZoom(true); }} title="enlarge" className="rounded-full px-2 py-0.5 transition hover:bg-black/5">⤢</button>
        </div>
        <div ref={host} onClick={onClick}
          className={`${graph ? "mm-live" : ""} ${seen ? "mm-seen" : ""} ${sel ? "mm-focus" : ""} overflow-x-auto p-4 [&_svg]:mx-auto [&_svg]:h-auto [&_svg]:max-h-[520px] [&_svg]:max-w-full`}
          dangerouslySetInnerHTML={{ __html: svg }} />
        {graph && sel && graph.nodes.has(sel) && (
          <StepInfo key={sel} graph={graph} id={sel} context={context} onGuide={onGuide} onPick={pick} />
        )}
      </figure>
      {zoom && <ZoomView svg={svg} initialSel={sel} context={context} onGuide={onGuide} onClose={() => setZoom(false)} />}
    </>
  );
}

function StepInfo({ graph, id, context, onGuide, onPick }: {
  graph: Graph; id: string; context: string; onGuide?: (name: string) => void; onPick: (id: string) => void;
}) {
  const node = graph.nodes.get(id)!;
  const term = explain(node.label);
  const lines = useMemo(() => fromGuide(node.label, context, term), [node.label, context, term]);
  const lesson = /^(\d\d)\s/.exec(node.label)?.[1];
  const lessonFile = lesson ? new RegExp(`\\b(${lesson}_[\\w]+)\\.md`).exec(context)?.[1] : undefined;
  const ins = graph.edges.filter((e) => e.to === id), outs = graph.edges.filter((e) => e.from === id);
  const chip = (nid: string, label: string | null | undefined) => (
    <button key={nid + (label ?? "")} type="button" onClick={() => onPick(nid)}
      className="rounded-full bg-white px-2 py-0.5 text-2xs text-stone-700 ring-1 ring-black/10 transition hover:ring-accent/50">
      {graph.nodes.get(nid)!.label.slice(0, 40)}{label ? <span className="text-stone-500"> · {clean(label)}</span> : null}
    </button>
  );
  return (
    <div className="border-t border-stone-200 bg-stone-50 px-4 py-3 animate-fade-up">
      <div className="mb-1 flex flex-wrap items-baseline gap-2">
        <span className="text-2xs font-semibold tracking-wide text-accent uppercase">About this step</span>
        <b className="text-sm text-stone-900">{node.label}</b>
        {term && term.title.toLowerCase() !== node.label.toLowerCase() && <span className="rounded-full bg-black/5 px-2 py-px text-2xs text-stone-600">{term.title}</span>}
      </div>
      {term ? <p className="text-small leading-relaxed text-stone-700">{term.text}</p>
        : <p className="text-small text-stone-500">A step in this flow; its neighbours below show what feeds it and what it leads to.</p>}
      {lines.length > 0 && (
        <div className="mt-2 space-y-1">
          <div className="text-2xs font-medium text-stone-500">In this guide</div>
          {lines.map((l) => <p key={l} className="border-l-2 border-accent/30 pl-2 text-small leading-relaxed text-stone-600">{l}</p>)}
        </div>
      )}
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-2xs text-stone-500">
        {ins.length > 0 && <>comes from {ins.map((e) => chip(e.from, e.label?.textContent))}</>}
        {outs.length > 0 && <span className="ml-1 flex flex-wrap items-center gap-1.5">leads to {outs.map((e) => chip(e.to, e.label?.textContent))}</span>}
        {lessonFile && onGuide && (
          <button type="button" onClick={() => onGuide(lessonFile)} className="btn-primary ml-auto rounded-md px-3 py-1 text-2xs">Open lesson {lesson} →</button>
        )}
      </div>
    </div>
  );
}

/** Full-screen view, as interactive as the inline one. Portalled to <body>: a `fixed` element inside a glass panel
 *  (backdrop-filter) would be positioned against that panel instead of the window.
 *  Wheel zooms at the cursor, drag pans (a drag is not a click), double-click resets. */
function ZoomView({ svg, initialSel, context, onGuide, onClose }: {
  svg: string; initialSel: string | null; context: string; onGuide?: (name: string) => void; onClose: () => void;
}) {
  const live = useLiveGraph(svg, initialSel);
  const { host, graph, sel, onClick, pick } = live;
  const [view, setView] = useState({ k: 1, x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ x: number; y: number; vx: number; vy: number; moved: boolean } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", key);
    const el = box.current;
    const wheel = (e: WheelEvent) => {         // non-passive, so the page behind doesn't scroll
      e.preventDefault();
      const r = el!.getBoundingClientRect();
      const cx = e.clientX - r.left - r.width / 2, cy = e.clientY - r.top - r.height / 2;
      setView((v) => {
        const k = Math.min(6, Math.max(0.5, v.k * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
        return { k, x: cx - ((cx - v.x) * k) / v.k, y: cy - ((cy - v.y) * k) / v.k };
      });
    };
    el?.addEventListener("wheel", wheel, { passive: false });
    return () => { window.removeEventListener("keydown", key); el?.removeEventListener("wheel", wheel); };
  }, [onClose]);
  const zoomBy = (f: number) => setView((v) => ({ ...v, k: Math.min(6, Math.max(0.5, v.k * f)) }));
  const btn = "rounded-full bg-black/5 transition hover:bg-black/10";
  return createPortal(
    <div className="fixed inset-0 z-[80] flex flex-col bg-black/35 p-6 animate-fade-in" onClick={onClose}>
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-3xl bg-white shadow-2xl animate-pop" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-stone-200 px-4 py-2 text-xs text-stone-500">
          <WalkBar live={live} />
          <span className="ml-3 hidden text-stone-500 lg:inline">scroll to zoom · drag to move</span>
          <div className="flex items-center gap-1">
            <button type="button" onClick={() => zoomBy(1 / 1.25)} className={`size-7 text-sm ${btn}`}>−</button>
            <span className="w-12 text-center font-mono">{Math.round(view.k * 100)}%</span>
            <button type="button" onClick={() => zoomBy(1.25)} className={`size-7 text-sm ${btn}`}>+</button>
            <button type="button" onClick={() => setView({ k: 1, x: 0, y: 0 })} className={`px-2.5 py-1 ${btn}`}>Fit</button>
            <button type="button" onClick={onClose} title="close (Esc)" className={`ml-1 size-7 text-sm ${btn}`}>✕</button>
          </div>
        </div>
        <div className="flex min-h-0 flex-1">
          <div ref={box} className={`relative min-h-0 flex-1 overflow-hidden ${dragging ? "cursor-grabbing" : "cursor-grab"}`}
            onDoubleClick={() => setView({ k: 1, x: 0, y: 0 })}
            onPointerDown={(e) => { drag.current = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false }; }}
            onPointerMove={(e) => {
              const d = drag.current;
              if (!d) return;
              if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) { d.moved = true; setDragging(true); }
              if (d.moved) setView((v) => ({ ...v, x: d.vx + e.clientX - d.x, y: d.vy + e.clientY - d.y }));
            }}
            onPointerUp={() => { setDragging(false); setTimeout(() => { drag.current = null; }, 0); }}
            onPointerLeave={() => { setDragging(false); drag.current = null; }}>
            <div className="mm-zoom absolute inset-6 origin-center" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
              <div ref={host} className={`${graph ? "mm-live" : ""} mm-seen ${sel ? "mm-focus" : ""} h-full w-full`}
                onClick={(e) => { if (drag.current?.moved) return; onClick(e); }}
                dangerouslySetInnerHTML={{ __html: svg }} />
            </div>
          </div>
          {graph && sel && graph.nodes.has(sel) && (
            <aside className="w-[22rem] shrink-0 overflow-y-auto border-l border-stone-200 bg-stone-50/60 animate-slide-in">
              <StepInfo key={sel} graph={graph} id={sel} context={context} onGuide={onGuide ? (n) => { onClose(); onGuide(n); } : undefined} onPick={pick} />
            </aside>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
