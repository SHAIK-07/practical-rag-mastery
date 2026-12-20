"""Context engineering (notebooks 05 and 08): what exactly the LLM reads, step by step, with token counts."""
import re

import numpy as np


def split_sentences(text):
    return [s.strip() for s in re.split(r"(?<=[.?!])\s+(?=[A-Z(])|\n+", text) if len(s.strip()) > 2]


def compress_text(engine, query_vec, text, keep=6):
    sentences = split_sentences(text)
    if len(sentences) <= keep + 1:
        return text
    vecs = engine.embed_passages(sentences[1:])
    best = sorted(np.argsort(-(vecs @ query_vec))[:keep] + 1)
    return "\n".join([sentences[0]] + [sentences[i] for i in best])     # sentence 0 = the context header


def edge_order(items):
    front, back = [], []
    for n, item in enumerate(items):
        (front if n % 2 == 0 else back).append(item)
    return front + back[::-1]


def build(engine, tracer, query_vec, ranked_ids, cfg):
    """Returns the final blocks [{"id", "text", "note"}] in prompt order."""
    blocks = [{"id": cid, "text": engine.chunk(cid)["text"], "note": ""} for cid in ranked_ids]
    count = lambda: sum(engine.tokens(b["text"]) for b in blocks)
    history = [{"step": "retrieved", "chunks": len(blocks), "tokens": count()}]
    any_step = False
    with tracer.timed() as t:
        if cfg["dedupe"] and blocks:
            any_step = True
            vecs = engine.vectors_for([b["id"] for b in blocks])
            kept, dropped = [], []
            for n in range(len(blocks)):
                (kept if all(vecs[n] @ vecs[m] < 0.95 for m in kept) else dropped).append(n)
            removed = [engine.describe(blocks[n]["id"], 60) for n in dropped]
            blocks = [blocks[n] for n in kept]
            history.append({"step": "dedupe", "chunks": len(blocks), "tokens": count(), "removed": removed})
        if cfg["parent_expand"]:
            any_step = True
            seen, expanded, grown = set(), [], []
            for b in blocks:
                parent = engine.meta(b["id"]).get("parent_id")
                if parent and parent in seen:
                    continue
                seen.add(parent)
                group = engine.parents.get(parent, [b["id"]]) if parent else [b["id"]]
                section = "\n".join(engine.chunk(g)["text"] for g in group)
                if len(group) > 1 and engine.tokens(section) <= 1200:
                    grown.append({"section": engine.meta(b["id"]).get("section"), "from": len(b["text"]),
                                  "to": len(section)})
                    b = {**b, "text": section, "note": "whole section"}
                expanded.append(b)
            blocks = expanded
            history.append({"step": "parent expansion", "chunks": len(blocks), "tokens": count(), "grown": grown})
        if cfg["graph_rag"]:
            any_step = True
            have = {b["id"] for b in blocks}
            added = []
            for b in list(blocks):
                section = str(engine.meta(b["id"]).get("section") or "")
                if section in engine.ref_graph:
                    for cited in engine.ref_graph.successors(section):
                        first = engine.section_ids[cited][0]
                        if first not in have and len(added) < 3:
                            have.add(first)
                            added.append({"from_section": section, "cited": cited, "id": first})
            blocks += [{"id": a["id"], "text": engine.chunk(a["id"])["text"],
                        "note": f"via graph: s.{a['from_section']} cites s.{a['cited']}"} for a in added]
            history.append({"step": "graph RAG", "chunks": len(blocks), "tokens": count(),
                            "added": [{**engine.describe(a["id"], 60), "why": f"s.{a['from_section']} → s.{a['cited']}"}
                                      for a in added]})
        if cfg["compress"]:
            any_step = True
            shrunk = []
            for b in blocks:
                if engine.tokens(b["text"]) > 600 and engine.meta(b["id"]).get("source_type") != "law":
                    new = compress_text(engine, query_vec, b["text"])
                    shrunk.append({"id": b["id"], "from": len(b["text"]), "to": len(new)})
                    b.update(text=new, note=(b["note"] + " compressed").strip())
            history.append({"step": "compression", "chunks": len(blocks), "tokens": count(), "shrunk": shrunk})
        if cfg["token_budget"]:
            any_step = True
            kept, used, skipped = [], 0, []
            for b in blocks:
                size = engine.tokens(b["text"])
                if used + size > cfg["token_budget"]:
                    skipped.append({"id": b["id"], "tokens": size})
                    continue
                kept.append(b)
                used += size
            blocks = kept
            history.append({"step": f"budget {cfg['token_budget']}", "chunks": len(blocks), "tokens": count(),
                            "skipped": skipped})
        if cfg["edge_order"] and len(blocks) > 2:
            any_step = True
            before = [b["id"] for b in blocks]
            blocks = edge_order(blocks)
            history.append({"step": "edge order", "chunks": len(blocks), "tokens": count(),
                            "order": [before.index(b["id"]) + 1 for b in blocks]})
    tracer.add("context", "Context engineering" if any_step else "Context", "Context",
               " → ".join(f"{h['step']} {h['tokens']:,} tok" for h in history),
               {"history": history, "final": [{**engine.describe(b["id"], 60), "n": n, "note": b["note"],
                                               "tokens": engine.tokens(b["text"])}
                                              for n, b in enumerate(blocks, 1)]},
               t["ms"], status="done" if any_step else "skipped")
    return blocks
