"""Retrieve -> refuse or generate -> verify every citation."""
import logging, re
from . import llm, search, store

SELECT = "SELECT s.*, d.name AS document FROM sections s JOIN documents d ON d.id=s.document_id "
REFUSAL = "I cannot answer this from the loaded documents. The closest provisions are shown below, if any."

def _clean(text):
    return " ".join(text.split()).lower()

def verify(result, sources, con):
    """Return the verified citations, or [] if anything at all is wrong."""
    by_id, good = {s["id"]: s for s in sources}, {}
    for c in result.get("citations") or []:
        source = by_id.get(c.get("id"))
        quote = str(c.get("quote", ""))
        if (not source or len(quote) < 15 or _clean(quote) not in _clean(source["text"])
                or not con.execute("SELECT 1 FROM sections WHERE id=?", (source["id"],)).fetchone()):
            return []
        if source["id"] in good:  # several quotes from one section are shown together on one card
            good[source["id"]]["quote"] += "\n… " + quote
        else:
            good[source["id"]] = {**source, "quote": quote}
    good = list(good.values())
    # Section or rule numbers written in the answer must come from the cited text.
    allowed = " ".join(f"{g['number']} {g['text']}" for g in good).upper()
    for number in re.findall(r"\b(?:section|rule)\s+(\d+[A-Z]{0,2})", str(result.get("answer", "")), re.I):
        if not re.search(rf"\b{number.upper()}\b", allowed):
            return []
    return good

def _note(citations):
    if any("dpdp" in c["document"].lower() or "protection" in c["document"].lower() or c["number"] == "43A" for c in citations):
        return "Check commencement: many DPDP provisions, including the omission of IT Act s.43A, are scheduled for 13 May 2027."
    return ""

def answer(question, con, doc_id=None):
    number = re.search(r"\b(?:section|rule)\s+(\d+[a-z]{0,2})\b", question, re.I)
    if number:  # the user named a section: fetch exactly that
        where, args = "WHERE upper(s.number)=?", [number[1].upper()]
        if doc_id is not None:
            where, args = where + " AND s.document_id=?", args + [doc_id]
        ids = [r["id"] for r in con.execute(SELECT + where, args)][:5]
        relevant = bool(ids)
    else:
        if not search.STATE["ready"]:
            return {"supported": False, "error": True, "citations": [], "closest": [], "note": "",
                    "answer": search.STATE["error"] or "The search index is still being prepared. Please try again in a minute."}
        ids, similarity = search.hybrid(question, con, doc_id=doc_id)
        relevant = similarity >= float(store.settings()["MIN_SIMILARITY"])
    sources = [dict(con.execute(SELECT + "WHERE s.id=?", (i,)).fetchone()) for i in ids]

    def refuse(message=REFUSAL, error=False):
        return {"supported": False, "error": error, "answer": message, "citations": [], "closest": sources[:3], "note": ""}

    if not sources or not relevant:
        return refuse()
    try:
        result = llm.generate(question, sources)
    except KeyError:
        return refuse("GROQ_API_KEY is not set. Add it to the .env file and restart. Matching sections are shown below.", error=True)
    except Exception as error:
        logging.warning("Groq call failed: %s", type(error).__name__)
        return refuse("The answer service failed. Matching sections are shown below; try again shortly.", error=True)
    if result.get("supported") is not True:
        return refuse()
    citations = verify(result, sources, con)
    if not citations:
        return refuse("The generated answer failed citation checks, so it was withheld. Closest sections are shown below.")
    return {"supported": True, "answer": result["answer"], "citations": citations, "closest": [], "note": _note(citations)}