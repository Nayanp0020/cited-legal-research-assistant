"""Load every file in data/corpus.  Run: python -m app.ingest"""
from pathlib import Path
from .db import connect
from .parser import read_pages, extract_sections

CORPUS = Path(__file__).resolve().parents[2] / "data" / "corpus"

def ingest(path, con):
    sections = extract_sections(read_pages(path))
    if not sections:
        return 0
    with con:  # one transaction; re-running replaces the old copy
        old = con.execute("SELECT id FROM documents WHERE name=?", (path.name,)).fetchone()
        if old:
            con.execute("DELETE FROM sections_fts WHERE rowid IN (SELECT id FROM sections WHERE document_id=?)", (old[0],))
            con.execute("DELETE FROM chunks WHERE section_id IN (SELECT id FROM sections WHERE document_id=?)", (old[0],))
            con.execute("DELETE FROM sections WHERE document_id=?", (old[0],))
            con.execute("DELETE FROM documents WHERE id=?", (old[0],))
        doc = con.execute("INSERT INTO documents(name) VALUES(?)", (path.name,)).lastrowid
        for s in sections:
            row = con.execute("INSERT INTO sections(document_id,number,heading,text,page) VALUES(?,?,?,?,?)",
                              (doc, s["number"], s["heading"], s["text"], s["page"])).lastrowid
            con.execute("INSERT INTO sections_fts(rowid,heading,text) VALUES(?,?,?)", (row, s["heading"], s["text"]))
            words = s["text"].split()  # small overlapping chunks: the embedding model reads short text only
            for start in range(0, len(words), 150):
                con.execute("INSERT INTO chunks(section_id,text) VALUES(?,?)",
                            (row, s["heading"] + ". " + " ".join(words[start:start + 180])))
    return len(sections)

def ingest_all(con):
    for f in sorted(CORPUS.iterdir()) if CORPUS.exists() else []:
        if f.suffix.lower() in (".pdf", ".html", ".htm"):
            print(f"{f.name}: {ingest(f, con)} sections")

if __name__ == "__main__":
    ingest_all(connect())
