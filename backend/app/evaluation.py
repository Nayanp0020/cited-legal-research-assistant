"""Run a whole question set, score it and report citation accuracy and refusal rate."""
import csv, io, json, logging, re, threading, time
from contextlib import closing
from pathlib import Path
from . import qa, search, store
from .db import connect

BUILTIN = Path(__file__).resolve().parents[2] / "data" / "eval" / "questions.json"
RETRY_WAITS = (20, 60)  # seconds; free model plans often hit per-minute limits
_lock = threading.Lock()
_stop = threading.Event()

def parse(name, data):
    """Read a JSON list or a CSV file: question, answerable, document, sections (separated by ;)."""
    text = data.decode("utf-8-sig")
    rows = json.loads(text) if name.lower().endswith(".json") else list(csv.DictReader(io.StringIO(text)))
    if not isinstance(rows, list) or not 1 <= len(rows) <= 200:
        raise ValueError("The file must hold between 1 and 200 questions.")
    items = []
    for n, row in enumerate(rows, 1):
        question = str(row.get("question") or "").strip()
        sections = row.get("sections") or []
        if isinstance(sections, str):
            sections = [s.strip() for s in sections.split(";") if s.strip()]
        answerable = str(row.get("answerable", "true")).strip().lower() in ("true", "yes", "1")
        if not 3 <= len(question) <= 500:
            raise ValueError(f"Row {n}: question must be 3-500 characters.")
        if answerable and not sections:
            raise ValueError(f"Row {n}: an answerable question needs at least one expected section.")
        items.append({"question": question, "answerable": answerable, "sections": [str(s) for s in sections],
                      "document": str(row.get("document") or "").strip()})
    return items

def score(item, result, quote_ok):
    """result is what qa.answer returned. quote_ok has one bool per citation."""
    cites = result.get("citations") or []
    wanted = {s.upper() for s in item["sections"]}
    correct = [c for c in cites if c["number"].upper() in wanted
               and item["document"].lower() in c["document"].lower()]
    supported = bool(result.get("supported"))
    if result.get("error"):
        status = "error"
    elif item["answerable"]:
        status = "pass" if supported and correct else "fail"
    else:
        status = "fail" if supported else "pass"
    return {"status": status, "supported": supported, "answer": result.get("answer", ""),
            "cited": [f"{c['document']} s.{c['number']}" for c in cites],
            "citations": len(cites), "correct": len(correct), "quotes_ok": sum(quote_ok)}

def summarize(results, total):
    """results: list of (item, score). Service errors are left out of every rate."""
    done = [(i, r) for i, r in results if r["status"] != "error"]
    ratio = lambda a, b: round(100 * a / b, 1) if b else None
    yes = [r for i, r in done if i["answerable"]]
    no = [r for i, r in done if not i["answerable"]]
    cites = sum(r["citations"] for _, r in done)
    return {"total": total, "completed": len(results), "errors": len(results) - len(done),
            "passed": sum(r["status"] == "pass" for _, r in done),
            "failed": sum(r["status"] == "fail" for _, r in done),
            "pass_rate": ratio(sum(r["status"] == "pass" for _, r in done), len(done)),
            "citation_accuracy": ratio(sum(r["correct"] for r in yes), sum(r["citations"] for r in yes)),
            "expected_section_hit": ratio(sum(r["correct"] > 0 for r in yes), len(yes)),
            "quote_verification": ratio(sum(r["quotes_ok"] for _, r in done), cites),
            "refusal_rate": ratio(sum(not r["supported"] for _, r in done), len(done)),
            "correct_refusal": ratio(sum(not r["supported"] for r in no), len(no)),
            "false_refusal": ratio(sum(not r["supported"] for r in yes), len(yes)),
            "avg_latency_ms": round(sum(r["latency_ms"] for _, r in done) / len(done)) if done else None}

def _ask(item):
    """One question, retrying while the model service is failing."""
    with closing(connect()) as con:
        for wait in (*RETRY_WAITS, None):
            started = time.perf_counter()
            try:
                result = qa.answer(item["question"], con)
            except Exception as error:
                logging.warning("Evaluation question failed: %s", type(error).__name__)
                result = {"supported": False, "error": True, "answer": "Internal error.", "citations": []}
            latency = round((time.perf_counter() - started) * 1000)
            if not result.get("error") or wait is None or "GROQ_API_KEY" in result["answer"] or _stop.wait(wait):
                break
        ok = []
        for c in result.get("citations") or []:  # independent re-check against the stored text
            row = con.execute("SELECT text FROM sections WHERE id=?", (c["id"],)).fetchone()
            ok.append(bool(row) and all(qa._clean(q) in qa._clean(row[0]) for q in c["quote"].split("\n… ")))
    return {**score(item, result, ok), "latency_ms": latency}

def _rows(con, run_id):
    return [(r["pos"], json.loads(r["item"]), json.loads(r["result"]) if r["result"] else None)
            for r in con.execute("SELECT * FROM eval_results WHERE run_id=? ORDER BY pos", (run_id,))]

def _work(run_id):
    state = "finished"
    try:
        with closing(connect()) as con:
            pending = [(p, i) for p, i, r in _rows(con, run_id) if r is None or r["status"] == "error"]
        for pos, item in pending:
            if _stop.is_set():
                state = "stopped"
                break
            result = _ask(item)
            with closing(connect()) as con, con:
                con.execute("UPDATE eval_results SET result=? WHERE run_id=? AND pos=?", (json.dumps(result), run_id, pos))
    except Exception:
        logging.exception("Evaluation run stopped")
        state = "stopped"
    finally:
        with closing(connect()) as con, con:
            con.execute("UPDATE eval_runs SET state=? WHERE id=?", (state, run_id))
        _lock.release()

def start(items=None, name="", run_id=None):
    """Start a new run, or (with run_id) redo only its unanswered and errored questions."""
    if not search.STATE["ready"]:
        raise ValueError("The search index is still being prepared. Try again in a minute.")
    if not _lock.acquire(blocking=False):
        raise ValueError("An evaluation is already running.")
    try:
        _stop.clear()
        with closing(connect()) as con, con:
            if run_id is None:
                run_id = con.execute("INSERT INTO eval_runs(ts,name,state,total,model) VALUES(?,?,?,?,?)",
                                     (time.time(), name, "running", len(items), store.settings()["GROQ_MODEL"])).lastrowid
                con.executemany("INSERT INTO eval_results(run_id,pos,item) VALUES(?,?,?)",
                                [(run_id, n, json.dumps(i)) for n, i in enumerate(items, 1)])
            elif not con.execute("UPDATE eval_runs SET state='running' WHERE id=?", (run_id,)).rowcount:
                raise ValueError("Run not found.")
        threading.Thread(target=_work, args=(run_id,), daemon=True).start()
    except Exception:
        _lock.release()
        raise
    return run_id

def stop():
    _stop.set()

def mark_interrupted():
    with closing(connect()) as con, con:
        con.execute("UPDATE eval_runs SET state='stopped' WHERE state='running'")

def runs():
    with closing(connect()) as con:
        return [dict(r) for r in con.execute("SELECT * FROM eval_runs ORDER BY id DESC LIMIT 20")]

def report(run_id):
    with closing(connect()) as con:
        run = con.execute("SELECT * FROM eval_runs WHERE id=?", (run_id,)).fetchone()
        if not run:
            return None
        rows = _rows(con, run_id)
    return {**dict(run), "summary": summarize([(i, r) for _, i, r in rows if r], run["total"]),
            "results": [{"pos": p, **i, **(r or {"status": "pending"})} for p, i, r in rows]}

def to_csv(data):
    out = io.StringIO()
    writer = csv.writer(out)
    safe = lambda v: "'" + v if re.match(r"\s*[=+\-@]", v) else v  # no spreadsheet formulas
    writer.writerow(["metric", "value"])
    writer.writerows(data["summary"].items())
    writer.writerow([])
    writer.writerow(["#", "question", "answerable", "expected", "cited", "status", "latency_ms", "answer"])
    for r in data["results"]:
        writer.writerow([r["pos"], safe(r["question"]), r["answerable"], ";".join(r["sections"]),
                         safe(";".join(r.get("cited", []))), r["status"], r.get("latency_ms", ""), safe(r.get("answer", ""))])
    return out.getvalue()
