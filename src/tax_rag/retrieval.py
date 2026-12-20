import numpy as np
from flashrank import RerankRequest

from .knowledge_base import KnowledgeBase, tokenize
from .rbac import User, can_see, chroma_filter


def bm25_search(kb: KnowledgeBase, user: User, query: str, k: int = 20) -> list[str]:
    scores = kb.bm25.get_scores(tokenize(query))
    order = np.argsort(-scores)
    allowed = (kb.ids[i] for i in order if scores[i] > 0 and can_see(user, kb.chunks[kb.ids[i]]["metadata"]))
    return [cid for _, cid in zip(range(k), allowed)]


def dense_search(kb: KnowledgeBase, user: User, query: str, k: int = 20) -> list[str]:
    result = kb.collection.query(query_embeddings=[kb.embed_query(query)], n_results=k, where=chroma_filter(user), include=[])
    return result["ids"][0]


def personal_search(kb: KnowledgeBase, user: User, query: str, k: int = 5) -> list[str]:
    """A taxpayer's own documents, searched separately so thousands of public pages can't crowd them out."""
    if user.role != "taxpayer" or not user.pan:
        return []
    result = kb.collection.query(query_embeddings=[kb.embed_query(query)], n_results=k,
                                 where={"$and": [{"access_level": "user_private"}, {"owner_id": user.pan}]}, include=[])
    return result["ids"][0]


def rrf_fuse(rankings: list[list[str]], k: int = 60) -> list[str]:
    scores: dict[str, float] = {}
    for ranking in rankings:
        for rank, cid in enumerate(ranking, 1):
            scores[cid] = scores.get(cid, 0) + 1 / (k + rank)
    return sorted(scores, key=scores.get, reverse=True)


def search(kb: KnowledgeBase, user: User, query: str, k: int = 6, pool: int = 20) -> list[str]:
    rankings = [bm25_search(kb, user, query, pool), dense_search(kb, user, query, pool), personal_search(kb, user, query)]
    candidates = rrf_fuse(rankings)[:pool]
    passages = [{"id": cid, "text": kb.chunks[cid]["text"]} for cid in candidates]
    ranked = [r["id"] for r in kb.ranker.rerank(RerankRequest(query=query, passages=passages))][:k]
    leaked = [cid for cid in ranked if not can_see(user, kb.chunks[cid]["metadata"])]
    if leaked:                                    # defence in depth: should never happen
        raise PermissionError(f"Access filter failed for {user.user_id}: {leaked}")
    return ranked
