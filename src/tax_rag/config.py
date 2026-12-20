from pathlib import Path

from dotenv import load_dotenv

ROOT_DIR = Path(__file__).resolve().parents[2]
load_dotenv(ROOT_DIR / ".env")   # GOOGLE_API_KEY
CHUNKS_FILE = ROOT_DIR / "data" / "chunks" / "chunks.jsonl"
CHROMA_DIR = ROOT_DIR / "data" / "chroma_tax"
MODELS_DIR = ROOT_DIR / "data" / "models"
COLLECTION = "tax_chunks"

EMBED_MODEL = "BAAI/bge-small-en-v1.5"
RERANK_MODEL = "ms-marco-MiniLM-L-12-v2"
LLM_MODEL = "gemini-3.5-flash-lite"
LLM_REQUESTS_PER_MINUTE = 10
