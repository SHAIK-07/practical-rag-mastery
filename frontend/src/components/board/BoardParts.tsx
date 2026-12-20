import { BaseEdge, EdgeLabelRenderer, Handle, Position, getBezierPath, getSmoothStepPath, useReactFlow, type Edge, type EdgeProps, type NodeProps } from "@xyflow/react";
import { IconTile } from "../Icon";
import { LlmBadge, fmtMs, stageStyle, useApp } from "../ui";
import { BLOCK, type BlockNode, type RunStatus } from "./blocks";

// soft stage tint behind the block's line icon (the stage colour carries meaning: same hue as its chip)
export const ICON_TONE: Record<string, string> = {
  Input: "bg-stone-100 text-stone-700", Output: "bg-stone-100 text-stone-700", Cache: "bg-lime-50 text-lime-700", Agentic: "bg-violet-50 text-violet-700",
  Query: "bg-sky-50 text-sky-700", Retrieve: "bg-emerald-50 text-emerald-700", "Post-process": "bg-amber-50 text-amber-700",
  Corrective: "bg-rose-50 text-rose-700", Context: "bg-indigo-50 text-indigo-700", Generate: "bg-teal-50 text-teal-700",
};

const STATUS_RING: Record<RunStatus, string> = {
  idle: "ring-1 ring-stone-200",
  queued: "ring-2 ring-accent/35",
  done: "ring-2 ring-emerald-500/70",
  skipped: "ring-1 ring-black/10",
  error: "ring-2 ring-red-400",
  ignored: "ring-1 ring-black/10",
};

const handleStyle = { width: 12, height: 12, background: "white", border: "2px solid #0a6cf0", boxShadow: "none" };

function paramText(params: Record<string, unknown>) {
  const short: Record<string, string> = { top_k: "top", freshness_penalty: "stale −", alpha: "α", mmr_lambda: "λ", pool: "pool", multi_query_n: "n", token_budget: "budget", self_query_guard: "guard", semantic_threshold: "≥", cache_scope: "scope" };
  return Object.entries(params).map(([k, v]) => `${short[k] ?? k} ${typeof v === "boolean" ? (v ? "on" : "off") : v}`).join(" · ");
}

export function BlockView({ data, selected }: NodeProps<BlockNode>) {
  const { catalog } = useApp();
  const def = BLOCK[data.type];
  const strategy = catalog?.strategies.find((s) => s.key === def.catalogKey);
  const llm = def.type === "rrf" || def.type === "weighted" ? 0 : strategy?.llm_calls ?? 0;
  const status = data.status;
  const ignored = status === "ignored";
  return (
    <div className={`group relative w-[210px] rounded-xl bg-white/90 shadow-[inset_0_1px_0_white,0_2px_8px_-3px_rgb(15_23_42/0.15)] transition-all duration-200
      ${selected ? "ring-2 ring-accent" : STATUS_RING[status]}
      ${ignored ? "opacity-55 [border:1.5px_dashed_rgb(0_0_0/0.18)]" : ""} ${status === "queued" ? "animate-pulse" : ""}`}>
      {def.type !== "question" && <Handle type="target" position={Position.Left} style={handleStyle} />}
      {def.type !== "answer" && <Handle type="source" position={Position.Right} style={handleStyle} />}
      <div className="flex items-center gap-2.5 px-3 pt-2.5 pb-2">
        <IconTile name={def.icon} tone={ICON_TONE[def.stage]} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-small font-semibold text-stone-800">{def.label}</div>
          <div className={`text-2xs font-medium ${stageStyle(def.stage).text}`}>{def.group}</div>
        </div>
        {status === "done" && <span className="flex size-4.5 items-center justify-center rounded-full bg-emerald-500 text-2xs text-white animate-pop">✓</span>}
        {status === "error" && <span className="flex size-4.5 items-center justify-center rounded-full bg-red-500 text-2xs text-white animate-pop">!</span>}
      </div>
      {(Object.keys(data.params).length > 0 || llm > 0) && (
        <div className="flex items-center gap-1.5 px-3 pb-2 text-2xs text-stone-500">
          <span className="min-w-0 flex-1 truncate font-mono">{paramText(data.params)}</span>
          <LlmBadge calls={llm} />
        </div>
      )}
      {ignored && <div className="px-3 pb-2 text-2xs text-stone-500">not connected · ignored</div>}
      {data.summary && !ignored && (
        <div className="border-t border-stone-200 px-3 py-1.5 text-2xs leading-snug text-stone-600 animate-fade-in">
          <div className="line-clamp-3">{data.summary}</div>
          {(data.ms || data.llm) ? (
            <div className="mt-0.5 flex gap-2 font-mono text-2xs text-stone-500">
              {data.ms ? <span>{fmtMs(data.ms)}</span> : null}{data.llm ? <span className="text-fuchsia-600">{data.llm} LLM</span> : null}
            </div>
          ) : null}
        </div>
      )}
      {status === "skipped" && !data.summary && <div className="px-3 pb-2 text-2xs text-stone-500">not reached this run</div>}
    </div>
  );
}

export type FlowEdgeData = { state: "idle" | "flowing" | "done" | "ignored" };
export type FlowEdge = Edge<FlowEdgeData, "flow">;

export function FlowEdgeView({ id, target, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data, selected, markerEnd }: EdgeProps<FlowEdge>) {
  // a link that wraps to the next row of a long board runs along the gap between the rows, not across the blocks
  const wraps = targetX < sourceX - 40;
  const { setEdges, getNode } = useReactFlow();
  const gap = wraps ? (getNode(target)?.data as { gapAbove?: number } | undefined)?.gapAbove : undefined;
  const centerY = gap != null && gap > sourceY && gap < targetY ? gap : undefined;   // a block moved by hand: plain midpoint
  const [path, labelX, labelY] = wraps
    ? getSmoothStepPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition, borderRadius: 18, offset: 22, centerY })
    : getBezierPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition, curvature: 0.35 });
  const state = data?.state ?? "idle";
  const stroke = selected ? "#0a6cf0" : state === "done" ? "#5aa9ff" : state === "flowing" ? "#0a6cf0" : state === "ignored" ? "#cbd5e1" : "#94a3b8";
  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} interactionWidth={18}
        style={{ stroke, strokeWidth: selected || state !== "idle" ? 2.5 : 2, strokeDasharray: state === "ignored" ? "5 5" : undefined, transition: "stroke 0.4s" }} />
      {state === "flowing" && (
        <>
          <path d={path} fill="none" stroke="#0a6cf0" strokeOpacity={0.35} strokeWidth={6} strokeDasharray="4 14" className="board-flow" />
          <circle r={4} fill="#0a6cf0" stroke="white" strokeWidth={1.5}>
            <animateMotion dur="1.1s" repeatCount="indefinite" path={path} />
          </circle>
        </>
      )}
      {selected && (
        <EdgeLabelRenderer>
          <button type="button" onClick={() => setEdges((es) => es.filter((e) => e.id !== id))} title="remove link"
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`, pointerEvents: "all" }}
            className="nodrag nopan absolute flex size-6 items-center justify-center rounded-full bg-white text-xs text-stone-500 shadow-sm ring-1 ring-black/10 animate-pop hover:bg-red-50 hover:text-red-600">✕</button>
        </EdgeLabelRenderer>
      )}
    </>
  );
}
