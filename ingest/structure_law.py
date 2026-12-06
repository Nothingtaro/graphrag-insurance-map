"""Phase 2 for laws, regulations and official guides: sources entries with "layout": "law".

    sections, clauses, rejected = parse_law(page_doc, implicit_title)
    chunks(clauses, prefix, key)          # structure.chunks, unchanged

page_doc is a page file written by extract.py. The return values have the shapes of
structure.parse, so build_data.py can call this instead of structure.parse when layout == "law".

Numbering schemes (Thai or Arabic digits; one scheme per document, the one with most
heading-like lines; in that document the others are cross-references or list text):

    มาตรา N, N/M, N ทวิ ...      clause m{N}, m{N}_{M}, m{N}bis ...   ref "มาตรา N/M", "มาตรา N ทวิ"
    ข้อ N, ข้อ N.M               clause k{N}, k{N}_{M}                ref "ข้อ N.M"
    N. title, N.M title          section n{N}; clause n{N}, n{N}_{M}  ref "ข้อ N.M"   (tariff, guides)
    N. Q : question              clause q{N}                          ref "คำถามข้อ N" (question-and-answer sheet)
    ลักษณะ / หมวด / ส่วนที่ N, บทเฉพาะกาล   sections (a heading line of its own; the title may follow on the next lines)

Text before the first numbered clause is the preamble, clause h0 ("คำปรารภ"). The note
"หมายเหตุ : เหตุผลในการประกาศใช้ ..." is clause r0. In a consolidated Act the amending Acts that
follow the note open appendix sections a1, a2 ...; their sections are a{k}_m{N} and their notes a{k}_r.

A heading candidate is accepted only if its number follows the one before (N+1, N/1 after N,
ทวิ after N, N.1 after N ...), so a cross-reference that wraps to the start of a line
("... ตามมาตรา ๓๖ ทวิ") does not split a clause. Where headings are indented (Acts, notices),
a candidate at the left margin is a wrapped line, not a heading. Small jumps are accepted at the
heading position (sections left out of a copy, 11.6 -> 11.8 in the tariff); the rest are returned
as rejected candidates and stay in the text.

Rows that start a new line in the chunk text (Line.brk): a row after a short row (the text is
justified, so only the last row of a paragraph or item is short), an indented row after a
full-width one, list items "ก)" "1)" "-", the date line, editorial notes "[คำว่า ...]".

Clean-up of the page lines:
  - Thai presentation forms (U+F700-F71A, tone marks and vowels shifted for small letters) mapped
    to the real characters, then thai_fix.normalise; Thai digits become Arabic digits, so a query
    "มาตรา 20" finds "มาตรา ๒๐" (the PDFs keep their Thai digits)
  - footnotes (smaller type below the last body line of a page) dropped; footnote numbers glued to
    a section number or a word ("มาตรา ๓๖๓๔" = มาตรา 36 + footnote 34, "“รถ”๒") removed
  - Royal Gazette page headers, page numbers, separator rules, a watermark repeated many times on
    every page, and the list of related ministerial regulations that the OIC consolidated Act
    prints under some sections (a column of its own) dropped
  - signature blocks (names and titles after "ให้ไว้ ณ วันที่" / "สั่ง ณ วันที่") dropped; the date line is kept
  - an order number stamped in after printing ("ที่ /2569" + a lone "17" at the end of the row) put back
  - on a form page (small type, ruled tables: the policy schedule attached to an order) only the
    table rows that carry Thai text with figures are kept, English translation lines left out
Optional page_doc["keep"] (from the document entry in sources.json), e.g. "448,861-897": keep only those มาตรา.
"""
from __future__ import annotations

import re
from collections import Counter
from dataclasses import dataclass

from structure import Clause, Line, Section, table_lines
from thai_fix import normalise

PUA = dict(zip(range(0xF700, 0xF71B), "ฐิีึื่้๊๋์่้๊๋์ญัํ็่้๊๋์ฺุู"))
THAI_DIGITS = str.maketrans("๐๑๒๓๔๕๖๗๘๙", "0123456789")
SUFFIXES = ["ทวิ", "ตรี", "จัตวา", "เบญจ", "ฉ", "สัตต", "อัฏฐ", "นว", "ทศ"]
SUFFIX_KEY = dict(zip(SUFFIXES, ["bis", "ter", "quater", "quinquies", "sexies", "septies", "octies", "novies", "decies"]))
MONTHS = "มกราคม|กุมภาพันธ์|มีนาคม|เมษายน|พฤษภาคม|มิถุนายน|กรกฎาคม|สิงหาคม|กันยายน|ตุลาคม|พฤศจิกายน|ธันวาคม"

RE_M = re.compile(r"^มาตรา\s*(\d+)(?:\s*/\s*(\d+))?(?:\s*(" + "|".join(SUFFIXES) + r")(?=[\d\s]|$))?(\d*)\s*(.*)$")
RE_K = re.compile(r"^ข้อ\s*(\d+)(?:\.(\d+))?(?![\d.])\s*(.*)$")
RE_N_TOP = re.compile(r"^(\d+)\.(?![\d])\s*(\S.*)$")
RE_N_SUB = re.compile(r"^(\d+)\.(\d+)(?![.\d])\s*(\S.*)$")
RE_Q = re.compile(r"^(\d+)\.\s*Q\s*:\s*(.*)$")
RE_SEC = re.compile(r"^(ลักษณะ|หมวด(?:ที่)?|ส่วนที่)\s*(\d+)\s*(.*)$")
RE_TRANS = re.compile(r"^บทเฉพาะกาล\s*$")
RE_NOTE = re.compile(r"^หมายเหตุ\s*:?\s*-?\s*(.*)$")
RE_REASON = re.compile(r"เหตุผลในการประกาศใช้")
RE_ACT = re.compile(r"^(พระราชบัญญัติ|พระราชกฤษฎีกา|พระราชกำหนด|ประกาศของคณะปฏิวัติ)")
RE_YEAR_END = re.compile(r"พ\.ศ\.\s*\d{4}\s*$")
RE_SIGN = re.compile(r"^(ให้ไว้|สั่ง|ประกาศ)\s*ณ\s*วันที่|^ผู้รับสนองพระบรมราชโองการ")
RE_GAZ_SEG = re.compile(r"^(หน้า\s*\d+|เล่ม\s*\d+.*|ตอนที่\s*\d+.*|ราชกิจจานุเบกษา|[ก-ฮ]|\d{1,2}\s+(?:" + MONTHS + r")\s+\d{4})$")
RE_PAGE_NO = re.compile(r"^[-–\s]*\d*[-–\s]*$")
RE_BLANK_NO = re.compile(r"ที่\s*/\s*(\d{4})")       # "ที่ /2569": the number is left blank in the text
RE_RULE = re.compile(r"^[_\-–.…\s]{3,}$")
RE_ANNOT = re.compile(r"^(กฎกระทรวง|ประกาศ|คำสั่ง|ระเบียบ|ข้อบังคับ)")
# a cross-reference wrapped to the start of a line continues like this; a heading does not
RE_CONT = re.compile(r"^(วรรค|\(|แห่ง|และ|หรือ|ถึง|ประกอบ|ที่|ของ|ตาม|นี้|ดังกล่าว|" + "|".join(SUFFIXES) + ")")
THAI_LETTER = "ก-ฮะ-ฺเ-๎"
RE_ITEM = re.compile(r"^([ก-ฮ]\)|\d{1,2}\)|[-•*]\s*[ก-ฮ])")      # ก) รถเก๋ง   1) ในกรุงเทพมหานคร   -หนังสือตั้ง...


@dataclass
class Row:
    text: str
    page: int
    x: float | None          # None: unknown (the row was merged with a watermark)
    y: float
    size: float
    font: str = ""
    bold: bool = False
    table: bool = False


def clean_text(text: str) -> str:
    return normalise(text.translate(PUA)).translate(THAI_DIGITS)


def flat(text: str) -> str:
    return re.sub(r"\s+", " ", text.replace("\t", " ")).strip()


def keep_set(spec: str | None) -> set[int] | None:
    if not spec:
        return None
    out: set[int] = set()
    for part in str(spec).replace(" ", "").split(","):
        a, _, b = part.partition("-")
        out.update(range(int(a), int(b or a) + 1))
    return out


# ---------- rows: cleaning and dropping ----------

def watermarks(pages: list[dict]) -> set[str]:
    """A phrase that fills whole rows many times on every page ("สำนักงานคณะกรรมการกฤษฎีกา")."""
    pure = Counter()
    for p in pages:
        for l in p["lines"]:
            toks = [t for t in re.split(r"\s+", clean_text(l["text"])) if t]
            if toks and len(set(toks)) == 1 and len(toks[0]) >= 8:
                pure[toks[0]] += 1
    return {w for w, n in pure.items() if n >= 3 * max(1, len(pages))}


def strip_watermark(text: str, marks: set[str]) -> tuple[str, bool, bool]:
    """-> text without the watermark, whether any was removed, whether the row began with one."""
    if not marks:
        return text, False, False
    segs, removed, first = [], False, False
    for i, seg in enumerate(text.split("\t")):
        toks = seg.split(" ")
        kept = [t for t in toks if t not in marks]
        if len(kept) != len(toks):
            removed = True
            if i == 0 and toks and toks[0] in marks:
                first = True
        seg = " ".join(kept).strip()
        if seg:
            segs.append(seg)
    return "\t".join(segs), removed, first


def body_size(pages: list[dict]) -> float:
    sizes = Counter()
    for p in pages:
        for l in p["lines"]:
            sizes[round(l.get("size") or 0, 1)] += len(l["text"])
    return sizes.most_common(1)[0][0] if sizes else 16.0


def is_form_page(p: dict, small: float) -> bool:
    rows = [l for l in p["lines"] if l["text"].strip()]
    if not p.get("tables") or not rows:
        return False
    return sum(1 for l in rows if (l.get("size") or 0) < small) >= 0.6 * len(rows)


def form_table_rows(table: dict, page: int) -> list[Row]:
    """Rows of a form's ruled table that say something: Thai text with figures, without the
    English translation lines and the blank fields."""
    out = []
    for row in table["rows"]:
        cells = []
        for c in row:
            if not c:
                continue
            # split before clean_text: normalise folds the line breaks into spaces
            keep = [s for s in (clean_text(x) for x in c.split("\n"))
                    if re.search("[ก-ฮ]", s) and not re.fullmatch(r"[\s.…:]*", s)]
            if keep:
                cells.append(flat(" ".join(keep)))
        text = " | ".join(cells)
        if len(re.findall("[ก-ฮ]", text)) >= 30 and re.search(r"\d", text):
            out.append(Row(text, page, 0.0, table["bbox"][1], 0.0, table=True))
    return out


def stamp_number(text: str) -> str:
    """An order's number is often stamped in after printing ("ที่ /2569" with "17" in a segment of
    its own at the end of the row): put it back in place, "ที่ 17/2569"."""
    segs = text.split("\t")
    nums = [s for s in segs[1:] if re.fullmatch(r"\s*\d{1,3}\s*", s)]
    if len(nums) != 1 or not RE_BLANK_NO.search(segs[0]):
        return text
    segs.remove(nums[0])
    segs[0] = RE_BLANK_NO.sub(lambda m: f"ที่ {nums[0].strip()}/{m.group(1)}", segs[0], count=1)
    return "\t".join(segs)


def fn_strip(text: str, fns: set[int]) -> str:
    """Remove footnote numbers glued to a word, a closing quote or a year: “รถ”2  ค่าสินไหมทดแทน24  พ.ศ. 255150."""
    if not fns:
        return text

    def drop(m: re.Match) -> str:
        return m.group(1) if int(m.group(2)) in fns else m.group(0)
    text = re.sub(r"([”\"" + THAI_LETTER + r"])(\d{1,3})(?=[\s\t]|$)", drop, text)
    return re.sub(r"(พ\.ศ\.\s*\d{4})(\d{1,3})(?=[\s\t]|$)", drop, text)


def read_rows(doc: dict) -> tuple[list[Row], dict]:
    """Body rows of the document in reading order, with page footnote numbers and layout stats."""
    pages = doc["pages"]
    h = (doc.get("page_size") or [595, 842])[1]
    size = body_size(pages)
    small = 0.85 * size
    marks = watermarks(pages)
    out: list[Row] = []
    fns_by_page: dict[int, set[int]] = {}
    for p in pages:
        form = is_form_page(p, small)
        rows = []
        for l in p["lines"]:
            text, removed, first = strip_watermark(stamp_number(clean_text(l["text"])), marks)
            if not text.strip():
                continue
            x = None if first else l["x"]
            rows.append(Row(text, p["page"], x, l["y"], l.get("size") or size, l.get("font") or "", bool(l.get("bold"))))
        last_body = max((r.y for r in rows if r.size >= small), default=-1.0)
        fns: set[int] = set()
        keep = []
        for r in rows:
            t = flat(r.text)
            if r.size < small and (r.y > last_body or form):
                m = re.match(r"^(\d{1,3})\s", t)
                if m:
                    fns.add(int(m.group(1)))
                continue
            segs = [flat(s) for s in r.text.split("\t") if s.strip()]
            if r.y < 0.16 * h and all(RE_GAZ_SEG.match(s) for s in segs):
                continue
            if (r.y < 0.12 * h or r.y > 0.88 * h) and RE_PAGE_NO.match(t):
                continue
            if RE_RULE.match(t) or t.startswith("Powered by TCPDF"):
                continue
            keep.append(r)
        fns_by_page[p["page"]] = fns
        items = [(r.y, 0, [r]) for r in keep]
        for t in p.get("tables", []):
            if form:
                items.append((t["bbox"][1], 1, form_table_rows(t, p["page"])))
            else:
                items.append((t["bbox"][1], 1, [Row(clean_text(l.text), p["page"], 0.0, t["bbox"][1], size, table=True)
                                                for l in table_lines(t, p["page"])]))
        items.sort(key=lambda it: (it[0], it[1]))
        for _, _, rs in items:
            for r in rs:
                if not r.table:
                    r.text = fn_strip(r.text, fns)
                out.append(r)
    xs = Counter(round(r.x) for r in out if not r.table and r.x is not None and r.size >= small)
    left = min((x for x, n in xs.items() if n >= 0.15 * max(xs.values())), default=72) if xs else 72
    gaps = Counter()
    for a, b in zip(out, out[1:]):
        if a.page == b.page and not a.table and not b.table and 0 < b.y - a.y:
            gaps[round(b.y - a.y)] += 1
    lens = sorted(len(flat(r.text)) for r in out if not r.table and r.size >= small)
    stats = {"size": size, "small": small, "scale": size / 16.0, "left": float(left),
             "full": lens[int(0.8 * (len(lens) - 1))] if lens else 80,
             "gap": gaps.most_common(1)[0][0] if gaps else size * 1.3, "fns": fns_by_page,
             "forms": {p["page"] for p in pages if is_form_page(p, small)}}
    return out, stats


def drop_annotations(rows: list[Row], st: dict) -> list[Row]:
    """The OIC consolidated Act lists the regulations issued under a section in a column of its
    own (x between the left margin and the paragraph indent, starting with กฎกระทรวง/ประกาศ/คำสั่ง).
    That is navigation, not the Act's text."""
    left, sc = st["left"], st["scale"]
    heads = Counter(round(r.x) for r in rows if r.x is not None and RE_M.match(flat(r.text)) and r.x > left + 20 * sc)
    if not heads:
        return rows
    indent = heads.most_common(1)[0][0]
    starts = Counter(round(r.x * 2) / 2 for r in rows
                     if r.x is not None and not r.table and left + 3 * sc < r.x < indent - 10 * sc and RE_ANNOT.match(flat(r.text)))
    bands = [x for x, n in starts.items() if n >= 2]
    if sum(starts.values()) < 5:
        return rows
    return [r for r in rows if r.table or r.x is None or not any(abs(r.x - b) <= 2.5 * sc for b in bands)]


# ---------- headings ----------

def m_candidates(m: re.Match) -> list[tuple[tuple, str]]:
    """มาตรา heading -> [((n, slash, suffix), footnote digits)], longest number first."""
    d1, d2, suf, tail = m.group(1), m.group(2), m.group(3), m.group(4)
    if suf:
        return [((int(d1), None, suf), tail)]
    if d2:
        return [((int(d1), int(d2[:k]), None), d2[k:]) for k in range(len(d2), 0, -1)]
    return [((int(d1[:k]), None, None), d1[k:]) for k in range(len(d1), 0, -1)]


def m_follows(prev: tuple | None, num: tuple) -> bool:
    if prev is None:
        return num == (1, None, None)
    n, s, suf = prev
    N, S, SUF = num
    if (N, S, SUF) == (n + 1, None, None):
        return True
    if N == n and SUF is None and S == (s or 0) + 1 and (s is not None or suf is None):
        return True
    if N == n and S is None and SUF is not None and s is None:
        return SUFFIXES.index(SUF) == (SUFFIXES.index(suf) + 1 if suf else 0)
    return False


def m_label(num: tuple) -> tuple[str, str]:
    n, s, suf = num
    key = f"m{n}" + (f"_{s}" if s else "") + (SUFFIX_KEY[suf] if suf else "")
    ref = f"มาตรา {n}" + (f"/{s}" if s else "") + (f" {suf}" if suf else "")
    return key, ref


def detect_mode(rows: list[Row]) -> str:
    c = Counter()
    for r in rows:
        if r.table:
            continue
        t = flat(r.text)
        if RE_M.match(t):
            c["m"] += 1
        if RE_K.match(t):
            c["k"] += 1
        if RE_Q.match(t):
            c["q"] += 1
    if c["m"] >= 3 and c["m"] >= c["k"]:
        return "m"
    if c["k"] >= 2:
        return "k"
    if c["q"] >= 3:
        return "q"
    return "n"


# ---------- parsing ----------

def parse_law(page_doc: dict, implicit_title: str = "") -> tuple[list[Section], list[Clause], list[dict]]:
    """Returns sections, clauses (in order) and rejected heading candidates."""
    rows, st = read_rows(page_doc)
    mode = detect_mode(rows)
    if mode == "m":
        rows = drop_annotations(rows, st)
    left, sc, gap = st["left"], st["scale"], st["gap"]
    head_x = left + 20 * sc
    keep = keep_set(page_doc.get("keep"))
    sections: list[Section] = []
    clauses: list[Clause] = []
    rejected: list[dict] = []
    keys: set[str] = set()
    chain: dict[str, tuple[int, str]] = {}      # "t" ลักษณะ, "c" หมวด, "p" ส่วนที่ -> (number, heading)
    appendix: Section | None = None
    n_app = 0
    sec_title = ""                               # section shown with each clause
    cur: Clause | None = None
    sink = False                                 # current clause is filtered out by keep
    prev_num = None                              # last accepted number (scheme dependent)
    fn_last = 0
    after_section = False                        # a section heading was just opened: a jump in numbering is fine
    note_seen = False
    signing = False                              # inside a signature block
    n_att = 0
    last_form_page = None
    pending: Section | None = None               # section opened, no clause in it yet
    sub_x: float | None = None                   # x of the last N.M heading (scheme n)

    def line_of(r: Row) -> Line:
        return Line(r.text, r.page, r.x if r.x is not None else left, r.size, r.font, r.bold, r.table)

    def new_clause(key: str, ref: str, sec: str, filtered: bool = False) -> None:
        nonlocal cur, sink
        base, i = key, 2
        while key in keys:
            key, i = f"{base}x{i}", i + 1
        keys.add(key)
        cur = Clause(key, ref, sec or implicit_title)
        sink = filtered
        if not filtered:
            clauses.append(cur)

    def add(r: Row) -> None:
        nonlocal cur
        if cur is None and pending is not None:
            # text between a section heading and its first clause
            new_clause(f"{pending.key}_0", pending.title, pending.title, filtered=keep is not None)
        elif cur is None:
            new_clause("h0", "คำปรารภ" if mode in "mk" else "ส่วนนำ", implicit_title, filtered=keep is not None)
        line = line_of(r)
        prev = cur.lines[-1] if cur.lines else None
        if prev is not None and not r.table and not prev.table:
            # a row after a short one starts a new line (the text is justified, so only the last
            # row of a paragraph or an item is short); so does an indented row after a full-width
            # one, and an editorial note "[คำว่า ... แก้ไขเพิ่มเติมโดย ...]" (structure.line_breaks
            # misses these when a paragraph is one row long).
            indented = r.x is not None and r.x > left + 12 * sc
            short = len(flat(prev.text)) < 0.6 * st["full"] and not (prev.bold and r.bold)   # not a wrapped title
            t = flat(r.text)
            line.brk = short or bool(RE_ITEM.match(t) or RE_SIGN.match(t)) or (indented and (prev.x < left + 3 * sc or t.startswith("[")))
        cur.lines.append(line)

    def para_start(j: int) -> bool:
        """rows[j] has more space above it than the lines of a paragraph, or starts a page."""
        prev = rows[j - 1] if j else None
        return prev is None or prev.page != rows[j].page or rows[j].y - prev.y > 1.3 * gap

    def chain_title() -> str:
        parts = []
        for k, word in (("t", "ลักษณะ"), ("c", "หมวด"), ("p", "ส่วนที่")):
            if k in chain:
                parts.append(f"{word} {chain[k][0]} {chain[k][1]}".strip())
        return " / ".join(parts)

    def chain_key() -> str:
        return "".join(f"{k}{chain[k][0]}" for k in ("t", "c", "p") if k in chain)

    def headed(r: Row) -> bool:
        """At a heading position: indented (Acts, notices) or position unknown."""
        return r.x is None or r.x > head_x

    i = 0
    while i < len(rows):
        r = rows[i]
        t = flat(r.text)
        i += 1
        if not t:
            continue

        # attachment on a form page: its own clause
        if r.table and r.page in st["forms"]:
            if last_form_page != r.page:
                n_att += 1
                new_clause(f"att{n_att}", "เอกสารแนบท้าย" + (f" {n_att}" if n_att > 1 else ""), implicit_title)
                last_form_page = r.page
                signing = False
            add(r)
            continue

        if signing:
            if r.table or len(t) > 70 or RE_NOTE.match(t) or RE_SEC.match(t) or RE_M.match(t) or RE_K.match(t):
                signing = False
            else:
                continue

        if not r.table:
            # reason note
            nm = RE_NOTE.match(t)
            if nm and (RE_REASON.search(t) or (i < len(rows) and RE_REASON.search(flat(rows[i].text)))):
                if appendix is None:
                    key, ref, sec = "r0", "หมายเหตุ (เหตุผลในการประกาศใช้)", implicit_title
                else:
                    key, ref, sec = f"a{n_app}_r", f"หมายเหตุ (เหตุผลในการประกาศใช้) {appendix.title}", appendix.title
                new_clause(key, ref, sec)
                note_seen = True
                add(r)
                continue

            # an amending Act after the note of a consolidated Act
            if mode == "m" and note_seen and RE_ACT.match(t):
                prev = rows[i - 2] if i >= 2 else None
                big_gap = prev is None or prev.page != r.page or r.y - prev.y > 1.25 * gap
                if big_gap:
                    head = [r]
                    title = t
                    while not RE_YEAR_END.search(title) and i < len(rows) and len(head) < 3 and not rows[i].table \
                            and not RE_M.match(flat(rows[i].text)) and not RE_NOTE.match(flat(rows[i].text)):
                        head.append(rows[i])
                        title = (title + " " + flat(rows[i].text)).strip()
                        i += 1
                    n_app += 1
                    appendix = Section(f"a{n_app}", title, title, "appendix", [line_of(x) for x in head])
                    sections.append(appendix)
                    sec_title = title
                    prev_num = None
                    after_section = True
                    cur, pending = None, appendix
                    continue

            # sections: ลักษณะ / หมวด / ส่วนที่ / บทเฉพาะกาล
            sm = RE_SEC.match(t)
            if (sm and headed(r) and len(sm.group(3)) <= 80 and not RE_CONT.match(sm.group(3))) or (RE_TRANS.match(t) and headed(r)):
                if sm:
                    word, num, rest = sm.group(1), int(sm.group(2)), sm.group(3).strip()
                    level = "t" if word == "ลักษณะ" else "c" if word.startswith("หมวด") else "p"
                    before = chain.get(level, (0, ""))[0]
                    if not (num == before + 1 or num == 1 or (keep is not None and num > before)):
                        rejected.append({"page": r.page, "text": t[:80], "why": f"{word} {num} หลัง {before}"})
                        add(r)
                        continue
                else:
                    level, num, rest = "tr", 0, ""
                head = [r]
                title = rest
                while i < len(rows) and len(head) < 4 and not rows[i].table:
                    nxt = rows[i]
                    nt = flat(nxt.text)
                    # the title lines are centred; the first one under a bare "หมวด ๑" may be wide
                    if not nt or (title and not headed(nxt)) or len(nt) > 100 or RE_M.match(nt) or RE_K.match(nt) or RE_SEC.match(nt) \
                            or RE_NOTE.match(nt) or RE_TRANS.match(nt):
                        break
                    title = (title + " " + nt).strip()
                    head.append(nxt)
                    i += 1
                if level == "tr":
                    chain = {"tr": (0, "บทเฉพาะกาล")} if "t" not in chain else {"t": chain["t"], "tr": (0, "บทเฉพาะกาล")}
                    key, label, full = chain_key() + "tr", "บทเฉพาะกาล", (chain_title() + " / บทเฉพาะกาล").strip(" /")
                else:
                    if level == "t":
                        chain = {}
                    elif level == "c":
                        chain = {k: v for k, v in chain.items() if k == "t"}
                    else:
                        chain = {k: v for k, v in chain.items() if k in "tc"}
                    chain[level] = (num, title)
                    key, label, full = chain_key(), f"{'ลักษณะ' if level == 't' else 'หมวด' if level == 'c' else 'ส่วนที่'} {num}", chain_title()
                sections.append(Section(key, label, full, "section", [line_of(x) for x in head]))
                sec_title = full
                after_section = True
                cur, pending = None, sections[-1]
                continue

            # numbered clauses
            opened = False
            if mode == "m":
                mm = RE_M.match(t)
                if mm and mm.group(5):
                    cands = m_candidates(mm)
                    pick = None
                    for num, fn in cands:
                        fn_ok = not fn or int(fn) in st["fns"].get(r.page, set()) or fn_last < int(fn) <= fn_last + 20
                        if fn_ok and (m_follows(prev_num, num) or (appendix is not None and prev_num is None)):
                            pick = (num, fn)
                            break
                    if pick is None and headed(r) and not RE_CONT.match(mm.group(5)):
                        num, fn = cands[0]
                        n0 = prev_num[0] if prev_num else 0
                        jump_ok = after_section or keep is not None
                        if num[1] is None and num[2] is None and n0 < num[0] <= n0 + (10**6 if jump_ok else 4):
                            pick = (num, fn)
                    if pick and (headed(r) or (appendix is not None and prev_num is None)):
                        num, fn = pick
                        if fn:
                            fn_last = max(fn_last, int(fn))
                        prev_num = num
                        key, ref = m_label(num)
                        if appendix is not None:
                            key, ref = f"a{n_app}_{key}", f"{ref} แห่ง{appendix.title}"
                        filtered = keep is not None and (num[0] not in keep or appendix is not None)
                        new_clause(key, ref, sec_title)
                        if filtered:
                            clauses.pop()
                            sink = True
                        canon = ref.split(" แห่ง")[0]
                        r.text = canon + " " + mm.group(5)
                        opened = True
                    elif headed(r):
                        rejected.append({"page": r.page, "text": t[:80], "why": f"มาตรา หลัง {m_label(prev_num)[1] if prev_num else 'ต้นเรื่อง'}"})
            elif mode == "k":
                km = RE_K.match(t)
                # a heading is indented; 51/2568 sets its ข้อ ๑ at the margin, after a wider gap
                if km and (headed(r) or (para_start(i - 1) and not km.group(2) and not RE_CONT.match(km.group(3))
                                         and int(km.group(1)) == (prev_num or (0,))[0] + 1)):
                    n, s = int(km.group(1)), int(km.group(2)) if km.group(2) else None
                    pn, ps = prev_num or (0, None)
                    ok = (s is None and n == pn + 1) or (s is not None and n == pn and s == (ps or 0) + 1)
                    if not ok and s is None and pn < n <= pn + 3 and not RE_CONT.match(km.group(3)) and (after_section or n <= pn + 2):
                        ok = True
                    if ok:
                        prev_num = (n, s)
                        new_clause(f"k{n}" + (f"_{s}" if s else ""), f"ข้อ {n}" + (f".{s}" if s else ""), sec_title)
                        opened = True
                    else:
                        rejected.append({"page": r.page, "text": t[:80], "why": f"ข้อ {n}{'.' + str(s) if s else ''} หลังข้อ {pn}{'.' + str(ps) if ps else ''}"})
            elif mode == "q":
                qm = RE_Q.match(t)
                if qm:
                    n = int(qm.group(1))
                    pn = prev_num[0] if prev_num else 0
                    if pn < n <= pn + 3:
                        prev_num = (n, None)
                        new_clause(f"q{n}", f"คำถามข้อ {n}", implicit_title)
                        opened = True
                    else:
                        rejected.append({"page": r.page, "text": t[:80], "why": f"คำถามข้อ {n} หลังข้อ {pn}"})
            else:
                sub, top = RE_N_SUB.match(t), RE_N_TOP.match(t)
                pn, ps = prev_num or (0, None)
                if sub:
                    a, b = int(sub.group(1)), int(sub.group(2))
                    # a number skipped in the source (tariff 11.6 -> 11.8) is fine in the column of the others
                    skip = ps is not None and b == ps + 2 and r.x is not None and sub_x is not None and abs(r.x - sub_x) <= 2 * sc
                    if a == pn and (b == (ps or 0) + 1 or skip):
                        prev_num = (a, b)
                        sub_x = r.x
                        new_clause(f"n{a}_{b}", f"ข้อ {a}.{b}", sec_title)
                        opened = True
                    elif a in (pn, pn + 1):
                        rejected.append({"page": r.page, "text": t[:80], "why": f"{a}.{b} หลังข้อ {pn}.{ps or 0}"})
                elif top and (r.bold or (r.x is not None and r.x <= left + 3 * sc)):
                    n = int(top.group(1))
                    if n == pn + 1 or (r.bold and pn < n <= pn + 2):
                        prev_num = (n, None)
                        title_rows = [r]
                        title = t
                        while i < len(rows) and rows[i].bold and not rows[i].table and len(title_rows) < 3 \
                                and not RE_N_SUB.match(flat(rows[i].text)) and not RE_N_TOP.match(flat(rows[i].text)):
                            title_rows.append(rows[i])
                            title = title + " " + flat(rows[i].text)
                            i += 1
                        sec = Section(f"n{n}", f"ข้อ {n}", title, "section", [line_of(x) for x in title_rows])
                        sections.append(sec)
                        sec_title = title
                        new_clause(f"n{n}", f"ข้อ {n}", sec_title)
                        for x in title_rows:
                            add(x)
                        after_section = False
                        continue
                    rejected.append({"page": r.page, "text": t[:80], "why": f"ข้อ {n} หลังข้อ {pn}"})
            if opened:
                after_section = False
                pending = None
                add(r)
                continue

            if cur is not None and not sink and RE_SIGN.match(t) and any(c.key != "h0" for c in clauses):
                add(r)
                signing = True
                continue

        if sink:
            continue
        add(r)

    clauses = [c for c in clauses if any(l.text.strip() for l in c.lines)]
    # a preamble that is only the document title says nothing the title does not
    if clauses and clauses[0].key == "h0" and sum(len(flat(l.text)) for l in clauses[0].lines) < 80:
        clauses = clauses[1:]
    if keep is not None:
        used = {c.sec for c in clauses}
        sections = [s for s in sections if s.title in used]
    return sections, clauses, rejected
