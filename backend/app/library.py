"""Day 3: document library, section browser, research threads, pins, printable note."""
import json, re
from pathlib import Path
from contextlib import closing
from html import escape
from fastapi import APIRouter, File, HTTPException, UploadFile
from fastapi.responses import HTMLResponse
from pydantic import BaseModel, Field
from . import search
from .db import connect
from .ingest import CORPUS, ingest

router = APIRouter(prefix="/api")

class Title(BaseModel):
    title: str = Field(min_length=1, max_length=120)

def rows(con, sql, args=()):
    return [dict(r) for r in con.execute(sql, args)]

def get_thread(con, tid):
    row = con.execute("SELECT * FROM threads WHERE id=?", (tid,)).fetchone()
    if not row:
        raise HTTPException(404, "Thread not found")
    return dict(row)

def save_answer(con, tid, question, result):
    with con:
        con.execute("INSERT INTO answers(thread_id,question,answer) VALUES(?,?,?)", (tid, question, json.dumps(result)))
        con.execute("UPDATE threads SET title=? WHERE id=? AND title='New research'", (question[:60], tid))

def thread_detail(con, tid):
    thread = get_thread(con, tid)
    thread["answers"] = [{**a, "result": json.loads(a.pop("answer"))} for a in
                         rows(con, "SELECT * FROM answers WHERE thread_id=? ORDER BY id", (tid,))]
    thread["pins"] = rows(con, "SELECT s.id AS section_id, s.number, s.heading, s.text, d.name AS document FROM pins p "
                               "JOIN sections s ON s.id=p.section_id JOIN documents d ON d.id=s.document_id "
                               "WHERE p.thread_id=? ORDER BY s.id", (tid,))
    return thread

@router.get("/documents")
def documents():
    with closing(connect()) as con:
        return rows(con, "SELECT d.id, d.name, count(s.id) AS sections FROM documents d "
                         "LEFT JOIN sections s ON s.document_id=d.id GROUP BY d.id ORDER BY d.name")

@router.post("/documents/upload")
async def upload(file: UploadFile = File(...)):
    """Save a PDF/HTML into data/corpus and extract its sections."""
    ext = Path(file.filename or "").suffix.lower()
    if ext not in (".pdf", ".html", ".htm"):
        raise HTTPException(400, "Only PDF or HTML files are accepted.")
    data = await file.read()
    if len(data) > 30_000_000:
        raise HTTPException(413, "File too large (30 MB maximum).")
    name = re.sub(r"[^A-Za-z0-9._-]", "_", Path(file.filename).name)
    CORPUS.mkdir(parents=True, exist_ok=True)
    path = CORPUS / name
    path.write_bytes(data)
    try:
        with closing(connect()) as con:
            count = ingest(path, con)
            doc_id = con.execute("SELECT id FROM documents WHERE name=?", (name,)).fetchone()[0] if count else None
    except Exception:
        path.unlink(missing_ok=True)
        raise HTTPException(400, "This file could not be read.")
    if not count:
        path.unlink(missing_ok=True)
        raise HTTPException(422, "No legal sections were found. The text must contain numbered provisions such as \"12. Heading.-\". Scanned (image-only) PDFs are not supported.")
    search.start_index_build()
    return {"id": doc_id, "name": name, "sections": count}

@router.get("/documents/{doc_id}/sections")
def sections(doc_id: int, q: str = ""):
    with closing(connect()) as con:
        return rows(con, "SELECT id, number, heading, page FROM sections WHERE document_id=? "
                         "AND lower(number || ' ' || heading || ' ' || text) LIKE ? ORDER BY id",
                    (doc_id, f"%{q.strip()[:100].lower()}%"))

@router.get("/sections/{section_id}")
def section(section_id: int):
    with closing(connect()) as con:
        found = rows(con, "SELECT s.*, d.name AS document FROM sections s JOIN documents d ON d.id=s.document_id "
                          "WHERE s.id=?", (section_id,))
    if not found:
        raise HTTPException(404, "Section not found")
    return found[0]

@router.get("/threads")
def threads():
    with closing(connect()) as con:
        return rows(con, "SELECT * FROM threads ORDER BY id DESC")

@router.post("/threads")
def create_thread(body: Title):
    with closing(connect()) as con, con:
        return {"id": con.execute("INSERT INTO threads(title) VALUES(?)", (body.title,)).lastrowid, "title": body.title}

@router.get("/threads/{tid}")
def read_thread(tid: int):
    with closing(connect()) as con:
        return thread_detail(con, tid)

@router.patch("/threads/{tid}")
def rename_thread(tid: int, body: Title):
    with closing(connect()) as con, con:
        get_thread(con, tid)
        con.execute("UPDATE threads SET title=? WHERE id=?", (body.title, tid))
    return {"ok": True}

@router.delete("/threads/{tid}")
def delete_thread(tid: int):
    with closing(connect()) as con, con:
        get_thread(con, tid)
        for table in ("answers", "pins"):
            con.execute(f"DELETE FROM {table} WHERE thread_id=?", (tid,))
        con.execute("DELETE FROM threads WHERE id=?", (tid,))
    return {"ok": True}

@router.put("/threads/{tid}/pins/{sid}")
def pin(tid: int, sid: int):
    with closing(connect()) as con, con:
        get_thread(con, tid)
        if not con.execute("SELECT 1 FROM sections WHERE id=?", (sid,)).fetchone():
            raise HTTPException(404, "Section not found")
        con.execute("INSERT OR IGNORE INTO pins(thread_id,section_id) VALUES(?,?)", (tid, sid))
    return {"ok": True}

@router.delete("/threads/{tid}/pins/{sid}")
def unpin(tid: int, sid: int):
    with closing(connect()) as con, con:
        con.execute("DELETE FROM pins WHERE thread_id=? AND section_id=?", (tid, sid))
    return {"ok": True}

@router.get("/threads/{tid}/note", response_class=HTMLResponse)
def note(tid: int):
    """A plain HTML page; use the browser's Print button (or Save as PDF)."""
    with closing(connect()) as con:
        t = thread_detail(con, tid)
    e = escape
    body = f"<h1>{e(t['title'])}</h1><h2>Pinned sections</h2>"
    body += "".join(f"<h3>{e(p['number'])}. {e(p['heading'])}</h3><small>{e(p['document'])}</small><pre>{e(p['text'])}</pre>"
                    for p in t["pins"]) or "<p>None pinned.</p>"
    body += "<h2>Questions and answers</h2>"
    for a in t["answers"]:
        r = a["result"]
        cites = "".join(f"<li>{e(c['document'])}, {e(c['number'])}. {e(c['heading'])}"
                        + (f"<blockquote>{e(c['quote'])}</blockquote>" if c.get("quote") else "") + "</li>"
                        for c in (r["citations"] if r["supported"] else r["closest"]))
        label = "Citations" if r["supported"] else "Not answered. Closest sections"
        body += f"<h3>Q: {e(a['question'])}</h3><p>{e(r['answer'])}</p><p><b>{label}:</b></p><ul>{cites}</ul>"
        if r.get("note"):
            body += f"<p><i>Note: {e(r['note'])}</i></p>"
    return (f"<!doctype html><meta charset='utf-8'><title>{e(t['title'])}</title>"
            "<style>body{font:16px Georgia,serif;max-width:46rem;margin:2rem auto;padding:0 1rem}"
            "pre{white-space:pre-wrap;font:inherit}blockquote{margin:.3rem 1rem;color:#444}"
            "@media print{button{display:none}}</style>"
            "<button onclick='window.print()'>Print / Save as PDF</button>" + body)