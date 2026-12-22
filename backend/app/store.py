"""Accounts, sessions, settings and the usage log. Standard library only."""
import hashlib, hmac, os, secrets, sys, time
from contextlib import closing
from urllib.parse import urlparse
from .db import connect

SESSION_SECONDS = 12 * 3600
DEFAULTS = {"GROQ_MODEL": "openai/gpt-oss-120b", "GROQ_BASE_URL": "https://api.groq.com", "MIN_SIMILARITY": "0.35"}

def _hash(password, salt):
    return hashlib.pbkdf2_hmac("sha256", password.encode(), salt, 600_000)

def user_count():
    with closing(connect()) as con:
        return con.execute("SELECT count(*) FROM users").fetchone()[0]

def set_user(username, password, role="user", first_only=False):
    username = username.strip().lower()
    if not 3 <= len(username) <= 40 or not 8 <= len(password) <= 128:
        raise ValueError("Username needs 3-40 characters and password 8-128 characters.")
    salt = secrets.token_bytes(16)
    digest = _hash(password, salt)
    with closing(connect()) as con, con:
        con.execute("BEGIN IMMEDIATE")
        if first_only and con.execute("SELECT 1 FROM users").fetchone():
            raise ValueError("Setup is already complete. Please sign in.")
        con.execute("INSERT OR REPLACE INTO users VALUES(?,?,?,?)", (username, salt, digest, role))
        con.execute("DELETE FROM sessions WHERE username=?", (username,))
    return username

_failures = {}  # username -> times of recent wrong passwords

def login(username, password):
    """Return a session token, or None. Five wrong tries lock the name for a minute."""
    username, now = username.strip().lower(), time.time()
    recent = [t for t in _failures.get(username, []) if now - t < 60]
    if len(recent) >= 5:
        return None
    with closing(connect()) as con, con:
        row = con.execute("SELECT * FROM users WHERE username=?", (username,)).fetchone()
        if not row or not hmac.compare_digest(row["hash"], _hash(password, row["salt"])):
            _failures[username] = recent + [now]
            return None
        _failures.pop(username, None)
        token = secrets.token_urlsafe(32)
        con.execute("DELETE FROM sessions WHERE expires<?", (now,))
        con.execute("INSERT INTO sessions VALUES(?,?,?)", (token, username, now + SESSION_SECONDS))
        return token

def session_user(token):
    with closing(connect()) as con:
        row = con.execute("SELECT u.username, u.role FROM sessions s JOIN users u ON u.username=s.username "
                          "WHERE s.token=? AND s.expires>?", (token or "", time.time())).fetchone()
        return dict(row) if row else None

def logout(token):
    with closing(connect()) as con, con:
        con.execute("DELETE FROM sessions WHERE token=?", (token or "",))

def settings():
    """Value saved on the Settings screen, else .env, else the default."""
    with closing(connect()) as con:
        saved = dict(con.execute("SELECT key, value FROM settings").fetchall())
    return {k: saved.get(k) or os.getenv(k) or v for k, v in DEFAULTS.items()}

def save_settings(model, base_url, min_similarity):
    model, base_url = model.strip(), base_url.strip().rstrip("/")
    url = urlparse(base_url)
    local = url.hostname in ("localhost", "127.0.0.1", "host.docker.internal")
    if not model:
        raise ValueError("Model name is required.")
    if not url.hostname or not (url.scheme == "https" or (url.scheme == "http" and local)):
        raise ValueError("The endpoint must use https (http is allowed only for this computer).")
    if not 0 <= float(min_similarity) <= 1:
        raise ValueError("Minimum similarity must be between 0 and 1.")
    with closing(connect()) as con, con:
        for key, value in (("GROQ_MODEL", model), ("GROQ_BASE_URL", base_url), ("MIN_SIMILARITY", str(min_similarity))):
            con.execute("INSERT OR REPLACE INTO settings VALUES(?,?)", (key, value))

def log(kind, username="", path="", status="", latency_ms=0, prompt_tokens=None, completion_tokens=None):
    """Never stores question text or passwords."""
    with closing(connect()) as con, con:
        con.execute("INSERT INTO logs(ts,kind,username,path,status,latency_ms,prompt_tokens,completion_tokens) "
                    "VALUES(?,?,?,?,?,?,?,?)", (time.time(), kind, username, path, str(status), round(latency_ms),
                                                prompt_tokens, completion_tokens))

def usage(limit=100):
    with closing(connect()) as con:
        summary = {}
        for kind in ("request", "llm"):
            times = [r[0] for r in con.execute("SELECT latency_ms FROM logs WHERE kind=? ORDER BY latency_ms", (kind,))]
            summary[kind] = {"count": len(times), "avg_ms": round(sum(times) / len(times)) if times else None,
                             "p95_ms": times[-(-len(times) * 95 // 100) - 1] if times else None}
        tokens = con.execute("SELECT coalesce(sum(prompt_tokens),0), coalesce(sum(completion_tokens),0) FROM logs").fetchone()
        summary["tokens"] = {"prompt": tokens[0], "completion": tokens[1]}
        recent = [dict(r) for r in con.execute("SELECT * FROM logs ORDER BY id DESC LIMIT ?", (limit,))]
    return {"summary": summary, "recent": recent}

if __name__ == "__main__":  # create a user or reset a password: python -m app.store NAME [--admin]
    import getpass
    if len(sys.argv) < 2:
        sys.exit("Usage: python -m app.store USERNAME [--admin]")
    set_user(sys.argv[1], getpass.getpass("New password: "), "admin" if "--admin" in sys.argv else "user")
    print("Saved.")
