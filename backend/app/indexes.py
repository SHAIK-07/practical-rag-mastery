"""Index lab (Data tab "Indexes" step and the trace's "how the index searched" view).

The same 4,912 chunk vectors and BM25 tokens behind six index structures, built on first use and explained step by
step. Nothing here calls an LLM.

- Flat (exact kNN): compare the query with every vector. The ground truth the approximate indexes are measured against.
- IVF: k-means clusters (notebook 03's code); search only the `nprobe` clusters whose centroid is closest.
- HNSW: Chroma's index is HNSW, but Chroma does not expose its graph. `MiniHNSW` builds the same algorithm over the
  same vectors (a "mirror"), so its layers and the search path can be drawn. Results are compared with Chroma's.
- PQ: each vector compressed to 8 one-byte codes (notebook 03's code); search compares codes, not floats.
- TF-IDF and BM25: inverted indexes (term -> postings) over the same tokens the app's BM25 uses.

A 2-D map (PCA of the vectors) gives every chunk a position for drawing. Distances on it are only approximate.
"""
import heapq
import math
import pickle
import sqlite3
import threading
import time

import numpy as np
from scipy import sparse
from tax_rag import config as rag_config
from tax_rag.knowledge_base import tokenize
from tax_rag.rbac import can_see

from .settings import APP_DATA

IVF_CLUSTERS = 64
PQ_SUB, PQ_CODES = 8, 256
HNSW_M, HNSW_EF_CONSTRUCTION = 16, 100                  # Chroma's defaults (max_neighbors, ef_construction)


# ------------------------------------------------------------------ helpers (notebook 03)
def kmeans(matrix, n_clusters, iterations=15, seed=0):
    """Spherical k-means: cosine assignment, normalised mean centroids (notebook 03)."""
    rng = np.random.default_rng(seed)
    centroids = matrix[rng.choice(len(matrix), n_clusters, replace=False)].copy()
    assign = np.zeros(len(matrix), dtype=int)
    for _ in range(iterations):
        assign = np.argmax(matrix @ centroids.T, axis=1)
        for c in range(n_clusters):
            members = matrix[assign == c]
            if len(members):
                mean = members.mean(axis=0)
                centroids[c] = mean / (np.linalg.norm(mean) or 1)
    return centroids, assign


def train_pq(matrix, n_subvectors=PQ_SUB, n_codes=PQ_CODES, iterations=8):
    """Split each vector into sub-vectors and replace each by the id of its nearest codebook entry."""
    size = matrix.shape[1] // n_subvectors
    books, codes = [], []
    for s in range(n_subvectors):
        part = matrix[:, s * size:(s + 1) * size]
        unit = part / (np.linalg.norm(part, axis=1, keepdims=True) + 1e-9)
        centroids, _ = kmeans(unit, n_codes, iterations=iterations, seed=s)
        centroids = centroids * np.linalg.norm(part, axis=1).mean()          # back to a typical length
        dist = (part ** 2).sum(1)[:, None] - 2 * part @ centroids.T + (centroids ** 2).sum(1)[None]
        books.append(centroids.astype(np.float32))
        codes.append(np.argmin(dist, axis=1).astype(np.uint8))
    return books, np.stack(codes, axis=1)


# ------------------------------------------------------------------ HNSW mirror
class MiniHNSW:
    """Hierarchical Navigable Small World graph (Malkov & Yashunin), small and readable.

    Every node gets a random top layer (most only layer 0, few reach the top). Search starts at the single entry
    point on the top layer, walks greedily towards the query on each layer, drops a layer, and finishes with a
    wider (ef) search on layer 0."""

    def __init__(self, vectors, M=HNSW_M, ef_construction=HNSW_EF_CONSTRUCTION, seed=0):
        self.V = vectors
        self.M, self.M0, self.efc = M, 2 * M, ef_construction
        self.mL = 1 / math.log(M)
        rng = np.random.default_rng(seed)
        self.level = np.floor(-np.log(rng.random(len(vectors))) * self.mL).astype(int)
        self.graph = [dict() for _ in range(int(self.level.max()) + 1)]
        self.entry, self.top = None, -1
        start = time.perf_counter()
        for i in range(len(vectors)):
            self._insert(i)
        self.build_seconds = round(time.perf_counter() - start, 1)

    def _search_layer(self, q, entry_points, ef, layer, trace=None):
        V = self.V
        visited = set(entry_points)
        sims = {e: float(V[e] @ q) for e in entry_points}
        candidates = [(-sims[e], e) for e in entry_points]
        heapq.heapify(candidates)
        best = [(sims[e], e) for e in entry_points]
        heapq.heapify(best)
        while candidates:
            s, c = heapq.heappop(candidates)
            if -s < best[0][0]:
                break
            neighbours = [n for n in self.graph[layer].get(c, ()) if n not in visited]
            if trace is not None:
                trace.append((c, neighbours))
            if not neighbours:
                continue
            visited.update(neighbours)
            for n, sn in zip(neighbours, (V[neighbours] @ q).tolist()):
                if len(best) < ef or sn > best[0][0]:
                    heapq.heappush(candidates, (-sn, n))
                    heapq.heappush(best, (sn, n))
                    if len(best) > ef:
                        heapq.heappop(best)
        return sorted(best, reverse=True), visited

    def _select(self, q, candidates, m):
        """The HNSW neighbour heuristic: take candidates closest first, but skip one that is closer to an already
        chosen neighbour than to q. Links then point in different directions, which keeps the graph connected."""
        chosen = []
        for c in candidates:
            if len(chosen) >= m:
                break
            if not chosen or float(self.V[c] @ q) > float((self.V[chosen] @ self.V[c]).max()):
                chosen.append(c)
        return chosen

    def _insert(self, i):
        q, top_layer = self.V[i], int(self.level[i])
        if self.entry is None:
            for layer in range(top_layer + 1):
                self.graph[layer][i] = []
            self.entry, self.top = i, top_layer
            return
        ep = [self.entry]
        for layer in range(self.top, top_layer, -1):
            ep = [self._search_layer(q, ep, 1, layer)[0][0][1]]
        for layer in range(min(top_layer, self.top), -1, -1):
            found, _ = self._search_layer(q, ep, self.efc, layer)
            cap = self.M0 if layer == 0 else self.M
            links = self._select(q, [n for _, n in found], self.M)
            self.graph[layer][i] = list(links)
            for n in links:
                back = self.graph[layer][n]
                back.append(i)
                if len(back) > cap:                                   # too many links: re-select, keeping diversity
                    order = np.argsort(-(self.V[back] @ self.V[n]))
                    self.graph[layer][n] = self._select(self.V[n], [back[k] for k in order], cap)
            ep = [n for _, n in found]
        for layer in range(self.top + 1, top_layer + 1):
            self.graph[layer][i] = []
        if top_layer > self.top:
            self.entry, self.top = i, top_layer

    def search(self, q, k=10, ef=50):
        """Top-k plus the walk: per layer, the nodes expanded in order and the neighbours each one compared."""
        walk, ep, compared = [], [self.entry], 1
        for layer in range(self.top, 0, -1):
            trace = []
            found, visited = self._search_layer(q, ep, 1, layer, trace)
            compared += len(visited) - 1
            walk.append({"layer": layer, "hops": [int(c) for c, _ in trace],
                         "edges": [[int(c), int(n)] for c, ns in trace for n in ns], "best": int(found[0][1])})
            ep = [found[0][1]]
        trace = []
        found, visited = self._search_layer(q, ep, max(ef, k), 0, trace)
        compared += len(visited) - 1
        walk.append({"layer": 0, "hops": [int(c) for c, _ in trace],
                     "edges": [[int(c), int(n)] for c, ns in trace for n in ns], "best": int(found[0][1])})
        return [(int(n), s) for s, n in found[:k]], walk, compared

    def layer_sizes(self):
        return [len(g) for g in self.graph]


# ------------------------------------------------------------------ the lab
class IndexLab:
    def __init__(self, engine):
        self.e = engine
        self.V = engine.vectors.astype(np.float32)
        self.N = len(self.V)
        self.timings = {}
        self.store_path = APP_DATA / f"index_lab_ivf{IVF_CLUSTERS}_pq{PQ_SUB}x{PQ_CODES}_hnsw{HNSW_M}-{HNSW_EF_CONSTRUCTION}_{engine.index_version}.pkl"
        self.loaded_from_disk = self._load()
        if not self.loaded_from_disk:
            self._build()
            self._save()
        self.lists = [np.where(self.assign == c)[0] for c in range(IVF_CLUSTERS)]
        self.xy = self.project_raw((self.V - self.mean) @ self.axes.T)
        self.hnsw.V = self.V
        t = time.perf_counter()
        self._build_sparse()                       # from the BM25 counts already in memory: well under a second
        self.timings["sparse"] = time.perf_counter() - t

    # ---- trained structures: built once per index version, then loaded from disk
    STORED = ("mean", "axes", "lo", "hi", "centroids", "assign", "books", "codes", "hnsw")

    def _build(self):
        t = time.perf_counter()
        self.mean = self.V.mean(0)
        _, _, wt = np.linalg.svd(self.V - self.mean, full_matrices=False)
        self.axes = wt[:2]
        xy = (self.V - self.mean) @ self.axes.T
        self.lo, self.hi = np.percentile(xy, 0.5, axis=0), np.percentile(xy, 99.5, axis=0)
        self.timings["map"] = time.perf_counter() - t
        t = time.perf_counter()
        self.centroids, self.assign = kmeans(self.V, IVF_CLUSTERS)
        self.timings["ivf"] = time.perf_counter() - t
        t = time.perf_counter()
        self.books, self.codes = train_pq(self.V)
        self.timings["pq"] = time.perf_counter() - t
        t = time.perf_counter()
        self.hnsw = MiniHNSW(self.V)
        self.timings["hnsw"] = time.perf_counter() - t

    def _save(self):
        self.hnsw.V = None                         # the vectors are already in Chroma; store only the graph
        try:
            self.store_path.write_bytes(pickle.dumps({k: getattr(self, k) for k in self.STORED}))
        finally:
            self.hnsw.V = self.V

    def _load(self):
        if not self.store_path.exists():
            return False
        t = time.perf_counter()
        try:
            stored = pickle.loads(self.store_path.read_bytes())
            for k in self.STORED:
                setattr(self, k, stored[k])
        except Exception:
            self.store_path.unlink(missing_ok=True)
            return False
        self.timings["load"] = time.perf_counter() - t
        return True

    def storage(self):
        """Where each index lives on disk, and how it is (re)built."""
        size = self.store_path.stat().st_size if self.store_path.exists() else 0
        lab = {"file": f"data/app/{self.store_path.name}", "bytes": size, "loaded_from_disk": self.loaded_from_disk}
        return {
            "flat": {"where": "data/chroma_tax (the vectors) + data/embeddings/*.npy", "by": "notebook 03", "persisted": True},
            "hnsw": {"where": "data/chroma_tax/<segment>/link_lists.bin, data_level0.bin", "by": "notebook 03 (Chroma updates it on every add/upsert)",
                     "persisted": True, "mirror": lab},
            "ivf": {"where": lab["file"], "by": "the app, once per index version", "persisted": True, **lab},
            "pq": {"where": lab["file"], "by": "the app, once per index version", "persisted": True, **lab},
            "bm25": {"where": "memory, from data/chunks/chunks.jsonl", "by": "every start (~1 s), as in notebooks 04-09 and src/tax_rag", "persisted": False},
            "tfidf": {"where": "memory, from the BM25 counts", "by": "every start (<1 s)", "persisted": False},
        }

    # ---- 2-D map
    def project_raw(self, xy):
        return np.clip((xy - self.lo) / (self.hi - self.lo + 1e-9), 0, 1)

    def project(self, vec):
        return self.project_raw(((vec - self.mean) @ self.axes.T)[None])[0]

    # ---- inverted indexes
    def _build_sparse(self):
        bm = self.e.kb.bm25
        self.bm25 = bm
        vocab = {}
        rows, cols, vals = [], [], []
        for d, freqs in enumerate(bm.doc_freqs):
            for term, count in freqs.items():
                rows.append(d)
                cols.append(vocab.setdefault(term, len(vocab)))
                vals.append(count)
        self.vocab = vocab
        self.terms = [None] * len(vocab)
        for term, j in vocab.items():
            self.terms[j] = term
        tf = sparse.csr_matrix((np.array(vals, dtype=np.float32), (rows, cols)), shape=(self.N, len(vocab)))
        self.df = np.bincount(cols, minlength=len(vocab))
        self.idf = np.log((1 + self.N) / (1 + self.df)) + 1                         # smooth idf (as scikit-learn)
        weights = tf.multiply(self.idf[None]).tocsr()
        norms = np.sqrt(weights.multiply(weights).sum(1)).A1
        self.tfidf = sparse.diags(1 / np.maximum(norms, 1e-9)) @ weights
        self.tfidf = self.tfidf.tocsr()
        self.postings = self.tfidf.tocsc()

    # ---- descriptions
    def row(self, i, score, rank, user):
        cid = self.e.ids[i]
        meta = self.e.meta(cid)
        out = {"i": int(i), "rank": rank, "score": round(float(score), 4), "x": round(float(self.xy[i][0]), 4),
               "y": round(float(self.xy[i][1]), 4), "visible": True}
        if user is not None and not can_see(user, meta):
            return {**out, "id": "🔒", "title": f"not visible to {user.user_id}", "snippet": "", "visible": False}
        d = self.e.describe(cid, 110)
        return {**out, "id": cid, "title": d.get("title", ""), "snippet": d.get("snippet", d.get("text", "")),
                "access": meta.get("access_level")}

    def chroma_files(self):
        root = rag_config.CHROMA_DIR
        segment = None
        try:
            con = sqlite3.connect(f"file:{root / 'chroma.sqlite3'}?mode=ro", uri=True)
            got = con.execute("SELECT s.id FROM segments s WHERE s.collection = ? AND s.scope = 'VECTOR'",
                              (str(self.e.kb.collection.id),)).fetchone()
            con.close()
            segment = got and got[0]
        except Exception:
            segment = None
        folder = root / segment if segment and (root / segment).exists() else None
        files = [{"name": p.name, "bytes": p.stat().st_size} for p in sorted(folder.iterdir())] if folder else []
        return {"folder": folder.relative_to(rag_config.ROOT_DIR).as_posix() if folder else root.as_posix(), "files": files}

    def _title(self, i, user, width=60):
        cid = self.e.ids[int(i)]
        if user is not None and not can_see(user, self.e.meta(cid)):
            return f"🔒 not visible to {user.user_id}"
        return self.e.describe(cid, width).get("title", "")

    def info(self, example_id=None, user=None):
        e = self.e
        if example_id and user is not None and example_id in e.kb.chunks and not can_see(user, e.meta(example_id)):
            example_id = None
        if not example_id:                              # default: a chunk that answers golden G05 (verify in 30 days)
            example_id = next((c for c in e.ids if "verify your return within 30 days" in e.chunk(c)["text"]), e.ids[0])
        ex = e.position.get(example_id, 0)
        cid = e.ids[ex]
        vec = self.V[ex]
        cluster = int(self.assign[ex])
        tf_row = self.tfidf.getrow(ex)
        top_terms = sorted(zip(tf_row.indices.tolist(), tf_row.data.tolist()), key=lambda x: -x[1])[:8]
        freqs = self.bm25.doc_freqs[ex]
        term = max(freqs, key=lambda t: self.idf[self.vocab[t]] if self.df[self.vocab[t]] > 1 else 0)
        col = self.postings.getcol(self.vocab[term])
        cfg = e.kb.collection.configuration.get("hnsw", {}) or {}
        layers = self.hnsw.layer_sizes()
        upper = []
        for layer in range(len(layers) - 1, 0, -1):
            g = self.hnsw.graph[layer]
            upper.append({"layer": layer, "nodes": sorted(int(n) for n in g),
                          "edges": [[int(a), int(b)] for a, ns in g.items() for b in ns if a < b or a not in g.get(b, ())]})
        return {
            "n": self.N, "dims": int(self.V.shape[1]), "model": e.embed_model, "example": {"id": cid, "i": ex, "title": e.describe(cid).get("title", "")},
            "map": {"x": [round(float(v), 4) for v in self.xy[:, 0]], "y": [round(float(v), 4) for v in self.xy[:, 1]],
                    "cluster": self.assign.tolist(), "level": self.hnsw.level.tolist(),
                    "note": "PCA of the 384-d vectors onto 2 axes: close here usually means close in meaning, but not always."},
            "timings": {k: round(v, 2) for k, v in self.timings.items()}, "storage": self.storage(),
            "flat": {"shape": [self.N, int(self.V.shape[1])], "bytes": int(self.V.nbytes), "dtype": "float32",
                     "example_row": [round(float(v), 4) for v in vec[:8]]},
            "ivf": {"clusters": IVF_CLUSTERS, "sizes": [int(len(x)) for x in self.lists],
                    "centroids": [[round(float(a), 4), round(float(b), 4)] for a, b in (self.project_raw((self.centroids - self.mean) @ self.axes.T))],
                    "bytes": int(self.centroids.nbytes + self.N * 4),
                    "example": {"cluster": cluster, "size": int(len(self.lists[cluster])),
                                "members": [self._title(i, user) for i in self.lists[cluster][:6]],
                                "centroid_head": [round(float(v), 4) for v in self.centroids[cluster][:8]]}},
            "pq": {"subvectors": PQ_SUB, "codes": PQ_CODES, "bytes_per_vector": PQ_SUB, "float_bytes": int(self.V.shape[1] * 4),
                   "bytes": int(self.codes.nbytes + sum(b.nbytes for b in self.books)),
                   "example_codes": self.codes[ex].tolist(),
                   "example_parts": [[round(float(v), 3) for v in vec[s * 48:(s + 1) * 48]] for s in range(PQ_SUB)],
                   "example_decoded": [[round(float(v), 3) for v in self.books[s][self.codes[ex][s]]] for s in range(PQ_SUB)]},
            "hnsw": {"mirror": {"M": HNSW_M, "M0": 2 * HNSW_M, "ef_construction": HNSW_EF_CONSTRUCTION, "layers": layers,
                                "entry": int(self.hnsw.entry), "build_seconds": self.hnsw.build_seconds, "upper": upper,
                                "example_links": {str(layer): [int(n) for n in self.hnsw.graph[layer].get(ex, [])]
                                                  for layer in range(int(self.hnsw.level[ex]) + 1)},
                                "example_level": int(self.hnsw.level[ex])},
                     "chroma": {"config": {k: v for k, v in cfg.items() if isinstance(v, (int, float, str))}, **self.chroma_files()}},
            "tfidf": {"vocabulary": len(self.vocab), "nonzeros": int(self.tfidf.nnz),
                      "bytes": int(self.tfidf.data.nbytes + self.tfidf.indices.nbytes + self.tfidf.indptr.nbytes),
                      "example_terms": [{"term": self.terms[j], "weight": round(w, 4), "df": int(self.df[j])} for j, w in top_terms]},
            "bm25": {"vocabulary": len(self.vocab), "k1": self.bm25.k1, "b": self.bm25.b, "avgdl": round(float(self.bm25.avgdl), 1),
                     "example_doc_len": int(self.bm25.doc_len[ex]),
                     "example_term": {"term": term, "df": int(self.df[self.vocab[term]]), "idf": round(float(self.bm25.idf.get(term, 0)), 4),
                                      "postings": [{"i": int(d), "id": e.ids[int(d)] if user is None or can_see(user, e.meta(e.ids[int(d)])) else "🔒", "title": self._title(d, user), "tf": int(self.bm25.doc_freqs[int(d)][term]),
                                                    "doc_len": int(self.bm25.doc_len[int(d)])} for d in sorted(col.indices.tolist(), key=lambda d: -self.bm25.doc_freqs[d][term])[:8]]}},
        }

    # ---- one query through every index
    def search(self, query, k=5, nprobe=4, ef=50, user=None):
        e = self.e
        q = np.asarray(e.embed_query(query), dtype=np.float32)
        tokens = tokenize(query)
        out = {"query": query, "tokens": tokens, "k": k}

        t = time.perf_counter()
        sims = self.V @ q
        exact = np.argsort(-sims)[:k]
        out["flat"] = {"ms": round((time.perf_counter() - t) * 1000, 2), "compared": self.N,
                       "top": [self.row(i, sims[i], r + 1, user) for r, i in enumerate(exact)],
                       "score_range": [round(float(sims.min()), 3), round(float(sims.max()), 3)],
                       "sims": [round(float(v), 3) for v in sims]}
        # draw the query where its nearest chunks are (a PCA projection of the query itself can land far away)
        out["q_xy"] = [round(float(v), 4) for v in self.xy[np.argsort(-sims)[:5]].mean(0)]
        truth = set(exact.tolist())
        recall = lambda ids: round(len(truth & set(int(i) for i in ids)) / k, 3)

        t = time.perf_counter()
        csims = self.centroids @ q
        probed = np.argsort(-csims)[:nprobe]
        cand = np.concatenate([self.lists[c] for c in probed])
        best = cand[np.argsort(-(self.V[cand] @ q))[:k]]
        out["ivf"] = {"ms": round((time.perf_counter() - t) * 1000, 2), "nprobe": nprobe,
                      "compared": int(IVF_CLUSTERS + len(cand)), "candidates": cand.tolist(),
                      "centroid_sims": [round(float(v), 4) for v in csims],
                      "probed": [{"cluster": int(c), "sim": round(float(csims[c]), 4), "size": int(len(self.lists[c]))} for c in probed],
                      "top": [self.row(i, sims[i], r + 1, user) for r, i in enumerate(best)], "recall": recall(best)}

        t = time.perf_counter()
        found, walk, compared = self.hnsw.search(q, k, ef)
        out["hnsw"] = {"ms": round((time.perf_counter() - t) * 1000, 2), "ef": ef, "compared": compared, "walk": walk,
                       "entry": int(self.hnsw.entry), "top": [self.row(i, s, r + 1, user) for r, (i, s) in enumerate(found)],
                       "recall": recall([i for i, _ in found])}
        t = time.perf_counter()
        got = e.kb.collection.query(query_embeddings=[q.tolist()], n_results=k, include=["distances"])
        chroma = [e.position[c] for c in got["ids"][0]]
        out["hnsw"]["chroma"] = {"ms": round((time.perf_counter() - t) * 1000, 2), "recall": recall(chroma),
                                 "same_as_mirror": [i for i, _ in found] == chroma,
                                 "top": [self.row(i, 1 - d, r + 1, user) for r, (i, d) in enumerate(zip(chroma, got["distances"][0]))]}

        t = time.perf_counter()
        size = q.shape[0] // PQ_SUB
        table = np.stack([self.books[s] @ q[s * size:(s + 1) * size] for s in range(PQ_SUB)])     # (8, 256)
        approx = table[np.arange(PQ_SUB)[None], self.codes.astype(int)].sum(1)
        pq_best = np.argsort(-approx)[:k]
        top1 = int(pq_best[0])
        out["pq"] = {"ms": round((time.perf_counter() - t) * 1000, 2), "compared": self.N,
                     "top": [{**self.row(i, approx[i], r + 1, user), "exact": round(float(sims[i]), 4)} for r, i in enumerate(pq_best)],
                     "recall": recall(pq_best),
                     "top1_codes": self.codes[top1].tolist(),
                     "top1_parts": [round(float(table[s, self.codes[top1][s]]), 4) for s in range(PQ_SUB)]}

        t = time.perf_counter()
        cols = [self.vocab[x] for x in dict.fromkeys(tokens) if x in self.vocab]
        qv = np.zeros(len(self.vocab), dtype=np.float32)
        for x in tokens:
            if x in self.vocab:
                qv[self.vocab[x]] += 1
        qv = qv * self.idf
        qv /= np.linalg.norm(qv) or 1
        scores = self.tfidf @ qv
        tf_best = np.argsort(-scores)[:k]
        touched = int(np.unique(np.concatenate([self.postings.getcol(j).indices for j in cols])).size) if cols else 0
        out["tfidf"] = {"ms": round((time.perf_counter() - t) * 1000, 2), "compared": touched,
                        "terms": [{"term": self.terms[j], "df": int(self.df[j]), "idf": round(float(self.idf[j]), 3),
                                   "q_weight": round(float(qv[j]), 4)} for j in cols],
                        "missing": [x for x in dict.fromkeys(tokens) if x not in self.vocab],
                        "top": [{**self.row(i, scores[i], r + 1, user),
                                 "parts": {self.terms[j]: round(float(self.tfidf[i, j] * qv[j]), 4) for j in cols}}
                                for r, i in enumerate(tf_best) if scores[i] > 0]}

        t = time.perf_counter()
        bm = self.bm25
        bscores = bm.get_scores(tokens)
        bm_best = [i for i in np.argsort(-bscores)[:k] if bscores[i] > 0]

        def contrib(i, term):
            f = bm.doc_freqs[i].get(term, 0)
            dl = bm.doc_len[i]
            return f, bm.idf.get(term, 0) * f * (bm.k1 + 1) / (f + bm.k1 * (1 - bm.b + bm.b * dl / bm.avgdl)) if f else 0.0

        uniq = list(dict.fromkeys(tokens))
        out["bm25"] = {"ms": round((time.perf_counter() - t) * 1000, 2), "compared": touched, "k1": bm.k1, "b": bm.b,
                       "avgdl": round(float(bm.avgdl), 1),
                       "terms": [{"term": x, "df": int(self.df[self.vocab[x]]) if x in self.vocab else 0,
                                  "idf": round(float(bm.idf.get(x, 0)), 3)} for x in uniq],
                       "top": [{**self.row(i, bscores[i], r + 1, user), "doc_len": int(bm.doc_len[i]),
                                "parts": [{"term": x, "tf": contrib(i, x)[0], "score": round(float(contrib(i, x)[1]), 3)} for x in uniq]}
                               for r, i in enumerate(bm_best)]}
        return out

    def term(self, term, user=None):
        term = term.strip().lower()
        if term not in self.vocab:
            return {"term": term, "df": 0, "postings": []}
        j = self.vocab[term]
        col = self.postings.getcol(j)
        order = np.argsort(-col.data)[:20]
        return {"term": term, "df": int(self.df[j]), "idf_tfidf": round(float(self.idf[j]), 4),
                "idf_bm25": round(float(self.bm25.idf.get(term, 0)), 4),
                "postings": [{**self.row(int(col.indices[o]), col.data[o], r + 1, user),
                              "tf": int(self.bm25.doc_freqs[int(col.indices[o])][term]),
                              "doc_len": int(self.bm25.doc_len[int(col.indices[o])]),
                              "tfidf": round(float(col.data[o]), 4)} for r, o in enumerate(order)]}


_lab, _lock = None, threading.Lock()


def get_lab(engine):
    global _lab
    with _lock:
        if _lab is None or _lab.e is not engine:
            _lab = IndexLab(engine)
        return _lab
