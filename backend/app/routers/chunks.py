"""One chunk with its metadata, for citation chips and trace rows. Access-checked per persona."""
from fastapi import APIRouter, HTTPException
from tax_rag.rbac import can_see

from ..engine import get_engine
from ..personas import user_for

router = APIRouter(prefix="/api", tags=["chunks"])


@router.get("/chunks/{cid:path}")      # ids look like itd_pdfs/x.pdf#1#1488: encode them in the URL
def get_chunk(cid: str, persona: str = "asha"):
    engine = get_engine()
    if cid not in engine.position:
        raise HTTPException(404, f"no chunk {cid}")
    meta = engine.meta(cid)
    if not can_see(user_for(persona), meta):
        raise HTTPException(403, f"{persona} is not allowed to read this chunk ({meta.get('access_level')})")
    text = engine.chunk(cid)["text"]
    section = str(meta.get("section")) if meta.get("section") else None
    cites = sorted(engine.ref_graph.successors(section)) if section and section in engine.ref_graph else []
    return {"id": cid, "text": text, "tokens": engine.tokens(text), "metadata": meta, "cites_sections": cites,
            "siblings": len(engine.parents.get(meta.get("parent_id"), [])) if meta.get("parent_id") else 0}
