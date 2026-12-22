# Cited Legal Research Assistant

Answers questions about Indian IT and data protection law, citing exact sections from documents you load. If the documents do not support an answer it refuses and shows the closest sections.

## Requirements
Python 3.12 or newer. Node 20 or newer is only needed to change the frontend.

## Install and run (PowerShell, in this folder)
    powershell -ExecutionPolicy Bypass -File .\start.ps1
1. First run creates `.env`. Paste your Groq key after `GROQ_API_KEY=` (https://console.groq.com/keys), save, run the command again.
2. Open http://127.0.0.1:8000 and create the administrator account (first start only). For the first minutes the page shows "Preparing the search index"; Ask unlocks when it is ready.

## Manual commands
Backend (PowerShell, from the project folder):

    cd backend
    py -m venv .venv
    .\.venv\Scripts\python -m pip install -r requirements.txt
    Copy-Item ..\.env.example ..\.env      # then add GROQ_API_KEY
    .\.venv\Scripts\python -m uvicorn app.main:app

Frontend, only after changing files in `frontend/src` (second terminal):

    cd frontend
    npm ci
    npm run dev        # http://localhost:5173, needs the backend running
    npm run build      # updates frontend/dist, which the backend serves

Tests:

    cd backend
    .\.venv\Scripts\python -m pip install -r requirements-dev.txt
    .\.venv\Scripts\python -m unittest discover -s tests -v

Docker (create `.env` first):

    docker compose up --build

Add a user or reset a password:

    cd backend
    .\.venv\Scripts\python -m app.store NAME            # add --admin for an administrator

## Evaluation
Open **Evaluation** and press **Run All Tests**, or upload your own file (format as in `data/eval/questions.csv`, several sections separated by `;`).
- Pass: an expected section was cited, or an out-of-scope question was refused.
- Citation accuracy: share of citations on answerable questions that point to an expected section. A correct related section that is not listed counts against it, so review failures.
- Quotes verified: each quote re-checked against the stored section text.
- Service errors (for example rate limits) are excluded; use **Retry errors and unfinished**. A full run can take a long time on a free Groq plan and uses your token quota.

## Clean-machine check
On a computer that never had the project: unzip, run `start.ps1`, create the account, ask one question, run the evaluation, open Usage Logs. Note the date and Python version for your submission.

## Documents
Put PDF/HTML files in `data\corpus` before the first start, or use **Library > Add a document**. Use the India Code consolidated PDFs for Acts and the Gazette PDFs for Rules. Never put client confidential facts in questions: they are sent to Groq.

## How it works (for explaining it)
1. **Extract**: `parser.py` reads each PDF/HTML and cuts it into sections using the "43A. Heading.-" pattern; `ingest.py` stores them in SQLite (documents, sections, chunks).
2. **Retrieve**: `search.py` combines keyword search (SQLite FTS5 / BM25) with meaning search (MiniLM embeddings in FAISS) using Reciprocal Rank Fusion.
3. **Refuse or answer**: if nothing is similar enough, `qa.py` refuses. Otherwise Groq (`llm.py`) sees only the retrieved sections.
4. **Verify**: every cited section must exist, every quote must appear word-for-word in it, and section numbers written in the answer must come from the cited text. Any failure withholds the answer.
5. **Research tools**: `library.py` provides threads, pins, the document library, uploads and the printable note.

## Using it
- **Ask**: type a question, or "What does section 43A say?". Pin sections and save questions in a research thread; "Printable note" opens a page to print or save as PDF.
- **Library**: browse and search sections of each document.

## Checking extraction
    cd backend
    .\.venv\Scripts\python -m app.check
Compares the sections found with each Act's own contents list.

## Settings (.env)
`GROQ_API_KEY`, `GROQ_BASE_URL`, `GROQ_MODEL` (default openai/gpt-oss-120b), `MIN_SIMILARITY` (default 0.35: raise to refuse more, lower to refuse less).

## Troubleshooting
- "GROQ_API_KEY is not set": edit `.env`, restart.
- First question is slow: the search model downloads once.
- A document shows 0 sections: use the official PDF, not a scan.
- Reset everything: stop the app and delete `data\legal.db`.

## Uninstall
Delete this folder.

## Known limits
Sections are listed per document (no chapter grouping). All signed-in users share research threads. The server is meant for local use; put it behind HTTPS before exposing it. Many DPDP provisions are scheduled to commence on 13 May 2027, so check commencement before relying on an answer.

Values saved on the Model Settings screen override `.env` (the API key stays in `.env`).

## Additional features

- **Section Browser:** Browse extracted legal sections and their original text.
- **Research History:** Reopen previous research threads.
- **Pinned Sections:** Save important legal provisions for quick reference.
- **Notes:** Generate and print research notes.
- **Evaluation:** Test answers against the built-in 40-question dataset.
- **Usage Logs:** Monitor request history, response time and token usage.
- **Model Settings:** Configure the model endpoint, model name and refusal threshold.
- **Authentication:** Create an administrator account and manage additional users.

## Security

This project is intended for local research and demonstration.
Do not upload confidential client information.
API requests are sent to the configured LLM provider.
Never commit `.env`, API keys, passwords or private research data.