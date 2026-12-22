"""Turn a PDF or HTML file into a list of legal sections."""
import re
from html.parser import HTMLParser
from pathlib import Path

# Matches "43A. Heading.—" at the start of a line (optionally "1[43A." for amendments).
# The dash is required, which skips the table of contents and most footnotes.
NUM = r'(?:\d{0,3}\[)?\d{1,3}[A-Z]{0,2}\.'
# "43A. Heading.-" at the start of a line. The heading may wrap onto further lines, but never
# swallows a line that itself starts with a section number (that was the Day 1 bug).
START = re.compile(r'^[ \t]*(?:\d{0,3}\[)?(\d{1,3}[A-Z]{0,2})\.[ \t]*((?:\d{1,2}\[)?[A-Z"“](?:[^—―–\n]|\n(?![ \t]*' + NUM + r'))'
                   r'{1,250}?)\.\s*[—―–]', re.M)
# Rules such as IT Rules 2021 rule 3 are written "3. (1) Due diligence by an intermediary: ..."
START2 = re.compile(r'^[ \t]*(\d{1,3}[A-Z]{0,2})\.[ \t]*\(1\)[ \t]*([A-Z][^:\n]{2,150}):', re.M)
END = re.compile(r'^[ \t]*(?:THE )?(?:FIRST |SECOND )?SCHEDULE\b', re.M)

class _Text(HTMLParser):
    def __init__(self):
        super().__init__()
        self.out, self.skip = [], 0
    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style"): self.skip += 1
        if tag in ("p", "div", "br", "li", "tr", "h1", "h2", "h3", "h4"): self.out.append("\n")
    def handle_endtag(self, tag):
        if tag in ("script", "style"): self.skip -= 1
    def handle_data(self, data):
        if not self.skip: self.out.append(data)

def read_pages(path):
    path = Path(path)
    if path.suffix.lower() == ".pdf":
        import pymupdf
        with pymupdf.open(path) as doc:
            return [p.get_text() for p in doc]
    html = _Text()
    html.feed(path.read_text(encoding="utf-8", errors="replace"))
    return ["".join(html.out)]

def extract_sections(pages):
    full, offsets = "", []
    for page in pages:
        offsets.append(len(full))
        full += page + "\n"
    first = START.search(full)
    # Everything from the first real "SCHEDULE" heading onwards is not a section: schedule
    # paragraphs are numbered 1, 2, 3 and would overwrite real sections (the Rules bug).
    stop_at = END.search(full, first.end()) if first else None
    cut = stop_at.start() if stop_at else len(full)
    found, sections = [], {}
    if first:
        found = sorted(list(START.finditer(full, 0, cut)) + list(START2.finditer(full, 0, cut)), key=lambda m: m.start())
    for i, m in enumerate(found):
        stop = found[i + 1].start() if i + 1 < len(found) else cut
        body = full[m.start():stop]
        item = {"number": m[1], "heading": " ".join(m[2].split()), "text": body.strip(),
                "page": sum(o <= m.start() for o in offsets)}
        # A repeated number: keep the longer text.
        if m[1] not in sections or len(item["text"]) > len(sections[m[1]]["text"]):
            sections[m[1]] = item
    # Penalty table of the DPDP Act: kept as its own searchable entry.
    schedule = re.search(r'^[ \t]*THE SCHEDULE\s*\n\s*\[See section', full, re.M)
    if schedule:
        end = re.search(r'STATEMENT OF OBJECTS', full[schedule.end():])
        text = full[schedule.start():schedule.end() + (end.start() if end else len(full))].strip()
        sections["Schedule"] = {"number": "Schedule", "heading": "Penalties (Schedule to the Act)", "text": text,
                                "page": sum(o <= schedule.start() for o in offsets)}
    return list(sections.values())