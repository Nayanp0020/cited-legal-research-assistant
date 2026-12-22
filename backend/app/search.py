"""Hybrid retrieval: keyword search (SQLite BM25) plus meaning search (embeddings in FAISS)."""
import re, threading
from functools import lru_cache

STOP = set("a an the is are was what which who whom how when where why of for to in on under and or does do can i my be it say says section rule act this that with any about".split())
INDEX = {}  # filled by build_index(): the FAISS index and the section id of every chunk
STATE = {"ready": False, "error": None}

@lru_cache(maxsize=1)
def _model():
    from sentence_transformers import SentenceTransformer
    return SentenceTransformer("sentence-transformers/all-MiniLM-L6-v2")  # runs locally

def embed(texts):
    import numpy as np
    return np.asarray(_model().encode(texts, batch_size=64, normalize_embeddings=True), dtype="float32")

def build_index():
    """Embed every chunk once and keep the vectors in memory. Runs in a background thread."""
    from .db import connect
    STATE.update(ready=False, error=None)
    try:
        con = connect()
        rows = con.execute("SELECT section_id, text FROM chunks ORDER BY id").fetchall()
        con.close()
        INDEX.clear()
        if rows:
            import faiss  # imported here so tests run without the search libraries
            vectors = embed([r[1] for r in rows])
            index = faiss.IndexFlatIP(vectors.shape[1])  # inner product = cosine similarity here
            index.add(vectors)
            INDEX.update(index=index, ids=[r[0] for r in rows])
        STATE["ready"] = True
    except Exception as error:
        STATE["error"] = f"The search model could not start ({type(error).__name__}). Check the internet connection and restart."

def start_index_build():
    STATE.update(ready=False, error=None)  # set at once so the page knows the index is being rebuilt
    threading.Thread(target=build_index, daemon=True).start()

def keyword_ids(question, con, limit=10, doc_id=None):
    words = [w for w in re.findall(r"[a-z0-9]+", question.lower()) if w not in STOP]
    if not words:
        return []
    sql, args = "SELECT sections_fts.rowid FROM sections_fts", [" OR ".join(f'"{w}"' for w in words)]
    if doc_id is not None:
        sql += " JOIN sections s ON s.id = sections_fts.rowid"
    sql += " WHERE sections_fts MATCH ?"
    if doc_id is not None:
        sql, args = sql + " AND s.document_id = ?", args + [doc_id]
    sql += " ORDER BY bm25(sections_fts, 5.0, 1.0) LIMIT ?"
    return [r[0] for r in con.execute(sql, args + [limit])]

def vector_hits(question, con, limit=10, doc_id=None):
    """Return [(section_id, similarity)], best first, optionally only inside one document."""
    if "index" not in INDEX:
        return []
    k = len(INDEX["ids"]) if doc_id is not None else min(50, len(INDEX["ids"]))
    scores, positions = INDEX["index"].search(embed([question]), k)
    allowed = None if doc_id is None else {r[0] for r in con.execute("SELECT id FROM sections WHERE document_id=?", (doc_id,))}
    best = {}
    for score, pos in zip(scores[0], positions[0]):
        section_id = INDEX["ids"][pos]
        if allowed is None or section_id in allowed:
            best.setdefault(section_id, float(score))  # best chunk per section
    return list(best.items())[:limit]

def hybrid(question, con, top=5, doc_id=None):
    """Merge both rankings with Reciprocal Rank Fusion: 1/(60+rank). Also return the best similarity."""
    vectors = vector_hits(question, con, doc_id=doc_id)
    total = {}
    for ranking in (keyword_ids(question, con, doc_id=doc_id), [i for i, _ in vectors]):
        for rank, section_id in enumerate(ranking, 1):
            total[section_id] = total.get(section_id, 0) + 1 / (60 + rank)
    ids = sorted(total, key=total.get, reverse=True)[:top]
    return ids, (vectors[0][1] if vectors else 0.0)