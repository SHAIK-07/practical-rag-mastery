# Starts TaxLens (the RAG Experiment Space): FastAPI backend (:8000) in a new window, Vite frontend (:5173) here.
# Run from the repo root:  .\scripts\dev.ps1     then open http://localhost:5173
$root = Split-Path -Parent $PSScriptRoot
Start-Process powershell -WorkingDirectory $root -ArgumentList "-NoExit", "-Command", ".\.venv\Scripts\uvicorn backend.app.main:app --port 8000"
Set-Location (Join-Path $root "frontend")
if (-not (Test-Path node_modules)) { npm install }
npm run dev
