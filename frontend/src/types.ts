// Shapes returned by the FastAPI backend (backend/app).

export type Config = Record<string, boolean | number | string>;

export type Step = {
  turn: number;
  node: string;
  kind: string;
  name: string;
  stage: string;
  status: "done" | "skipped" | "error";
  summary: string;
  ms: number;
  llm_calls: number;
  data: Record<string, unknown>;
};

export type Citation = {
  n: number;
  id: string;
  title: string;
  path: string;
  url: string;
  page: string | number;
  access: string;
  year: string;
  note: string;
};

export type Turn = {
  turn: number;
  question: string;
  answer: string;
  citations: Citation[];
  route: string | null;
  llm_calls: number;
  ms: number;
  persona: string;
  config: Config;
  steps: Step[];
};

export type Session = {
  id: string;
  title: string;
  persona: string;
  preset: string;
  config: Config;
  created_at: string;
  updated_at: string;
};

export type Pending = { turn: number; question: string; ask: string; steps: Step[] };
export type SessionDetail = Session & { turns: Turn[]; pending: Pending | null };

export type Param = { key: string; label: string; type: "int" | "float" | "bool"; min?: number; max?: number; step?: number };
export type Strategy = {
  key: string;
  stage: string;
  label: string;
  llm_calls: number;
  doc: string;
  about: string;
  params: Param[];
};
export type Catalog = { stages: string[]; strategies: Strategy[]; global_params: Param[]; defaults: Config };
export type Preset = { id: string; label: string; about: string; config: Config };
export type Persona = { id: string; label: string; about: string; role: string; pan: string | null };
export type Usage = { calls_today: number; limit: number; quota_day: string; note: string };
/** Sent while the knowledge base is not built yet (first run): which notebooks to run, in order. */
export type NotReadyInfo = { code: "not_ready"; detail: string; missing: string[]; steps: { id: string; notebook: string; title: string; builds: string; command: string }[] };
export type Health = { chunks: number; embed_model: string; rerank_model: string; llm_model: string; llm_rpm?: number; load_seconds: number; llm_ready?: boolean; ready?: boolean; not_ready?: NotReadyInfo | null };

/** GET /api/setup (backend/app/routers/setup.py): live checks for the Home tab. Never contains a key. */
export type SetupCheck = { id: string; label: string; status: "ok" | "warn" | "missing" | "optional"; detail: string; fix: string | null; required: boolean; link: string | null };
export type Setup = { ready: boolean; llm_ready: boolean; kb_ready: boolean; not_ready: NotReadyInfo | null; checks: SetupCheck[];
  counts: { documents: number; chunks: number; notebooks: number; golden: number; act_sections: number };
  models: { llm: string; embed: string; rerank: string; llm_rpm?: number; daily_limit?: number } };
export type KeyTest = { ok: boolean; model?: string; display_name?: string; input_token_limit?: number; note?: string; message?: string };
export type Golden = { id: string; question: string; eval_type: string; required_access: string; owner_id: string };

export type ChunkRow = {
  id: string;
  file: string;
  title: string;
  access: string;
  year: string;
  section: string | number | null;
  snippet: string;
};

export type Chunk = {
  id: string;
  text: string;
  tokens: number;
  metadata: Record<string, unknown>;
  cites_sections: string[];
  siblings: number;
};

// One question + answer in the chat, live or loaded from the checkpoint.
export type ChatTurn = {
  key: string;
  question: string;
  answer: string;
  citations: Citation[];
  steps: Step[];
  status: "streaming" | "done" | "interrupted" | "error";
  ask?: string;
  error?: string;
  llm_calls?: number;
  ms?: number;
  persona?: string;
  config?: Config;
  route?: string | null;
};

export type ExperimentRow = {
  id: string;
  question: string;
  eval_type: string;
  source: boolean;
  evidence: boolean;
  hit: boolean;
  precision: number;
  recall: number;
  mrr: number;
  ndcg: number;
  first_relevant_rank: number | null;
  relevant_in_corpus: number;
  llm_calls: number;
  ms: number;
  top: ChunkRow[];
  error: string | null;
  map?: GoldenMetrics;
};

// ------------------------------------------------------------------ golden metrics (notebook 10 labels)
export type RankedChunk = ChunkRow & { rank: number; relevant: boolean; gain: number; from_evidence_file: boolean };
export type RelevantChunk = ChunkRow & { found_at: number | null };
export type LabelsStatus = {
  file: string; exists: boolean; fresh: boolean; labels_version: string | null; index_version: string; rule: string | null; source: string;
};
export type GoldenMetrics = {
  id: string;
  question: string;
  k: number;
  unanswerable?: boolean;
  refused?: boolean;
  eval_type?: string;
  depth?: number;
  ranked?: RankedChunk[];
  relevant?: RelevantChunk[];
  ideal_gains?: number[];
  evidence?: string;
  evidence_path?: string;
  reference_answer: string;
  answer?: string | null;
  citation_check?: { used: number[]; invalid: number[]; sent: number } | null;
  metrics?: { hit: boolean; precision: number; recall: number; mrr: number; ndcg: number; evidence: boolean; source: boolean;
    first_relevant_rank: number | null; relevant_in_corpus: number };
  labels?: LabelsStatus;
  from_cache?: boolean;
  route?: string | null;
};

export type ExperimentSummary = {
  questions: number;
  k: number;
  "source@k": number;
  "evidence@k": number;
  "hit@k": number;
  "precision@k": number;
  "recall@k": number;
  MRR: number;
  "NDCG@k": number;
  llm_calls: number;
  seconds: number;
};

export type ExperimentRun = {
  id: string;
  name: string;
  persona: string;
  config: Config;
  summary: ExperimentSummary;
  rows: ExperimentRow[];
  created_at?: string;
};

// ------------------------------------------------------------------ experiment board: named pipelines and the run history
export type SavedNode = { id: string; type: string; position: { x: number; y: number }; params: Config };
export type BoardLayout = { nodes: SavedNode[]; edges: { source: string; target: string }[] };
export type Pipeline = { id: string; name: string; board: BoardLayout; config: Config; created_at: string; updated_at: string };
export type RunKind = "question" | "golden";
export type QuestionSummary = {
  answer_preview: string; llm_calls: number; ms: number; error: string | null; top_ids: string[];
  metrics: GoldenMetrics["metrics"] | null;
};
export type QuestionResult = {
  answer: string; citations: Citation[]; steps: Step[]; top: ChunkRow[]; metrics: GoldenMetrics | null;
  llm_calls: number; ms: number; route: string | null; error: string | null;
};
export type GoldenResult = { summary: ExperimentSummary; rows: ExperimentRow[] };
type RunBase = {
  id: string; group_id: string; pipeline_id: string | null; pipeline_name: string; persona: string;
  config: Config; created_at: string;
};
export type RunLight =
  | (RunBase & { kind: "question"; question: string; summary: QuestionSummary })
  | (RunBase & { kind: "golden"; question: null; summary: ExperimentSummary });
export type RunFull =
  | (Extract<RunLight, { kind: "question" }> & { result: QuestionResult })
  | (Extract<RunLight, { kind: "golden" }> & { result: GoldenResult });

export type StreamEvent =
  | { type: "step"; step: Step }
  | { type: "citations"; citations: Citation[] }
  | { type: "answer_reset" }
  | { type: "token"; text: string }
  | { type: "interrupt"; question: string; llm_calls_today: number }
  | { type: "done"; turn: Omit<Turn, "steps">; llm_calls_today: number }
  | { type: "error"; message: string }
  | { type: "thread"; thread_id: string }
  | { type: "start"; questions: number; k: number }
  | { type: "row"; row: ExperimentRow }
  | { type: "done"; run: ExperimentRun; saved?: RunLight }
  | { type: "saved"; run: RunLight }
  | { type: "saved_error"; message: string }
  | { type: "metrics"; metrics: GoldenMetrics }
  | { type: "metrics_error"; message: string };

// ------------------------------------------------------------------ Data tab (/api/data)
export type CacheStats = { entries: number; hits: number; bytes: number };
export type DataOverview = {
  raw: { files: number; bytes: number; documents: number; official?: number; synthetic?: number; folders: { folder: string; files: number; bytes: number }[] };
  chunks: { count: number; bytes: number; file: string; index_version: string };
  vectors: { count: number; dims: number; model: string; store: string; bytes: number };
  manifest: { exists: boolean; files: number; saved: string | null };
  embedding_cache: { exists: boolean; vectors: number; file: string; bytes: number };
  records: { exists: boolean; count: number; file: string };
  app_cache: { file: string; query_vectors: number; namespaces: Record<string, CacheStats> };
  golden: { questions: number; labels: LabelsStatus };
};
export type FileRow = {
  path: string; folder: string; title: string; source_type: string; access: string; act: string; year: string;
  bytes: number; sha256: string; chunks: number;
};
export type FileDetail = {
  path: string; meta: Record<string, unknown>; bytes: number; suffix: string; sha256: string; manifest_sha256: string | null;
  status: string; text: string | null; chunks: (ChunkRow & { tokens: number })[];
};
export type DataChunkRow = ChunkRow & { tokens: number; text_sha256: string };
export type DataChunk = {
  id: string; text: string; metadata: Record<string, unknown>; tokens: number; chars: number; text_sha256: string;
  position: number; of: number; prev: string | null; next: string | null;
};
export type EmbeddingView = {
  id: string; model: string; dims: number; vector: number[]; stats: { norm: number; min: number; max: number; mean: number };
  storage: { where: string; key: string; format: string }[]; text_sha256: string; in_cache: boolean;
  neighbours: (ChunkRow & { cosine: number })[];
  query?: { text: string; vector: number[]; cosine: number; rank: number };
};
export type HashesView = {
  hash_ms: number; manifest_saved: string | null; diff: Record<string, number>; changes: Record<string, string[]>;
  files: { path: string; sha256: string; bytes: number; status: string }[];
  file_duplicates: string[][]; chunk_duplicates: string[][];
  records: { exists: boolean; count: number; plan: Record<string, number> | null; sample: { id: string; text_sha256: string }[] };
  index_version: string; labels: LabelsStatus;
};
export type CacheEntry = { key: string; full_key: string; label: string; hits: number; bytes: number; created: number; last_hit: number | null; detail: Record<string, unknown> };
export type CacheView = {
  file: string; index_version: string;
  query_vectors: { entries: number; key: string }; corpus_vectors: { entries: number; file: string; key: string };
  namespaces: (CacheStats & { ns: string; label: string; entries_list: CacheEntry[] })[];
};
export type GoldenRow = Golden & {
  answer: string; evidence: string; evidence_path: string; relevant: ChunkRow[]; label_note: string;
  label_entry?: { relevant_chunk_ids: string[]; evidence_path: string; note: string } | null;
};
export type GoldenView = { status: LabelsStatus; questions: GoldenRow[]; labels_file?: Record<string, unknown> };
