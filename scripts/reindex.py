"""Incremental re-index: redo only what changed (notebook 10).

    .venv\\Scripts\\python scripts\\reindex.py --dry-run     # report only
    .venv\\Scripts\\python scripts\\reindex.py               # apply

1. Hash every source file in data/raw and compare with the last manifest: unchanged / changed / new / deleted.
2. Sync the Chroma collection with data/chunks/chunks.jsonl: only new, edited and removed chunks are written,
   and vectors come from the embedding cache (only texts never seen before are embedded).
3. Re-label the golden set (relevant chunk ids) if the chunk set changed.
Parsing and chunking stay in notebooks 00 and 02: when step 1 reports changed sources, re-run them first.
"""
import argparse
import json
import sys
import time
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT_DIR / "src"))

import chromadb  # noqa: E402
from tax_rag import caching, config  # noqa: E402

DATA_RAW = ROOT_DIR / "data" / "raw"
GOLDEN_FILE = ROOT_DIR / "data" / "eval" / "golden_qa.json"


def clean_metadata(metadata):
    """Chroma metadata must be flat: lists become comma-joined strings (same as notebook 03)."""
    return {key: ", ".join(map(str, value)) if isinstance(value, list) else ("" if value is None else value)
            for key, value in metadata.items()}


def check_sources(dry_run):
    start = time.perf_counter()
    new = caching.build_manifest(DATA_RAW)
    diff = caching.diff_manifest(caching.load_manifest(), new)
    print(f"1. sources: {len(new)} files hashed in {time.perf_counter() - start:.1f}s -> "
          + ", ".join(f"{k} {len(v)}" for k, v in diff.items()))
    for kind in ("changed", "new", "deleted"):
        for path in diff[kind][:10]:
            print(f"     {kind:8} {path}")
    if diff["changed"] or diff["new"] or diff["deleted"]:
        print("   -> sources changed: re-run notebooks 00 (data) and 02 (chunks), then this script again")
    if not dry_run:
        caching.save_manifest(new)
    return diff


def sync_index(dry_run):
    chunks = [json.loads(line) for line in config.CHUNKS_FILE.read_text(encoding="utf-8").splitlines()]
    collection = chromadb.PersistentClient(path=str(config.CHROMA_DIR)).get_collection(config.COLLECTION)
    records, cache = caching.IndexRecords(), caching.EmbeddingCache()
    if records.count(collection.name) == 0:                    # index built before records existed
        if dry_run:                                            # plan against what Chroma holds, write nothing
            got = collection.get(include=["documents"])
            plan = caching.plan_sync({i: caching.sha256_text(d) for i, d in zip(got["ids"], got["documents"])}, chunks)
            print(f"2. index (no records yet, compared with Chroma): " + ", ".join(f"{k} {len(v)}" for k, v in plan.items()))
            return chunks
        print("   first run: reading ids, texts and vectors back from Chroma", caching.seed_from_collection(collection, records, cache))
    embedder = {}

    def embed(texts):                                          # loaded only if something new must be embedded
        if "model" not in embedder:
            from fastembed import TextEmbedding
            embedder["model"] = TextEmbedding(config.EMBED_MODEL)
        return list(embedder["model"].passage_embed(texts))

    start = time.perf_counter()
    report = caching.sync_collection(collection, chunks, records, cache, embed, clean_metadata, dry_run=dry_run)
    print(f"2. index: {len(chunks)} chunks vs {collection.count()} vectors -> add {report['add']}, update {report['update']}, "
          f"delete {report['delete']}, unchanged {report['unchanged']}; embedded {report['embedded']}, "
          f"reused {report['reused_vectors']} cached vectors ({time.perf_counter() - start:.1f}s)")
    return chunks


def relabel(chunks, dry_run):
    labels = caching.load_labels()
    version = caching.index_version(chunks)
    if labels and labels["index_version"] == version:
        print(f"3. golden labels: up to date (index {version})")
        return
    print(f"3. golden labels: chunk set changed ({labels and labels['index_version']} -> {version})"
          + (": would re-label" if dry_run else ": re-labelled"))
    if not dry_run:
        golden = json.loads(GOLDEN_FILE.read_text(encoding="utf-8"))
        caching.LABELS_FILE.write_text(json.dumps(caching.label_golden(golden, chunks), indent=1), encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--dry-run", action="store_true", help="report what would change, write nothing")
    args = parser.parse_args()
    check_sources(args.dry_run)
    chunks = sync_index(args.dry_run)
    relabel(chunks, args.dry_run)


if __name__ == "__main__":
    main()
