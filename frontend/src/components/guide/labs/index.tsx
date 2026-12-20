import type { ComponentType } from "react";
import type { LabId } from "../lessons";
import { CacheKeyLab, HashLab, SemanticLab, SyncLab } from "./CacheLabs";
import { ChunkingLab } from "./ChunkingLab";
import { AccessLab, CorpusLab, LangGraphLab, RefGraphLab, ScorecardLab, TaxLab } from "./DataLabs";
import { PipelineLab, RerankLab, RrfLab, SpaceLab, SparseDenseLab } from "./SearchLabs";
import { AgentLab, ContextLab, FanoutLab, LoopsLab, MetricsLab } from "./StoryLabs";

export const LABS: Record<LabId, { title: string; Component: ComponentType }> = {
  corpus: { title: "What the assistant knows", Component: CorpusLab },
  pipeline: { title: "A question's journey", Component: PipelineLab },
  chunking: { title: "Naive vs structured chunks", Component: ChunkingLab },
  space: { title: "Meaning becomes distance", Component: SpaceLab },
  sparse_dense: { title: "Word vs meaning search", Component: SparseDenseLab },
  rrf: { title: "Reciprocal Rank Fusion", Component: RrfLab },
  fanout: { title: "Query transformations", Component: FanoutLab },
  rerank: { title: "Cross-encoder rerank", Component: RerankLab },
  context: { title: "Building the context", Component: ContextLab },
  metrics: { title: "Score a ranking", Component: MetricsLab },
  scorecard: { title: "Our real scorecard", Component: ScorecardLab },
  agent: { title: "The router", Component: AgentLab },
  tax: { title: "The calculator tool", Component: TaxLab },
  langgraph: { title: "The real graph", Component: LangGraphLab },
  loops: { title: "CRAG + Self-RAG", Component: LoopsLab },
  refgraph: { title: "Graph RAG", Component: RefGraphLab },
  access: { title: "Who can see what", Component: AccessLab },
  hash: { title: "Hash the inputs", Component: HashLab },
  sync: { title: "Incremental sync", Component: SyncLab },
  cachekey: { title: "The cache key", Component: CacheKeyLab },
  semantic: { title: "Semantic cache", Component: SemanticLab },
};
