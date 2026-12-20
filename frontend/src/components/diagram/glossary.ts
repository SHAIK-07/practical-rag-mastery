/** Plain-words explanations for the steps that appear in the study-guide diagrams.
 *  First match wins, so specific patterns come before general ones. */
export type Term = { match: RegExp; title: string; text: string; lab?: string };

export const GLOSSARY: Term[] = [
  // ---- the app's LangGraph nodes (lesson 07 "real graph" lab)
  { match: /^_*start_*$/, title: "START", text: "Where every run of the graph begins. The state starts with the question." },
  { match: /^_*end_*$/, title: "END", text: "The run is over; the final state (answer, trace) is saved." },
  { match: /^start_turn$/, title: "start_turn", text: "Opens a new turn: numbers it, resets this turn's working fields, and records which strategies are on and the expected LLM calls." },
  { match: /^extract_tax$/, title: "extract_tax", text: "One LLM call with structured output pulls salary, other income, deductions and regime out of the question." },
  { match: /^transform$/, title: "transform", text: "Runs the query transformations switched on in the pipeline (rewrite, multi-query, HyDE…). With none on, the question passes through unchanged." },
  { match: /^postprocess$/, title: "postprocess", text: "Cross-encoder rerank of the fused candidates when rerank is on, otherwise simply the first k of the fused list." },
  { match: /^context$/, title: "context", text: "build_context: dedupe, parent expansion, compression, token budget and edge order, whichever are switched on.", lab: "context" },
  { match: /^finalize$/, title: "finalize", text: "Writes the finished turn (answer, citations, route, LLM calls, time) into the state, which the SQLite checkpointer saves, and sends the done event." },
  { match: /^cache_lookup$/, title: "cache_lookup", text: "Runs right after start_turn. With the semantic cache on, a stored answer to a near-identical question in the same access scope ends the turn here (straight to finalize) with 0 LLM calls.", lab: "semantic" },

  // ---- caching & incremental indexing (10)
  { match: /^source files/, title: "Source files", text: "Every file under data/raw: portal pages, ITD PDFs, the Act and the synthetic ITRs. 524 files, 114 MB.", lab: "hash" },
  { match: /sha256|manifest/, title: "sha256 manifest", text: "A fingerprint of every source file. Any change, even one space, gives a different hash; no change gives the same one. All 524 files hash in 0.7 s.", lab: "hash" },
  { match: /changed since/, title: "Compare with the last run", text: "The new manifest is compared with the saved one: each file is unchanged, changed, new or deleted.", lab: "hash" },
  { match: /nothing to redo/, title: "Skip", text: "Same hash as last time: no parsing, chunking or embedding for this file." },
  { match: /chunk again/, title: "Re-parse only what changed", text: "Only changed and new files go through parsing and chunking again; deleted files lose their chunks." },
  { match: /text hash in the|embedding cache/, title: "Embedding cache", text: "Vectors stored by (model, query or passage, sha256 of the text). A text seen before is never embedded again: after one edit, 4,901 hits and 1 miss.", lab: "sync" },
  { match: /reuse the stored vector/, title: "Reuse a vector", text: "A cache hit: the exact vector from last time, identical to what Chroma holds. No model call." },
  { match: /embed only/, title: "Embed a cache miss", text: "Only texts whose hash is new go to the embedding model; the vector is stored for next time." },
  { match: /record manager/, title: "Record manager sync", text: "A table of chunk id → text hash. New id: add. Same id, new hash: update. Missing id: delete. Everything else is left alone.", lab: "sync" },
  { match: /semantic cache/, title: "Semantic cache", text: "Reuse an answer when a new question's embedding is very close to a stored one (≥ 0.95) and the terms that change the answer (80C, 2026, old/new…) match.", lab: "semantic" },
  { match: /stored answer/, title: "Stored answer", text: "A cached answer is streamed back without calling the LLM. Its key holds the model, the index version and the access scope." },
  { match: /query vector cache/, title: "Query vector cache", text: "The question's embedding, cached by its text hash, so a repeated question skips the embedding model.", lab: "sync" },
  { match: /retrieval cache/, title: "Retrieval cache", text: "Search results cached by queries + retrieval settings + index version + access scope. Without the scope, one user gets another user's chunks.", lab: "cachekey" },
  { match: /cached candidates/, title: "Candidates", text: "The ranked chunk ids, from the cache or a fresh search; the rest of the pipeline treats them the same way." },
  { match: /exact llm cache/, title: "Exact LLM cache", text: "Same model + same prompt (question and context) → the stored reply. A re-indexed chunk changes the prompt, so the key changes too." },
  { match: /store for next time/, title: "Store for next time", text: "A fresh answer is saved under its exact and semantic keys; the Cache section of the Data tab lists every entry and its hits." },
  { match: /question \+ access scope/, title: "Key with the access scope", text: "The key also holds who is asking (role, plus the PAN for a taxpayer), so different users never share an entry they may not.", lab: "cachekey" },
  { match: /key = question only/, title: "Key without the user", text: "The question alone decides the key, so everyone asking the same words gets the same cached result.", lab: "cachekey" },
  { match: /^asha asks/, title: "The first asker", text: "Asha, a taxpayer, asks about her own return. Her search may include her private ITR chunks.", lab: "cachekey" },
  { match: /cache holds/, title: "The cached result", text: "Asha's results, private chunks included, are stored under the key." },
  { match: /^ravi asks/, title: "The second asker", text: "Ravi, another taxpayer, asks the same words. He may not see Asha's return." },
  { match: /receives asha/, title: "The leak", text: "A cache hit serves Asha's chunks to Ravi. The real test: 3 of her chunks to both Ravi and Meera with the question-only key; 0 with the scope.", lab: "cachekey" },
  { match: /his own search/, title: "No leak", text: "A different key means a miss, so Ravi's own search runs with his own access." },

  // ---- example content shown inside diagrams
  { match: /^\d[\d,]* (documents|pages)$/, title: "Input data", text: "Real downloaded documents: the official pages and PDFs collected in lesson 00." },
  { match: /^income-tax act/, title: "The Act itself", text: "The official Income-tax Act, 2025 as amended by Finance Act, 2026 (686 pages), downloaded from incometaxindia.gov.in." },
  { match: /^g\d\d\b/, title: "A golden question", text: "One of the 13 test questions whose correct answer is quoted from a downloaded document." },
  { match: /✅|❌|rs\. ?\d|tax rates|##/, title: "A real example", text: "Text or a result from our own run, shown inside the diagram so the idea has a concrete case." },

  { match: /^section \d+\b(?!.*whole text)/, title: "Act section", text: "A section of the Income-tax Act, 2025. Arrows are cross-references parsed from its text: Graph RAG follows them to pull in related sections.", lab: "refgraph" },

  // ---- lessons (README journey)
  { match: /^(0\d|10)\s/, title: "A lesson", text: "One notebook and its study guide. Open it to see its labs and the full explanation." },

  // ---- data collection (00)
  { match: /sitemap/, title: "Sitemap", text: "A website's own list of every page it has. Reading it means we fetch pages that really exist instead of guessing URLs." },
  { match: /polite_get|wait before/, title: "Polite scraping", text: "Wait between requests and retry gently, so a government website is never hammered by our downloader." },
  { match: /html\s*→\s*markdown|markdown headings/, title: "HTML → Markdown", text: "Web pages become Markdown with their headings and tables kept, so later steps can cut the text at real section boundaries." },
  { match: /pdf saved/, title: "Keep the original PDF", text: "PDFs are stored untouched; text extraction happens later, so it can be redone with a better parser without downloading again." },
  { match: /synthetic itr|private_itrs|owner_id/, title: "Private tier (synthetic ITRs)", text: "Real tax returns are personal data, so the private documents are synthetic returns. Each is owned by a PAN, and only its owner may retrieve it." },
  { match: /metadata per doc|metadata/, title: "Metadata", text: "Facts stored next to each document: source URL, date fetched, which Act, which assessment years, and who may see it. Search can filter on these." },
  { match: /corpus_index/, title: "corpus_index.json", text: "The one index of every public and CA document. Every later notebook loads documents through it." },
  { match: /verify_evidence/, title: "Evidence check", text: "Every golden answer quotes a sentence from a downloaded file; this check proves each quote really exists, so the test set can't drift from the data." },
  { match: /golden/, title: "Golden set", text: "13 questions with known, quoted answers. Running them through a pipeline is how every change is measured." },

  // ---- parsing & chunking (01, 02)
  { match: /load text|pypdf/, title: "Load text", text: "Turn PDFs and Markdown into plain text. Parser choice matters: a bad one merges columns or loses tables." },
  { match: /clean_text|soft hyphen/, title: "Cleaning", text: "Remove PDF artefacts such as soft hyphens and stray tabs, so words are whole again before splitting and searching." },
  { match: /split every|800 char/, title: "Naive split", text: "Cut every N characters regardless of meaning. Simple, but pieces often start mid-sentence and lose which section they came from." },
  { match: /markdownheadertextsplitter|cut at headings/, title: "Split at headings", text: "Cut web pages where their headings are, so each chunk is one complete topic and carries its heading." },
  { match: /section starts|margin heading/, title: "Find Act sections", text: "Each Act section starts with a margin heading and a line like “19.”; finding those gives one chunk family per section." },
  { match: /1,500-char|long section/, title: "Split long sections", text: "A very long section is cut into pieces of about 1,500 characters; all pieces keep the section header and a shared parent id." },
  { match: /child/, title: "Child chunk", text: "A small piece of a section, good for precise matching. Its parent (the whole section) can be fetched back when more context is needed." },
  { match: /whole text|^parent/, title: "Parent section", text: "Small-to-big: search with small chunks, then hand the LLM the whole section they belong to, if it fits." },
  { match: /chunks\.jsonl/, title: "chunks.jsonl", text: "The structured chunks from notebook 02, one JSON object per line with text and metadata. Everything later embeds these." },

  // ---- access control (09)
  { match: /permissionerror/, title: "PermissionError", text: "Raised when a chunk the user may not see reaches the prompt anyway: the last line of defence, which should never fire." },
  { match: /can_see|defence in depth/, title: "can_see", text: "The access rule in Python: public for everyone, CA notes for CA advisors, a private return only for its owner. Checked again before the prompt is built." },
  { match: /chroma_filter|filters before ranking|access_level|where = filter/, title: "Filter before ranking", text: "The same access rule as a database filter, applied inside BM25 and dense search before anything is ranked, so hidden chunks can't even compete.", lab: "access" },
  { match: /personal lane|own pan/, title: "Personal lane", text: "A taxpayer's own return is searched separately and added, so it isn't crowded out by thousands of public pages." },
  { match: /user from login|role \+ pan/, title: "The user", text: "Role and PAN come from login (personas in this app). Every search is run as that user." },

  // ---- embeddings & search (01, 03)
  { match: /bi-encoder/, title: "Bi-encoder", text: "Question and chunk are embedded separately, so chunk vectors can be computed once in advance. Fast, but it never reads them together." },
  { match: /^cross-encoder|read together|query \+ chunk/, title: "Cross-encoder", text: "Reads the question and one chunk together and scores how well they match. Far more accurate than comparing vectors, but too slow for the whole corpus, so it only reorders a shortlist.", lab: "rerank" },
  { match: /transformer/, title: "Transformer", text: "The neural network inside the embedding model and the reranker. It reads text and outputs numbers." },
  { match: /embed|bge-small/, title: "Embedding", text: "A model (bge-small, run locally) turns text into 384 numbers. Texts with similar meaning get similar numbers, so meaning becomes distance.", lab: "space" },
  { match: /hnsw/, title: "HNSW index", text: "A layered graph of neighbours. Search hops greedily towards the query instead of comparing with every vector: approximate, but very fast." },
  { match: /^flat|flat:/, title: "Flat index", text: "Compare the query with every vector. Exact and, at 4,912 chunks, already fast; approximate indexes matter at millions." },
  { match: /ivf/, title: "IVF index", text: "Group vectors into clusters first and search only the clusters nearest to the query." },
  { match: /^pq|pq:/, title: "Product quantisation", text: "Compress each vector into a few bytes, trading some accuracy for a lot of memory." },
  { match: /^cosine/, title: "Cosine similarity", text: "How closely two vectors point the same way: 1 = same meaning, 0 = unrelated. The score dense search ranks by." },
  { match: /chroma(?!_filter)|vector search|vector store/, title: "Vector store (Chroma)", text: "Stores every chunk's vector and metadata, and returns the nearest vectors to a query, optionally filtered by metadata first." },
  { match: /tokeni[sz]e/, title: "Tokenize", text: "Split text into words for BM25. Ours keeps legal codes like 80CCD(1B) whole, so they match exactly." },
  { match: /bm25|exact words/, title: "BM25 (sparse search)", text: "Scores chunks by shared words, with rare words counting more. Great for codes and names that embeddings blur.", lab: "sparse_dense" },
  { match: /rrf|fusion|\bfuse/, title: "Reciprocal Rank Fusion", text: "Merge several rankings using only positions: each list gives 1/(60 + rank). Chunks ranked well by several lists rise to the top.", lab: "rrf" },
  { match: /mmr|near-cop/, title: "MMR", text: "Maximal Marginal Relevance: pick chunks that are relevant but not near-copies of chunks already picked." },
  { match: /^dense/, title: "Dense search", text: "Nearest vectors to the question's embedding: finds the same meaning in different words.", lab: "sparse_dense" },
  { match: /filtered search/, title: "Filtered search", text: "Search only among chunks whose metadata passes the filter. The filter runs first, so anything it removes can never be ranked." },
  { match: /^chunk$/, title: "Chunk", text: "One retrieved piece of text with its metadata; the unit everything in RAG is searched, scored and cited by." },
  { match: /hybrid/, title: "Hybrid search", text: "Run BM25 and dense search and fuse them, so a chunk found by either can make the shortlist." },
  { match: /top-k|nearest chunks/, title: "Top-k", text: "Keep only the k best chunks. Whatever is not in the top k is never seen by the LLM." },

  // ---- query transformations (04)
  { match: /which transformation/, title: "Pick a transformation", text: "Each technique fixes a different problem with the question; each costs one LLM call before retrieval.", lab: "fanout" },
  { match: /conversational|standalone/, title: "Conversational rewrite", text: "Turn a follow-up like “and if I also…” into a full question using the chat history." },
  { match: /multi-query|rephras/, title: "Multi-query", text: "Ask the LLM for several rephrasings, search each, fuse the results." },
  { match: /hyde|fake answer/, title: "HyDE", text: "Let the LLM write a hypothetical answer and search with that: answers look more like the documents than questions do." },
  { match: /step-back|broader/, title: "Step-back", text: "Also search a broader version of the question, to find the general rule behind a specific case." },
  { match: /decompos|sub-question|plan split/, title: "Decomposition", text: "Split a multi-part question into sub-questions, retrieve for each, then combine." },
  { match: /self-query|query \+ filter/, title: "Self-query", text: "Let the LLM turn words like “the 2025 Act” into a metadata filter. Risky: invented filters remove the right page before ranking." },

  // ---- rerank & context (05)
  { match: /rerank_fresh|stale/, title: "Freshness", text: "Relevant is not the same as current. Pages whose newest year is old are demoted, not deleted, so valid older evidence survives." },
  { match: /rerank/, title: "Rerank", text: "A cross-encoder re-scores the shortlist and reorders it; only the new top k go to the LLM.", lab: "rerank" },
  { match: /relevance 0/, title: "Relevance score", text: "The cross-encoder's verdict: how well this chunk answers this question." },
  { match: /dedupe/, title: "Deduplicate", text: "Drop chunks whose vectors are almost identical: the portal repeats FAQs on several pages.", lab: "context" },
  { match: /expand/, title: "Expand to parent", text: "Swap a matching slice for its whole section, but only if it fits the cap, or one section eats the budget.", lab: "context" },
  { match: /compress/, title: "Compress", text: "Keep only the sentences closest to the question. Embedding-based, so it costs no LLM call.", lab: "context" },
  { match: /token budget/, title: "Token budget", text: "Add chunks best-first until the budget is full; one that doesn't fit is skipped and the next tried.", lab: "context" },
  { match: /edge order/, title: "Edge order", text: "LLMs attend most to the start and end of a long prompt, so the best chunk goes first and the second-best last.", lab: "context" },

  // ---- generation & evaluation (01, 06, 09)
  { match: /stream/, title: "Streaming", text: "Send citations first, then the answer token by token, so the user sees progress immediately." },
  { match: /prompt/, title: "Grounded prompt", text: "Numbered chunks plus the question, with the rule “answer only from the context, cite [n], say so if it's not there”." },
  { match: /citation/, title: "Citations", text: "[n] markers that point to the chunks the answer used, so every claim can be checked." },

  // ---- agents & graphs (07, 08)
      { match: /stategraph/, title: "StateGraph", text: "LangGraph's fixed, inspectable flow: nodes are functions that update a shared state, edges decide what runs next." },
  { match: /router/, title: "Router", text: "One LLM call with structured output decides the kind of work: knowledge base, calculator, clarify, or out of scope.", lab: "agent" },
  { match: /calculator|compute_tax/, title: "Calculator tool", text: "Exact Python arithmetic with constants taken from the official slab page. No retrieval and no LLM maths.", lab: "tax" },
  { match: /ask for|salary/, title: "Ask the user", text: "interrupt() pauses the graph and saves its state; the user's reply resumes it exactly where it stopped." },
  { match: /refusal|out_of_scope/, title: "Polite refusal", text: "Not an Indian income-tax question: answer politely without searching anything." },
  { match: /grade/, title: "Grade (CRAG)", text: "An LLM checks each retrieved chunk: is it relevant? If none is, don't answer yet.", lab: "loops" },
  { match: /rewrite query|crag_rewrite/, title: "Rewrite and retry", text: "CRAG rewrites the search query and retrieves again, at most twice." },
  { match: /give[ _]up|not enough information/, title: "Give up", text: "Out of attempts: answer “not enough information” instead of guessing. A bounded loop always ends." },
  { match: /self-rag|self_check/, title: "Self-RAG checks", text: "Check the answer: is every claim grounded in the chunks, and does it answer the question? Retry if not, with a limit.", lab: "loops" },
  { match: /reducer|operator\.add/, title: "Reducer", text: "How parallel branches' results are merged into the state; operator.add appends them to one list." },
  { match: /answer_part/, title: "Parallel branch (Send)", text: "Send runs one branch per sub-question at the same time; each writes a partial answer." },
  { match: /gemini|llm/, title: "LLM (Gemini)", text: "gemini-3.5-flash-lite writes the answer from the prompt. It's the only step that calls the API, and the free tier allows 500 calls a day." },
  { match: /generate/, title: "Generate", text: "Build the grounded prompt and let Gemini write the answer with [n] citations." },
  { match: /retriev/, title: "Retrieve", text: "Find candidate chunks for the question (here: hybrid search), respecting the user's access." },
  { match: /answer/, title: "Answer", text: "What the user sees: text with citation chips that open the source chunk." },
  { match: /question|query|\?$/, title: "The question", text: "What the user asked. Everything downstream depends on how well it is understood." },
];

export function explain(label: string): Term | undefined {
  const l = label.toLowerCase().replace(/\s+/g, " ").trim();
  return GLOSSARY.find((t) => t.match.test(l));
}

const STOP = new Set("the and for with from into then each every only what when which your have will are its per not all one this that step steps".split(" "));

const tokens = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3 && !STOP.has(w));
const tidy = (s: string) => s.replace(/\*\*|`|(?<!\w)[*_]|[*_](?!\w)/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/^[-*>\d.\s]+/, "").trim();
const sentencesOf = (t: string) => t.replace(/^\|.*$/gm, " ").split(/(?<=[.!?])\s+|\n+/).map(tidy).filter((x) => x.length > 30 && x.length < 320);

/** What this guide itself says about a step: the opening of the section whose heading names it,
 *  otherwise the sentences that mention most of the step's words. */
export function fromGuide(label: string, guide: string, term?: Term): string[] {
  if (!guide) return [];
  const keys = [...new Set([...tokens(label), ...(term ? tokens(term.title) : [])])];
  if (!keys.length) return [];
  const score = (text: string) => {
    const words = tokens(text);
    return keys.filter((k) => words.some((w) => w === k || (k.length >= 4 && w.length >= 4 && (w.startsWith(k.slice(0, 5)) || k.startsWith(w.slice(0, 5)))))).length;
  };
  const need = Math.min(2, keys.length);
  const prose = guide.replace(/```[\s\S]*?```/g, " ");
  const sections = prose.split(/^#{2,4} /m).slice(1).map((sec) => {
    const nl = sec.indexOf("\n");
    return { head: sec.slice(0, nl), body: sec.slice(nl + 1) };
  });
  const best = sections.map((x) => ({ ...x, s: score(x.head) })).sort((a, b) => b.s - a.s)[0];
  if (best && best.s >= need && !/where in the notebook|if this needs|if a metric/i.test(best.head)) {
    const lines = sentencesOf(best.body).slice(0, 2);
    if (lines.length) return lines;
  }
  const scored = sentencesOf(prose.replace(/^#+ .*$/gm, " ")).map((x) => ({ x, s: score(x) })).filter((y) => y.s >= need);
  scored.sort((a, b) => b.s - a.s || a.x.length - b.x.length);
  return [...new Set(scored.slice(0, 2).map((y) => y.x))];
}
