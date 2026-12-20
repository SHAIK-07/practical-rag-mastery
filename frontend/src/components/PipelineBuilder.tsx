import { Fragment, useState } from "react";
import type { Config, Param, Preset, Strategy } from "../types";
import { Select } from "./Select";
import { LlmBadge, Toggle, estimateCalls, experimentCalls, stageStyle, useApp } from "./ui";
import { Icon } from "./Icon";

const EXPERIMENT_STAGES = new Set(["Cache", "Query", "Retrieve", "Post-process"]);

// ------------------------------------------------------------------ flow diagram of what is switched on
function Box({ label, stage, loop, muted }: { label: string; stage: string; loop?: boolean; muted?: boolean }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-2xs font-medium ring-1 animate-pop ${muted ? "card text-stone-500 ring-stone-200" : stageStyle(stage).chip}`}>
      {label}{loop && <span title="can loop back" className="inline-block animate-spin [animation-duration:3s]">↺</span>}
    </span>
  );
}

export function PipelineFlow({ config, strategies }: { config: Config; strategies: Strategy[] }) {
  const on = (k: string) => config[k] === true;
  const label = (k: string) => strategies.find((s) => s.key === k)?.label ?? k;
  const rows: { stage: string; boxes: { label: string; loop?: boolean; muted?: boolean }[] }[] = [];
  const caches = [on("semantic_cache") && `Semantic ≥ ${config.semantic_threshold}`, on("llm_cache") && "LLM", on("embed_cache") && "Query vectors",
    on("retrieval_cache") && "Retrieval"].filter(Boolean) as string[];
  if (caches.length) rows.push({ stage: "Cache", boxes: [...caches.map((label) => ({ label })), ...(config.cache_scope === false ? [{ label: "⚠ no access scope in keys", muted: true }] : [])] });
  if (on("router")) rows.push({ stage: "Agentic", boxes: [{ label: "Router" }, { label: "calculator · clarify · refuse", muted: true }] });
  const q = ["rewrite_followup", "multi_query", "hyde", "step_back", "decompose", "self_query"].filter(on);
  if (q.length) rows.push({ stage: "Query", boxes: q.map((k) => ({ label: label(k) })) });
  const lanes = [on("sparse") && "BM25", on("dense") && "Dense", on("personal_lane") && "Personal"].filter(Boolean) as string[];
  const retrieve: { label: string; muted?: boolean }[] = lanes.map((l) => ({ label: l }));
  if (lanes.length > 1 || q.some((k) => ["multi_query", "hyde", "step_back", "decompose"].includes(k)))
    retrieve.push({ label: config.fusion === "weighted" ? `Weighted α=${config.alpha}` : "RRF" });
  if (on("access_control")) retrieve.push({ label: "RBAC filter", muted: true });
  if (on("fresh_filter")) retrieve.push({ label: "fresh only", muted: true });
  if (on("mmr")) retrieve.push({ label: "MMR" });
  rows.push({ stage: "Retrieve", boxes: retrieve.length ? retrieve : [{ label: "no retriever!", muted: true }] });
  rows.push({ stage: "Post-process", boxes: [{ label: on("rerank") ? `Rerank → top ${config.top_k}` : `top ${config.top_k}` }] });
  if (on("crag")) rows.push({ stage: "Corrective", boxes: [{ label: "CRAG grade", loop: true }] });
  const ctx = ["dedupe", "parent_expand", "graph_rag", "compress", "edge_order"].filter(on).map((k) => ({ label: label(k) }));
  if (Number(config.token_budget)) ctx.push({ label: `budget ${config.token_budget}` });
  if (ctx.length) rows.push({ stage: "Context", boxes: ctx });
  rows.push({ stage: "Generate", boxes: [{ label: "Gemini answer" }, ...(on("self_rag") ? [{ label: "Self-RAG", loop: true }] : [])] });

  return (
    <div className="rounded-lg bg-stone-50 p-3 ring-1 ring-stone-200">
      <div className="flex items-center gap-2 text-2xs font-medium text-stone-500"><span className="size-2.5 rounded-full bg-accent ring-4 ring-accent/15" />question</div>
      {rows.map((row) => (
        <Fragment key={row.stage}>
          <div className="flow-line ml-[4px] h-3 w-0.5 rounded-full" />
          <div className="flex items-start gap-2 animate-fade-up">
            <span className={`mt-1.5 size-2.5 shrink-0 rounded-full ring-4 ring-white ${stageStyle(row.stage).dot}`} title={row.stage} />
            <div className="flex flex-wrap gap-1">{row.boxes.map((b) => <Box key={b.label} stage={row.stage} {...b} />)}</div>
          </div>
        </Fragment>
      ))}
      <div className="flow-line ml-[4px] h-3 w-0.5 rounded-full" />
      <div className="flex items-center gap-2 text-2xs font-medium text-stone-500"><span className="size-2.5 rounded-full bg-emerald-500 ring-4 ring-emerald-500/15" />answer + citations</div>
    </div>
  );
}

// ------------------------------------------------------------------ controls
export function ParamControl({ param, value, onChange }: { param: Param; value: unknown; onChange: (v: number | boolean) => void }) {
  if (param.type === "bool")
    return (
      <label className="flex items-center gap-2 text-2xs text-stone-600">
        <Toggle on={Boolean(value)} onChange={onChange} /> {param.label}
      </label>
    );
  return (
    <label className="block text-2xs text-stone-600">
      <div className="flex justify-between"><span>{param.label}</span>
        <span key={String(value)} className="rounded-full bg-accent/10 px-1.5 font-mono text-2xs font-semibold text-accent animate-pop">{String(value)}</span></div>
      <input type="range" min={param.min} max={param.max} step={param.step} value={Number(value)}
        onChange={(e) => onChange(param.type === "int" ? parseInt(e.target.value) : parseFloat(e.target.value))}
        className="mt-1 h-1 w-full cursor-pointer accent-accent" />
    </label>
  );
}

function StrategyRow({ s, config, set, disabled }: { s: Strategy; config: Config; set: (k: string, v: unknown) => void; disabled: boolean }) {
  const { openGuide } = useApp();
  const [info, setInfo] = useState(false);
  const isFusion = s.key === "fusion";
  const isBudget = s.key === "token_budget";
  const on = isFusion || isBudget ? true : config[s.key] === true;
  const guide = s.doc.split("/").pop()!.replace(".md", "");
  return (
    <div className={`rounded-md px-2.5 py-1.5 transition-colors duration-150 ${on && !isFusion && !isBudget ? "bg-white/70 ring-1 ring-stone-900/[0.05]" : "hover:bg-white/50"} ${disabled ? "pointer-events-none opacity-40" : ""}`}>
      <div className="flex items-center gap-2">
        {isFusion || isBudget ? <span className="w-8" /> : <Toggle on={on} disabled={disabled} onChange={(v) => set(s.key, v)} />}
        <span className="text-xs font-medium text-stone-800">{s.label}</span>
        <LlmBadge calls={s.llm_calls} />
        <button type="button" onClick={() => setInfo(!info)} title={s.about}
          aria-label={`About ${s.label}`} className={`ml-auto flex size-5 items-center justify-center rounded-full text-2xs transition ${info ? "bg-accent/12 text-accent" : "text-stone-500 hover:bg-black/5 hover:text-stone-700"}`}>i</button>
      </div>
      {info && (
        <div className="mt-1 ml-10 text-2xs leading-snug text-stone-500 animate-fade-up">
          {s.about}{" "}
          <button type="button" className="inline-flex items-center gap-1 font-medium text-accent hover:underline" onClick={() => openGuide(guide)}><Icon name="book" className="size-3" />guide</button>
        </div>
      )}
      {isFusion && (
        <div className="relative mt-1.5 ml-10 inline-grid grid-cols-2 rounded-md bg-stone-100 p-0.5 text-2xs">
          <span className={`absolute inset-y-0.5 left-0.5 w-[calc(50%-2px)] rounded card shadow-sm ring-1 ring-stone-200 transition-transform duration-200 ${config.fusion === "weighted" ? "translate-x-full" : ""}`} />
          {(["rrf", "weighted"] as const).map((f) => (
            <button key={f} type="button" disabled={disabled} onClick={() => set("fusion", f)}
              className={`relative z-10 rounded px-3 py-0.5 transition-colors ${config.fusion === f ? "font-semibold text-stone-900" : "text-stone-500"}`}>
              {f === "rrf" ? "RRF" : "Weighted"}
            </button>
          ))}
        </div>
      )}
      {(on || isFusion) && s.params.length > 0 && (
        <div className="mt-1.5 ml-10 space-y-1.5 animate-fade-up">
          {s.params.filter((p) => !(isFusion && p.key === "alpha" && config.fusion !== "weighted")).map((p) => (
            <ParamControl key={p.key} param={p} value={config[p.key]} onChange={(v) => set(p.key, v)} />
          ))}
        </div>
      )}
      {isBudget && (
        <div className="mt-1 ml-10">
          <ParamControl param={{ key: "token_budget", label: "tokens (0 = no limit)", type: "int", min: 0, max: 8000, step: 500 }}
            value={config.token_budget} onChange={(v) => set("token_budget", v)} />
        </div>
      )}
    </div>
  );
}

export function PipelineBuilder({ config, preset, presets, onChange, mode = "chat", hasHistory = true, dailyLimit }: {
  dailyLimit?: number;
  config: Config;
  preset: string;
  presets: Preset[];
  onChange: (config: Config, preset: string) => void;
  mode?: "chat" | "experiment";
  hasHistory?: boolean;
}) {
  const { catalog } = useApp();
  if (!catalog) return null;
  const set = (key: string, value: unknown) => onChange({ ...config, [key]: value as boolean | number | string }, "custom");
  const topK = catalog.global_params[0];
  const current = presets.find((p) => p.id === preset);
  const calls = mode === "chat" ? estimateCalls(config, catalog.strategies, hasHistory) : experimentCalls(config, catalog.strategies);
  const noRetriever = !config.sparse && !config.dense && !config.personal_lane;

  return (
    <div className="space-y-3">
      <div>
        <label className="px-1 text-2xs font-semibold tracking-wide text-stone-500">Preset</label>
        <div className="mt-1">
          <Select value={current ? preset : "custom"} menuWidth={330}
            onChange={(id) => { const p = presets.find((x) => x.id === id); if (p) onChange({ ...p.config }, p.id); }}
            options={[...(current ? [] : [{ value: "custom", label: "Custom", description: "your own mix of strategies" }]),
              ...presets.map((p) => ({ value: p.id, label: p.label, description: p.about }))]} />
        </div>
        {current && <p key={current.id} className="mt-1.5 px-1 text-2xs text-stone-500 animate-fade-in">{current.about}</p>}
      </div>

      <div className={`flex items-center gap-2 rounded-lg px-3 py-2 text-xs ${calls > 4 ? "bg-amber-50 text-amber-900 ring-1 ring-amber-200" : "bg-stone-50 text-stone-700 ring-1 ring-stone-200"}`}>
        <span className="font-mono text-base font-semibold tabular-nums text-stone-900">{mode === "chat" ? calls : calls * 12}</span>
        <span>
        {mode === "chat"
          ? <>Gemini call{calls === 1 ? "" : "s"} per question{calls > 4 ? ` · the daily limit is ${dailyLimit ?? 500}` : ""}</>
          : <>Gemini calls for the 12 golden questions{calls ? "" : " · retrieval only, free"}</>}
        </span>
      </div>
      {noRetriever && <div className="rounded-lg bg-red-50 px-3.5 py-2 text-xs text-red-700 ring-1 ring-red-200 animate-pop">Turn on at least one retriever (BM25, dense or personal).</div>}

      <PipelineFlow config={config} strategies={catalog.strategies} />

      {catalog.stages.map((stage) => {
        const items = catalog.strategies.filter((s) => s.stage === stage);
        const disabled = mode === "experiment" && !EXPERIMENT_STAGES.has(stage);
        return (
          <div key={stage}>
            <div className="mb-1 flex items-center gap-2 px-1 pt-1">
              <span className={`size-2 rounded-full ${stageStyle(stage).dot}`} />
              <span className={`text-2xs font-semibold tracking-wide ${stageStyle(stage).text}`}>{stage}</span>
              {disabled && <span className="text-2xs text-stone-500">not used in retrieval experiments</span>}
            </div>
            {stage === "Post-process" && (
              <div className="px-2.5 py-1"><ParamControl param={topK} value={config.top_k} onChange={(v) => set("top_k", v)} /></div>
            )}
            {items.map((s) => <StrategyRow key={s.key} s={s} config={config} set={set} disabled={disabled} />)}
          </div>
        );
      })}
    </div>
  );
}
