// The experiment board: every block is one pipeline strategy. A board compiles to the same PipelineConfig the chat uses.
import type { Edge, Node } from "@xyflow/react";
import type { Config, Step } from "../../types";
import type { FlowEdge } from "./BoardParts";

export type BlockDef = {
  type: string;
  label: string;
  stage: string;          // colour (STAGE_STYLE key)
  group: string;          // palette heading
  order: number;          // pipeline position: links may only go forward (or sideways inside chainable groups)
  icon: string;
  set?: Config;           // config switched on by this block
  params?: string[];      // config keys edited in the inspector
  catalogKey?: string;    // strategy in /api/strategies (about text, LLM calls)
  kinds?: string[];       // trace step kinds that belong to this block
  fixed?: boolean;        // question / answer: always on the board
};

export const BLOCKS: BlockDef[] = [
  { type: "question", label: "Question", stage: "Input", group: "Input", order: 0, icon: "chat", fixed: true, kinds: ["question"] },
  // caches (notebook 10): answer caches come first, the retrieval caches sit just before the retrievers
  { type: "semantic_cache", label: "Semantic cache", stage: "Cache", group: "Cache", order: 0.5, icon: "magnet", set: { semantic_cache: true },
    params: ["semantic_threshold", "cache_scope"], catalogKey: "semantic_cache" },
  { type: "llm_cache", label: "Exact LLM cache", stage: "Cache", group: "Cache", order: 0.6, icon: "disk", set: { llm_cache: true }, catalogKey: "llm_cache" },
  { type: "embed_cache", label: "Query vector cache", stage: "Cache", group: "Cache", order: 3.5, icon: "grid", set: { embed_cache: true }, catalogKey: "embed_cache" },
  { type: "retrieval_cache", label: "Retrieval cache", stage: "Cache", group: "Cache", order: 3.6, icon: "database", set: { retrieval_cache: true },
    params: ["cache_scope"], catalogKey: "retrieval_cache" },
  { type: "router", label: "Router", stage: "Agentic", group: "Agentic", order: 1, icon: "compass", set: { router: true }, catalogKey: "router",
    kinds: ["router", "tax_inputs", "interrupt", "calculator", "refuse"] },
  { type: "rewrite_followup", label: "Follow-up rewrite", stage: "Query", group: "Query", order: 2, icon: "undo", set: { rewrite_followup: true }, catalogKey: "rewrite_followup", kinds: ["rewrite"] },
  { type: "multi_query", label: "Multi-query", stage: "Query", group: "Query", order: 2, icon: "shuffle", set: { multi_query: true }, params: ["multi_query_n"], catalogKey: "multi_query", kinds: ["multi_query"] },
  { type: "hyde", label: "HyDE", stage: "Query", group: "Query", order: 2, icon: "draft", set: { hyde: true }, catalogKey: "hyde", kinds: ["hyde"] },
  { type: "step_back", label: "Step-back", stage: "Query", group: "Query", order: 2, icon: "zoomout", set: { step_back: true }, catalogKey: "step_back", kinds: ["step_back"] },
  { type: "decompose", label: "Decomposition", stage: "Query", group: "Query", order: 2, icon: "split", set: { decompose: true }, catalogKey: "decompose", kinds: ["decompose"] },
  { type: "self_query", label: "Self-query filter", stage: "Query", group: "Query", order: 2, icon: "tag", set: { self_query: true }, params: ["self_query_guard"], catalogKey: "self_query", kinds: ["self_query"] },
  { type: "access_control", label: "Access control", stage: "Retrieve", group: "Filters", order: 3, icon: "lock", set: { access_control: true }, catalogKey: "access_control" },
  { type: "fresh_filter", label: "Freshness filter", stage: "Retrieve", group: "Filters", order: 3, icon: "calendar", set: { fresh_filter: true }, catalogKey: "fresh_filter" },
  { type: "sparse", label: "BM25 (sparse)", stage: "Retrieve", group: "Retrievers", order: 4, icon: "text", set: { sparse: true }, params: ["pool"], catalogKey: "sparse", kinds: ["sparse"] },
  { type: "dense", label: "Dense vectors", stage: "Retrieve", group: "Retrievers", order: 4, icon: "scatter", set: { dense: true }, params: ["pool"], catalogKey: "dense", kinds: ["embedding", "dense"] },
  { type: "personal_lane", label: "Personal lane", stage: "Retrieve", group: "Retrievers", order: 4, icon: "user", set: { personal_lane: true }, catalogKey: "personal_lane", kinds: ["personal"] },
  { type: "rrf", label: "RRF fusion", stage: "Retrieve", group: "Fusion", order: 5, icon: "merge", set: { fusion: "rrf" }, catalogKey: "fusion", kinds: ["fusion"] },
  { type: "weighted", label: "Weighted fusion", stage: "Retrieve", group: "Fusion", order: 5, icon: "scale", set: { fusion: "weighted" }, params: ["alpha"], catalogKey: "fusion", kinds: ["weighted"] },
  { type: "mmr", label: "MMR diversity", stage: "Retrieve", group: "Fusion", order: 6, icon: "spread", set: { mmr: true }, params: ["mmr_lambda"], catalogKey: "mmr", kinds: ["mmr"] },
  { type: "rerank", label: "Cross-encoder rerank", stage: "Post-process", group: "Ranking", order: 7, icon: "sort", set: { rerank: true }, params: ["top_k", "freshness_penalty"], catalogKey: "rerank", kinds: ["rerank"] },
  { type: "topk", label: "Take top-k", stage: "Post-process", group: "Ranking", order: 7, icon: "topk", params: ["top_k"], kinds: ["select"] },
  { type: "crag", label: "CRAG grader", stage: "Corrective", group: "Corrective", order: 8, icon: "checkcircle", set: { crag: true }, catalogKey: "crag", kinds: ["crag_grade", "crag_rewrite", "give_up"] },
  { type: "dedupe", label: "Dedupe", stage: "Context", group: "Context", order: 9, icon: "layers", set: { dedupe: true }, catalogKey: "dedupe" },
  { type: "parent_expand", label: "Parent expansion", stage: "Context", group: "Context", order: 9, icon: "book", set: { parent_expand: true }, catalogKey: "parent_expand" },
  { type: "graph_rag", label: "Graph RAG", stage: "Context", group: "Context", order: 9, icon: "network", set: { graph_rag: true }, catalogKey: "graph_rag" },
  { type: "compress", label: "Compression", stage: "Context", group: "Context", order: 9, icon: "minimize", set: { compress: true }, catalogKey: "compress" },
  { type: "token_budget", label: "Token budget", stage: "Context", group: "Context", order: 9, icon: "gauge", params: ["token_budget"], catalogKey: "token_budget" },
  { type: "edge_order", label: "Edge order", stage: "Context", group: "Context", order: 9, icon: "arrows", set: { edge_order: true }, catalogKey: "edge_order" },
  { type: "generate", label: "LLM answer", stage: "Generate", group: "Generate", order: 10, icon: "sparkle", set: { generate: true }, catalogKey: "generate", kinds: ["generate"] },
  { type: "self_rag", label: "Self-RAG check", stage: "Generate", group: "Generate", order: 11, icon: "search", set: { self_rag: true }, catalogKey: "self_rag", kinds: ["self_rag"] },
  { type: "answer", label: "Answer", stage: "Output", group: "Output", order: 12, icon: "flag", fixed: true },
];
export const BLOCK = Object.fromEntries(BLOCKS.map((b) => [b.type, b])) as Record<string, BlockDef>;
const CHAINABLE = new Set(["Query", "Filters", "Context"]);

// Within the context stage the backend applies steps in this order; the layout follows it.
const CONTEXT_ORDER = ["dedupe", "parent_expand", "graph_rag", "compress", "token_budget", "edge_order"];
const CONTEXT_STEP: Record<string, string> = {
  dedupe: "dedupe", "parent expansion": "parent_expand", "graph RAG": "graph_rag", compression: "compress", "edge order": "edge_order",
};

export type RunStatus = "idle" | "queued" | "done" | "skipped" | "error" | "ignored";
export type BlockData = {
  type: string;
  gapAbove?: number;      // y of the gap above this block's row (set by layout), where links that wrap a row run
  params: Config;
  status: RunStatus;
  summary?: string;
  ms?: number;
  llm?: number;
  blocked?: Record<string, number>;   // filters: chunks removed per retriever
  steps: Step[];
};
export type BlockNode = Node<BlockData, "block">;

let counter = 0;
export const newId = (type: string) => `${type}-${Date.now().toString(36)}-${counter++}`;

export function makeNode(type: string, position: { x: number; y: number }, defaults: Config, params?: Config): BlockNode {
  const def = BLOCK[type];
  const p: Config = {};
  for (const key of def.params ?? []) p[key] = params?.[key] ?? defaults[key];
  if (type === "token_budget" && !Number(p.token_budget)) p.token_budget = 2500;
  return { id: type === "question" || type === "answer" ? type : newId(type), type: "block", position,
    deletable: !def.fixed, data: { type, params: p, status: "idle", steps: [] } };
}

/** A link is valid when it goes forward in the pipeline (or sideways between chainable blocks such as context steps). */
export function validLink(sourceType: string, targetType: string) {
  const a = BLOCK[sourceType], b = BLOCK[targetType];
  if (!a || !b || sourceType === targetType || b.type === "question" || a.type === "answer") return false;
  if (a.order < b.order) return true;
  return a.order === b.order && CHAINABLE.has(a.group) && a.group === b.group;
}

/** Blocks reachable from the Question block: the others are ignored when the board runs. */
export function activeIds(nodes: BlockNode[], edges: Edge[]) {
  const next = new Map<string, string[]>();
  for (const e of edges) next.set(e.source, [...(next.get(e.source) ?? []), e.target]);
  const seen = new Set<string>(["question"]);
  const queue = ["question"];
  while (queue.length) for (const t of next.get(queue.shift()!) ?? []) if (!seen.has(t)) { seen.add(t); queue.push(t); }
  return new Set(nodes.filter((n) => seen.has(n.id)).map((n) => n.id));
}

export function compile(nodes: BlockNode[], edges: Edge[], defaults: Config) {
  const active = activeIds(nodes, edges);
  const config: Config = { ...defaults };
  for (const [k, v] of Object.entries(defaults)) if (typeof v === "boolean" && k !== "self_query_guard" && k !== "cache_scope") config[k] = false;
  config.token_budget = 0;
  config.fusion = "rrf";
  const on = nodes.filter((n) => active.has(n.id));
  for (const n of on) {
    const def = BLOCK[n.data.type];
    Object.assign(config, def.set ?? {}, n.data.params);
  }
  const rerank = on.find((n) => n.data.type === "rerank");
  if (rerank) config.top_k = rerank.data.params.top_k;
  const problems: string[] = [];
  const has = (t: string) => on.some((n) => n.data.type === t);
  if (!config.sparse && !config.dense && !config.personal_lane) problems.push("Connect at least one retriever (BM25, Dense or Personal lane).");
  if (has("weighted") && !(config.sparse && config.dense)) problems.push("Weighted fusion needs both BM25 and Dense.");
  if (has("rrf") && has("weighted")) problems.push("Use one fusion block: RRF or Weighted.");
  if (!active.has("answer")) problems.push("Link the pipeline to the Answer block.");
  return { config, active, problems };
}

/** Which board blocks a trace step lights up. */
export type StepHit = { type: string; summary: string; lane?: string; count?: number };

export function blocksForStep(step: Step): StepHit[] {
  if (step.kind === "cache") {
    const type = step.name.startsWith("Semantic") ? "semantic_cache" : step.name.startsWith("Retrieval") ? "retrieval_cache" : "llm_cache";
    return [{ type, summary: step.summary }];
  }
  const inner: StepHit[] = [];                       // caches used inside another step
  if (step.kind === "embedding" && (step.data.embedding_cache === "hit" || step.data.embedding_cache === "miss"))
    inner.push({ type: "embed_cache", summary: step.data.embedding_cache === "hit" ? "HIT: vector reused, model not run" : "miss: embedded, vector stored" });
  if (step.kind === "generate" && (step.data.llm_cache === "hit" || step.data.llm_cache === "miss"))
    inner.push({ type: "llm_cache", summary: step.data.llm_cache === "hit" ? "HIT: answer reused, 0 LLM calls" : "miss: answer generated and stored" });
  if (step.kind === "context") {
    const history = (step.data.history as { step: string; chunks: number; tokens: number }[] | undefined) ?? [];
    return history.slice(1).map((h) => ({
      type: h.step.startsWith("budget") ? "token_budget" : CONTEXT_STEP[h.step] ?? "",
      summary: `${h.chunks} chunks · ${h.tokens.toLocaleString("en-IN")} tokens after this step`,
    })).filter((x) => x.type);
  }
  const out: StepHit[] = [...BLOCKS.filter((b) => b.kinds?.includes(step.kind)).map((b) => ({ type: b.type, summary: step.summary })), ...inner];
  // filters work inside the retrievers: count what they removed there
  const removed = { ...(step.data.removed as Record<string, number> | undefined), ...(step.data.removed_from_unfiltered_top as Record<string, number> | undefined) };
  const access = Object.entries(removed).filter(([k]) => k.startsWith("access")).reduce((n, [, v]) => n + v, 0);
  const stale = removed["stale page"] ?? 0;
  if (step.kind === "sparse" || step.kind === "dense" || step.kind === "weighted") {
    const lane = step.kind === "sparse" ? "BM25" : step.kind;
    out.push({ type: "access_control", summary: "", lane, count: access });
    out.push({ type: "fresh_filter", summary: "", lane, count: stale });
  }
  return out;
}

// ------------------------------------------------------------------ layout
const COL = 250, ROW = 118, ROW_GAP = 90;

const NODE_W = 210, NODE_H = 80;

/** Columns per row that let the board be drawn biggest on a canvas of this size: one long row on a wide screen, a few
 * rows when the pipeline is long. Never below 3 columns a row, so a row still reads as a pipeline. */
export function bestPerRow(nodes: BlockNode[], width: number, height: number) {
  const cols = [...new Set(nodes.map((n) => column(n.data.type)))].sort((a, b) => a - b);
  const tall = (c: number) => nodes.filter((m) => column(m.data.type) === c).length;
  let best = cols.length, bestZoom = 0;
  for (let p = cols.length; p >= Math.min(3, cols.length); p--) {         // from one row down: ties keep fewer rows
    let h = -ROW_GAP;
    for (let i = 0; i < cols.length; i += p) h += Math.max(...cols.slice(i, i + p).map(tall)) * ROW + ROW_GAP;
    const zoom = Math.min(1, width / (Math.min(p, cols.length) * COL - COL + NODE_W + 80), height / (h - ROW + NODE_H + 60));
    if (zoom > bestZoom + 0.02) { best = p; bestZoom = zoom; }    // more rows only when they really help (past 100% is no help)
  }
  return best;
}

function column(type: string) {
  const def = BLOCK[type];
  if (type === "embed_cache" || type === "retrieval_cache") return 3.5;     // one column, stacked
  if (type === "semantic_cache" || type === "llm_cache") return 0.5;
  if (def.group === "Context") return 9 + CONTEXT_ORDER.indexOf(type) * 0.01;
  if (def.group === "Filters") return 3 + (type === "fresh_filter" ? 0.01 : 0);
  return def.order;
}

/** Places blocks in pipeline order, left to right; blocks of one column are stacked and centred. A long pipeline wraps
 * into rows of `perRow` columns, read like lines of text, so it stays readable on a narrow canvas. */
export function layout(nodes: BlockNode[], perRow = Infinity): BlockNode[] {
  const cols = [...new Set(nodes.map((n) => column(n.data.type)))].sort((a, b) => a - b);
  const stack = (c: number) => nodes.filter((m) => column(m.data.type) === c);
  const centre: number[] = [], gap: (number | undefined)[] = [];
  for (let start = 0, y = 0; start < cols.length; start += perRow) {
    const tallest = Math.max(...cols.slice(start, start + perRow).map((c) => stack(c).length));
    gap.push(start ? y - (ROW_GAP + ROW - NODE_H) / 2 : undefined);   // halfway between the last row's bottom and this row's top
    centre.push(y + ((tallest - 1) * ROW) / 2);
    y += tallest * ROW + ROW_GAP;
  }
  return nodes.map((n) => {
    const c = column(n.data.type);
    const same = stack(c);
    const k = cols.indexOf(c);
    const row = Math.floor(k / perRow);
    return { ...n, data: { ...n.data, gapAbove: gap[row] }, position: { x: (k % perRow) * COL, y: centre[row] + (same.indexOf(n) - (same.length - 1) / 2) * ROW } };
  });
}

/** Turns a preset's config into blocks, linked column to column. */
export function fromConfig(config: Config, defaults: Config, canvas?: { width: number; height: number }) {
  const types = ["question"];
  for (const t of ["semantic_cache", "llm_cache"]) if (config[t]) types.push(t);
  if (config.router) types.push("router");
  for (const t of ["rewrite_followup", "multi_query", "hyde", "step_back", "decompose", "self_query"]) if (config[t]) types.push(t);
  if (config.access_control) types.push("access_control");
  if (config.fresh_filter) types.push("fresh_filter");
  for (const t of ["embed_cache", "retrieval_cache"]) if (config[t]) types.push(t);
  for (const t of ["sparse", "dense", "personal_lane"]) if (config[t]) types.push(t);
  const lanes = ["sparse", "dense", "personal_lane"].filter((t) => config[t]).length;
  const queries = ["multi_query", "hyde", "step_back", "decompose"].some((t) => config[t]);
  if (config.fusion === "weighted" && config.sparse && config.dense) types.push("weighted");
  else if (lanes > 1 || queries) types.push("rrf");
  if (config.mmr) types.push("mmr");
  types.push(config.rerank ? "rerank" : "topk");
  if (config.crag) types.push("crag");
  for (const t of CONTEXT_ORDER) if (t === "token_budget" ? Number(config.token_budget) : config[t]) types.push(t);
  if (config.generate !== false) types.push("generate");
  if (config.self_rag) types.push("self_rag");
  types.push("answer");

  const blocks = types.map((t) => makeNode(t, { x: 0, y: 0 }, defaults, config));
  const nodes = layout(blocks, canvas ? bestPerRow(blocks, canvas.width, canvas.height) : Infinity);
  const byCol = new Map<number, BlockNode[]>();
  for (const n of nodes) byCol.set(column(n.data.type), [...(byCol.get(column(n.data.type)) ?? []), n]);
  const cols = [...byCol.keys()].sort((a, b) => a - b);
  const edges: FlowEdge[] = [];
  for (let i = 0; i < cols.length - 1; i++)
    for (const a of byCol.get(cols[i])!) for (const b of byCol.get(cols[i + 1])!)
      edges.push(link(a.id, b.id));
  return { nodes, edges };
}

export const link = (source: string, target: string): FlowEdge =>
  ({ id: `e-${source}-${target}`, source, target, type: "flow", data: { state: "idle" } });

/** Filters run inside every retriever: add up what they removed. */
export function filterSummary(type: string, blocked: Record<string, number>) {
  const total = Object.values(blocked).reduce((a, b) => a + b, 0);
  const parts = Object.entries(blocked).map(([lane, n]) => `${lane} ${n}`).join(", ");
  const verb = type === "access_control" ? "blocked" : "dropped stale";
  return total ? `${verb} ${total} chunk${total === 1 ? "" : "s"} before ranking (${parts})` : `nothing ${type === "access_control" ? "blocked" : "stale"} (${Object.keys(blocked).join(", ")})`;
}

// ------------------------------------------------------------------ named pipelines: saving a board, comparing two configs
export type SavedBoard = { nodes: { id: string; type: string; position: { x: number; y: number }; params: Config }[]; edges: { source: string; target: string }[] };

export function toBoard(nodes: BlockNode[], edges: { source: string; target: string }[]): SavedBoard {
  return {
    nodes: nodes.map((n) => ({ id: n.id, type: n.data.type, position: n.position, params: n.data.params })),
    edges: edges.map((e) => ({ source: e.source, target: e.target })),
  };
}

/** The board a pipeline saved, or null when it holds nothing usable (blocks this version no longer has are dropped). */
export function fromBoard(board: Partial<SavedBoard> | null | undefined, defaults: Config) {
  if (!board?.nodes?.length) return null;
  const nodes = board.nodes.filter((n) => BLOCK[n.type]).map((n) => ({ ...makeNode(n.type, n.position, defaults, n.params), id: n.id }));
  const ids = new Set(nodes.map((n) => n.id));
  const edges = (board.edges ?? []).filter((e) => ids.has(e.source) && ids.has(e.target)).map((e) => link(e.source, e.target));
  return { nodes, edges };
}

/** One plain line per setting that differs between two compiled configs, e.g. "Cross-encoder rerank: on in A, off in B".
 *  A parameter is listed only when a block that uses it is on in one of the two. */
export function configDiff(a: Config, b: Config, [na, nb]: [string, string]): string[] {
  const owners = (key: string) => BLOCKS.filter((x) => x.params?.includes(key));
  const on = (c: Config, blk: BlockDef) => !blk.set || Object.entries(blk.set).every(([k, v]) => c[k] === v);
  const label = (key: string) => BLOCKS.find((x) => x.set && typeof x.set[key] === "boolean")?.label ?? key.replace(/_/g, " ");
  const show = (v: unknown) => (typeof v === "boolean" ? (v ? "on" : "off") : String(v));
  const out: string[] = [];
  for (const key of Object.keys({ ...a, ...b })) {
    if (JSON.stringify(a[key]) === JSON.stringify(b[key])) continue;
    const used = owners(key);
    if (used.length && !used.some((o) => on(a, o) || on(b, o))) continue;
    out.push(`${label(key)}: ${show(a[key])} in ${na}, ${show(b[key])} in ${nb}`);
  }
  return out;
}

export const sameConfig = (a: Config, b: Config) => configDiff(a, b, ["a", "b"]).length === 0;
