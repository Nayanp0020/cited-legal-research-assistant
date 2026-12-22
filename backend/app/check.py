"""Compare parsed sections with the document's own 'Arrangement of Sections'.
Run: python -m app.check"""
import re
from .ingest import CORPUS
from .parser import read_pages, extract_sections

def toc_numbers(text):
    starts = [m.start() for m in re.finditer(r'^[ \t]*1\.\s*Short title', text, re.M)]
    if len(starts) < 2:
        return None  # no table of contents (e.g. Gazette rules)
    lines = text[:starts[1]].splitlines()
    return {m[1] for l in lines if "Omitted" not in l and (m := re.match(r'\s*(\d{1,3}[A-Z]{0,2})\.\s+\S', l))}

if __name__ == "__main__":
    for f in sorted(CORPUS.iterdir()):
        if f.suffix.lower() != ".pdf":
            continue
        pages = read_pages(f)
        found = {s["number"] for s in extract_sections(pages)}
        toc = toc_numbers("\n".join(pages))
        status = "no table of contents to compare" if toc is None else f"missing vs contents list: {sorted(toc - found) or 'none'}"
        print(f"{f.name}: {len(found)} sections; {status}")
