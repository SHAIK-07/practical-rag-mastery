/** Shapes returned by /api/data/index/* and /api/data/cache/explain (backend/app/indexes.py, routers/data.py). */
export type IndexRow = {
  i: number; rank: number; score: number; x: number; y: number; visible: boolean;
  id: string; title: string; snippet: string; access?: string;
};

export type IndexInfo = {
  n: number; dims: number; model: string; example: { id: string; i: number; title: string };
  map: { x: number[]; y: number[]; cluster: number[]; level: number[]; note: string };
  timings: Record<string, number>;
  storage: Record<"flat" | "hnsw" | "ivf" | "pq" | "bm25" | "tfidf", { where: string; by: string; persisted: boolean; bytes?: number; loaded_from_disk?: boolean }>;
  flat: { shape: [number, number]; bytes: number; dtype: string; example_row: number[] };
  ivf: { clusters: number; sizes: number[]; centroids: [number, number][]; bytes: number;
    example: { cluster: number; size: number; members: string[]; centroid_head: number[] } };
  pq: { subvectors: number; codes: number; bytes_per_vector: number; float_bytes: number; bytes: number;
    example_codes: number[]; example_parts: number[][]; example_decoded: number[][] };
  hnsw: {
    mirror: { M: number; M0: number; ef_construction: number; layers: number[]; entry: number; build_seconds: number;
      upper: { layer: number; nodes: number[]; edges: [number, number][] }[];
      example_links: Record<string, number[]>; example_level: number };
    chroma: { config: Record<string, number | string>; folder: string; files: { name: string; bytes: number }[] };
  };
  tfidf: { vocabulary: number; nonzeros: number; bytes: number; example_terms: { term: string; weight: number; df: number }[] };
  bm25: { vocabulary: number; k1: number; b: number; avgdl: number; example_doc_len: number;
    example_term: { term: string; df: number; idf: number; postings: { i: number; id: string; title: string; tf: number; doc_len: number }[] } };
};

export type HnswLayerWalk = { layer: number; hops: number[]; edges: [number, number][]; best: number };

export type IndexSearch = {
  query: string; tokens: string[]; k: number; q_xy: [number, number];
  flat: { ms: number; compared: number; top: IndexRow[]; score_range: [number, number]; sims: number[] };
  ivf: { ms: number; nprobe: number; compared: number; candidates: number[]; centroid_sims: number[];
    probed: { cluster: number; sim: number; size: number }[]; top: IndexRow[]; recall: number };
  hnsw: { ms: number; ef: number; compared: number; walk: HnswLayerWalk[]; entry: number; top: IndexRow[]; recall: number;
    chroma: { ms: number; recall: number; same_as_mirror: boolean; top: IndexRow[] } };
  pq: { ms: number; compared: number; top: (IndexRow & { exact: number })[]; recall: number; top1_codes: number[]; top1_parts: number[] };
  tfidf: { ms: number; compared: number; terms: { term: string; df: number; idf: number; q_weight: number }[]; missing: string[];
    top: (IndexRow & { parts: Record<string, number> })[] };
  bm25: { ms: number; compared: number; k1: number; b: number; avgdl: number; terms: { term: string; df: number; idf: number }[];
    top: (IndexRow & { doc_len: number; parts: { term: string; tf: number; score: number }[] })[] };
};

export type TermPostings = {
  term: string; df: number; idf_tfidf?: number; idf_bm25?: number;
  postings: (IndexRow & { tf: number; doc_len: number; tfidf: number })[];
};

export type CacheLayer = {
  layer: "semantic" | "query_vectors" | "retrieval" | "llm"; title: string; when: string;
  parts: [string, unknown][]; key: string | null; present: boolean | null; hits?: number; created?: number | null;
  meta?: Record<string, unknown> | null; entries_in_scope?: number;
  nearest?: { question: string; cosine: number; guard_ok: boolean; mismatch: string[]; hit: boolean } | null;
  per_persona?: { persona: string; scope: Record<string, unknown>; key: string; present: boolean; hits: number }[];
};
export type CacheExplain = { question: string; persona: string; preset: string; index_version: string; layers: CacheLayer[] };
