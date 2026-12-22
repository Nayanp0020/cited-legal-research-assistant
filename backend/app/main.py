import time
from contextlib import asynccontextmanager, closing
from pathlib import Path
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from .db import connect
from .qa import answer
from . import admin, evaluation, search, store
from .ingest import ingest_all
from .library import router, get_thread, save_answer

@asynccontextmanager
async def lifespan(_):
    with closing(connect()) as con:  # first start: load every file in data/corpus
        if con.execute("SELECT count(*) FROM documents").fetchone()[0] == 0:
            ingest_all(con)
    evaluation.mark_interrupted()
    search.start_index_build()  # embeddings are built in the background; the page shows progress
    yield

app = FastAPI(title="Legal Research Assistant", lifespan=lifespan)
app.include_router(router)
app.include_router(admin.router)

PUBLIC = ("/api/health", "/api/auth/")

@app.middleware("http")
async def guard(request: Request, call_next):
    """Require sign-in for the API and log every call with its response time."""
    path = request.url.path
    if not path.startswith("/api/"):
        return await call_next(request)
    started, status = time.perf_counter(), 500
    user = store.session_user(request.cookies.get(admin.COOKIE))
    request.state.user = user
    try:
        if not user and not path.startswith(PUBLIC):
            response = JSONResponse({"detail": "Please sign in."}, 401)
        else:
            response = await call_next(request)
        status = response.status_code
        return response
    finally:
        # polling calls are skipped so the log shows real activity
        if path != "/api/health" and not (request.method == "GET" and path.startswith(("/api/eval", "/api/logs"))):
            store.log("request", user["username"] if user else "", f"{request.method} {path}", status,
                      (time.perf_counter() - started) * 1000)

class Question(BaseModel):
    question: str = Field(min_length=3, max_length=500)
    thread_id: int | None = None
    doc_id: int | None = None  # answer only from this document

@app.get("/api/health")
def health():
    with closing(connect()) as con:
        return {"sections": con.execute("SELECT count(*) FROM sections").fetchone()[0],
                "ready": search.STATE["ready"], "error": search.STATE["error"]}

@app.post("/api/ask")
def ask(q: Question):
    with closing(connect()) as con:
        if q.thread_id is not None:
            get_thread(con, q.thread_id)  # 404 if the thread does not exist
        result = answer(q.question, con, q.doc_id)
        if q.thread_id is not None:
            save_answer(con, q.thread_id, q.question, result)
        return result

DIST = Path(__file__).resolve().parents[2] / "frontend" / "dist"
if DIST.exists():  # one server for everything: http://127.0.0.1:8000
    app.mount("/", StaticFiles(directory=DIST, html=True), name="ui")