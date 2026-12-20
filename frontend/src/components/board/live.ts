import type { Citation, Config, GoldenMetrics, RunLight, Step, StreamEvent } from "../../types";

/** A question run while it streams (and after, until the history list has its saved copy). */
export type LiveRun = {
  key: string;
  groupId: string;
  pipelineId: string | null;
  name: string;
  question: string;
  persona: string;
  config: Config;
  running: boolean;
  answer: string;
  citations: Citation[];
  steps: Step[];
  metrics: GoldenMetrics | null;
  error: string | null;
  ask?: string;
  threadId?: string;
  llm?: number;
  ms?: number;
  saved?: RunLight;
  startedAt: string;
};

export const newGroupId = () => Math.random().toString(16).slice(2, 14);

export function startLive(groupId: string, p: { id: string | null; name: string }, question: string, persona: string, config: Config): LiveRun {
  return {
    key: `${groupId}:${p.id ?? p.name}`, groupId, pipelineId: p.id, name: p.name, question, persona, config,
    running: true, answer: "", citations: [], steps: [], metrics: null, error: null, startedAt: new Date().toISOString(),
  };
}

/** Folds one streamed event into the run (pure, so it can be used inside a state setter). */
export function applyLive(r: LiveRun, e: StreamEvent): LiveRun {
  switch (e.type) {
    case "thread": return { ...r, threadId: e.thread_id };
    case "step": return { ...r, steps: [...r.steps, e.step] };
    case "answer_reset": return { ...r, answer: "" };
    case "token": return { ...r, answer: r.answer + e.text };
    case "citations": return { ...r, citations: e.citations };
    case "interrupt": return { ...r, ask: e.question };
    case "error": return { ...r, error: e.message };
    case "metrics": return { ...r, metrics: e.metrics };
    case "saved": return { ...r, saved: e.run };
    case "done": return "turn" in e ? { ...r, answer: e.turn.answer, citations: e.turn.citations ?? r.citations, llm: e.turn.llm_calls, ms: e.turn.ms } : r;
    default: return r;
  }
}

/** A pipeline to score on golden questions: a saved pipeline, or the config a past run used. */
export type EvalTarget = { pipeline_id: string | null; name: string; config: Config };
