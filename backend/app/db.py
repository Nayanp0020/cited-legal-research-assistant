"""SQLite storage. chunks, threads and answers are filled from Day 2/3."""
import os, sqlite3
from pathlib import Path

DEFAULT = Path(__file__).resolve().parents[2] / "data" / "legal.db"
SCHEMA = """
CREATE TABLE IF NOT EXISTS documents(id INTEGER PRIMARY KEY, name TEXT UNIQUE);
CREATE TABLE IF NOT EXISTS sections(id INTEGER PRIMARY KEY, document_id INTEGER REFERENCES documents(id),
  number TEXT, heading TEXT, text TEXT, page INTEGER);
CREATE VIRTUAL TABLE IF NOT EXISTS sections_fts USING fts5(heading, text, tokenize='porter');
CREATE TABLE IF NOT EXISTS chunks(id INTEGER PRIMARY KEY, section_id INTEGER, text TEXT);
CREATE TABLE IF NOT EXISTS threads(id INTEGER PRIMARY KEY, title TEXT);
CREATE TABLE IF NOT EXISTS pins(thread_id INTEGER, section_id INTEGER, PRIMARY KEY(thread_id, section_id));
CREATE TABLE IF NOT EXISTS users(username TEXT PRIMARY KEY, salt BLOB, hash BLOB, role TEXT);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, username TEXT, expires REAL);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS logs(id INTEGER PRIMARY KEY, ts REAL, kind TEXT, username TEXT, path TEXT,
  status TEXT, latency_ms INTEGER, prompt_tokens INTEGER, completion_tokens INTEGER);
CREATE TABLE IF NOT EXISTS eval_runs(id INTEGER PRIMARY KEY, ts REAL, name TEXT, state TEXT, total INTEGER, model TEXT);
CREATE TABLE IF NOT EXISTS eval_results(run_id INTEGER, pos INTEGER, item TEXT, result TEXT, PRIMARY KEY(run_id, pos));
CREATE TABLE IF NOT EXISTS answers(id INTEGER PRIMARY KEY, thread_id INTEGER, question TEXT, answer TEXT);
"""

def connect():
    con = sqlite3.connect(os.getenv("LEGAL_DB", DEFAULT))
    con.row_factory = sqlite3.Row
    con.executescript(SCHEMA)
    return con
