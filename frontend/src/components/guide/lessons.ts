/** Per-lesson look and the visual labs shown above each study guide. The guide text itself comes from docs/concepts. */
export type LabId =
  | "corpus" | "pipeline" | "chunking" | "space" | "sparse_dense" | "rrf" | "fanout" | "rerank" | "context"
  | "metrics" | "scorecard" | "agent" | "tax" | "langgraph" | "loops" | "refgraph" | "access"
  | "hash" | "sync" | "cachekey" | "semantic";

export type LessonMeta = { icon: string; line: string; concepts: string[]; labs: LabId[] };

export const LESSONS: Record<string, LessonMeta> = {
  "00_setup_and_data": {
    icon: "folder",
    line: "Scrape real, official tax pages and PDFs, tag every document, and build a golden set whose answers are proven by quotes.",
    concepts: ["Sitemaps", "HTML → Markdown", "Metadata", "Access levels", "Golden set"],
    labs: ["corpus"],
  },
  "01_naive_rag": {
    icon: "leaf",
    line: "The simplest RAG: cut text into chunks, embed them, find the closest ones, let the LLM answer from them.",
    concepts: ["Chunking", "Embeddings", "Vector store", "Top-k", "Grounded answer"],
    labs: ["pipeline"],
  },
  "02_document_parsing_and_chunking": {
    icon: "scissors",
    line: "Where you cut decides what the model can find. Cut by the document's own structure, and give every chunk its context.",
    concepts: ["PDF parsing", "Cleaning", "Structure-aware split", "Context header", "Parent–child"],
    labs: ["chunking"],
  },
  "03_embeddings_and_hybrid_search": {
    icon: "scatter",
    line: "Meaning search (dense) and word search (BM25) fail in different ways, so use both and fuse the rankings.",
    concepts: ["Vector space", "Cosine", "HNSW", "BM25", "RRF", "Filters", "MMR"],
    labs: ["space", "sparse_dense", "rrf"],
  },
  "04_query_transformations": {
    icon: "shuffle",
    line: "Users ask badly. Rewrite the question before searching: paraphrase it, answer it hypothetically, step back, or split it.",
    concepts: ["Conversational rewrite", "Multi-query", "HyDE", "Step-back", "Decomposition", "Self-query"],
    labs: ["fanout"],
  },
  "05_reranking_and_compression": {
    icon: "target",
    line: "A cross-encoder reads question and chunk together to re-order the shortlist, then the context is trimmed to what matters.",
    concepts: ["Cross-encoder", "Rerank", "Dedupe", "Parent expansion", "Compression", "Token budget", "Lost in the middle"],
    labs: ["rerank", "context"],
  },
  "06_rag_evaluation": {
    icon: "ruler",
    line: "If you can't measure it you can't improve it: score retrieval with ranking metrics and answers with judges and RAGAS.",
    concepts: ["Precision@k", "Recall@k", "MRR", "NDCG", "LLM judge", "RAGAS"],
    labs: ["metrics", "scorecard"],
  },
  "07_langgraph_agentic_rag": {
    icon: "agent",
    line: "Not every question needs retrieval: a router picks the knowledge base, a calculator tool, a clarifying question, or a polite no.",
    concepts: ["Router", "Tools", "State", "Nodes & edges", "Structured output"],
    labs: ["agent", "tax", "langgraph"],
  },
  "08_advanced_langgraph_patterns": {
    icon: "loop",
    line: "Graphs that check themselves: grade the retrieval (CRAG), grade the answer (Self-RAG), ask a human, follow cross-references.",
    concepts: ["CRAG", "Self-RAG", "Bounded loops", "interrupt()", "Send", "Graph RAG"],
    labs: ["loops", "refgraph"],
  },
  "09_production_pipeline_and_rbac": {
    icon: "shield",
    line: "Who may see what is enforced inside retrieval, before ranking, so a private return can never reach the prompt.",
    concepts: ["RBAC", "Filter before rank", "Personal lane", "Defence in depth", "Streaming"],
    labs: ["access"],
  },
  "10_caching_and_incremental_indexing": {
    icon: "bolt",
    line: "Hash everything so only what changed is redone, and cache work with keys that hold every input, including who is asking.",
    concepts: ["sha256 manifest", "Embedding cache", "Record manager", "Index version", "Retrieval cache", "Semantic cache", "Golden labels"],
    labs: ["hash", "sync", "cachekey", "semantic"],
  },
};

export const fallbackMeta: LessonMeta = { icon: "book", line: "", concepts: [], labs: [] };
