# One-command start. Run from this folder:  powershell -ExecutionPolicy Bypass -File .\start.ps1
Set-Location "$PSScriptRoot\backend"
if (-not (Test-Path .venv)) { py -m venv .venv }
.\.venv\Scripts\python -m pip install -q -r requirements.txt
if (-not (Test-Path ..\.env)) { Copy-Item ..\.env.example ..\.env; Write-Host "Created .env - add your GROQ_API_KEY, then run this again."; notepad ..\.env; exit }
Write-Host "Open http://127.0.0.1:8000 (first start loads documents and downloads the search model)"
.\.venv\Scripts\python -m uvicorn app.main:app
