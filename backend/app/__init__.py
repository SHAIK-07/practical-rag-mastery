"""TaxLens backend (the RAG Experiment Space). Makes `src/tax_rag` (written by notebook 09) importable."""
import sys
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parents[2]
if str(ROOT_DIR / "src") not in sys.path:
    sys.path.insert(0, str(ROOT_DIR / "src"))

from . import keys  # noqa: E402,F401  (before anything imports tax_rag.generation: lets the app start without a key)
