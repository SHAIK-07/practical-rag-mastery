import type {
  CacheView, Catalog, Chunk, Config, DataChunk, DataChunkRow, DataOverview, EmbeddingView, ExperimentRun, FileDetail, FileRow, Golden,
  GoldenView, HashesView, Health, KeyTest, Persona, Pipeline, Preset, RunFull, RunLight, Session, SessionDetail, Setup, StreamEvent, Usage,
} from "./types";
import type { CacheExplain, IndexInfo, IndexSearch, TermPostings } from "./components/data/indexTypes";

async function json<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { headers: { "Content-Type": "application/json" }, ...init });
  if (!res.ok) {
    const body = await res.json().catch(() => ({ detail: res.statusText }));
    if (res.status === 404 && body.detail === "Not Found")
      throw new Error("The backend that is running has no " + url.split("?")[0] + " yet: it was started before this feature. Restart it (.\\scripts\\dev.ps1, or stop uvicorn and start it again), then reload this page.");
    throw new Error(body.detail ?? res.statusText);
  }
  return res.json();
}

/** POST that answers with Server-Sent Events: each `data: {...}` line is passed to onEvent as it arrives. */
export async function streamPost(url: string, body: unknown, onEvent: (e: StreamEvent) => void, signal?: AbortSignal) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok || !res.body) {
    const detail = await res.json().catch(() => ({ detail: res.statusText }));
    onEvent({ type: "error", message: detail.detail ?? `HTTP ${res.status}` });
    return;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let cut;
    while ((cut = buffer.indexOf("\n\n")) >= 0) {
      const block = buffer.slice(0, cut);
      buffer = buffer.slice(cut + 2);
      for (const line of block.split("\n")) {
        if (line.startsWith("data: ")) onEvent(JSON.parse(line.slice(6)));
      }
    }
  }
}

export const api = {
  health: () => json<Health>("/api/health"),
  setup: (retry = false) => json<Setup>(`/api/setup${retry ? "?retry=true" : ""}`),
  testKey: () => json<KeyTest>("/api/setup/test-key", { method: "POST" }),
  strategies: () => json<Catalog>("/api/strategies"),
  presets: () => json<Preset[]>("/api/presets"),
  personas: () => json<Persona[]>("/api/personas"),
  usage: () => json<Usage>("/api/usage"),
  golden: () => json<Golden[]>("/api/golden"),
  guide: (name: string) => json<{ name: string; markdown: string }>(`/api/guides/${name}`),
  chunk: (id: string, persona: string) =>
    json<Chunk>(`/api/chunks/${encodeURIComponent(id)}?persona=${encodeURIComponent(persona)}`),

  sessions: () => json<Session[]>("/api/sessions"),
  session: (id: string) => json<SessionDetail>(`/api/sessions/${id}`),
  createSession: (body: { title?: string; persona: string; preset: string; config?: Config }) =>
    json<Session>("/api/sessions", { method: "POST", body: JSON.stringify(body) }),
  updateSession: (id: string, body: Partial<Pick<Session, "title" | "persona" | "preset" | "config">>) =>
    json<Session>(`/api/sessions/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteSession: (id: string) => json(`/api/sessions/${id}`, { method: "DELETE" }),

  runs: () => json<ExperimentRun[]>("/api/experiments"),

  // Data tab (admin view of every store, notebook 10)
  data: {
    overview: () => json<DataOverview>("/api/data/overview"),
    files: (q = "", folder = "") => json<FileRow[]>(`/api/data/files?q=${encodeURIComponent(q)}&folder=${encodeURIComponent(folder)}`),
    file: (path: string) => json<FileDetail>(`/api/data/file?path=${encodeURIComponent(path)}`),
    rawUrl: (path: string) => `/api/data/raw/${path.split("/").map(encodeURIComponent).join("/")}`,
    chunks: (q = "", path = "", offset = 0, limit = 50) =>
      json<{ total: number; offset: number; rows: DataChunkRow[] }>(`/api/data/chunks?q=${encodeURIComponent(q)}&path=${encodeURIComponent(path)}&offset=${offset}&limit=${limit}`),
    chunk: (id: string) => json<DataChunk>(`/api/data/chunk/${encodeURIComponent(id)}`),
    embedding: (id: string, q = "") => json<EmbeddingView>(`/api/data/embedding/${encodeURIComponent(id)}?q=${encodeURIComponent(q)}`),
    hashes: () => json<HashesView>("/api/data/hashes"),
    cache: () => json<CacheView>("/api/data/cache"),
    index: {
      info: (persona = "root", example = "") => json<IndexInfo>(`/api/data/index/info?persona=${persona}&example=${encodeURIComponent(example)}`),
      search: (q: string, o: { k?: number; nprobe?: number; ef?: number; persona?: string } = {}) =>
        json<IndexSearch>(`/api/data/index/search?q=${encodeURIComponent(q)}&k=${o.k ?? 5}&nprobe=${o.nprobe ?? 4}&ef=${o.ef ?? 50}&persona=${o.persona ?? "root"}`),
      term: (t: string, persona = "root") => json<TermPostings>(`/api/data/index/term?t=${encodeURIComponent(t)}&persona=${persona}`),
    },
    cacheExplain: (q: string, persona: string) => json<CacheExplain>(`/api/data/cache/explain?q=${encodeURIComponent(q)}&persona=${persona}`),
    clearCache: (ns: string) => json<{ cleared: number }>(`/api/data/cache?ns=${encodeURIComponent(ns)}`, { method: "DELETE" }),
    golden: () => json<GoldenView>("/api/data/golden"),
  },
  deleteRun: (id: string) => json(`/api/experiments/${id}`, { method: "DELETE" }),

  // Experiment board: named pipelines and the run history
  pipelines: () => json<Pipeline[]>("/api/pipelines"),
  createPipeline: (body: Pick<Pipeline, "name" | "board" | "config">) =>
    json<Pipeline>("/api/pipelines", { method: "POST", body: JSON.stringify(body) }),
  updatePipeline: (id: string, body: Partial<Pick<Pipeline, "name" | "board" | "config">>) =>
    json<Pipeline>(`/api/pipelines/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deletePipeline: (id: string) => json(`/api/pipelines/${id}`, { method: "DELETE" }),
  boardRuns: () => json<RunLight[]>("/api/runs"),
  boardRun: (id: string) => json<RunFull>(`/api/runs/${id}`),
  deleteBoardRun: (id: string) => json(`/api/runs/${id}`, { method: "DELETE" }),
  clearRuns: () => json<{ deleted: number }>("/api/runs", { method: "DELETE" }),
  deleteRunGroup: (gid: string) => json<{ deleted: number }>(`/api/runs/group/${gid}`, { method: "DELETE" }),
};
