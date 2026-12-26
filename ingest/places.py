"""Where each clause sits on its PDF page, so the page can open the original and outline it (public/js/pdfview.js).

    python -I ingest/places.py            writes public/js/places.js, about 20 seconds; run it after build_data.py
    python -I ingest/places.py --report   also says, per document, how well the outlines fit

For each clause: the printed lines that hold its text, joined into one box per stretch, with each edge moved into the gap
between two printed lines. A clause that cannot be placed is left out, and the reader then says so instead of guessing.
eval/eval_places.mjs checks the result, and that it still belongs to the current data.js and PDFs.
"""
import difflib
import hashlib
import json
import re
import sys
from collections import namedtuple
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import fitz
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
PAGES = ROOT / "out" / "build" / "pages"
DATA_JS = ROOT / "public" / "js" / "data.js"
OUT = ROOT / "public" / "js" / "places.js"
SOURCES = json.loads((ROOT / "ingest" / "sources.json").read_text(encoding="utf-8"))

ZOOM = 3            # pixels per PDF point when a page is read as a picture
MIN_COVER = 0.7     # a box that holds less of the clause than this is not shown

# the same letters whatever the font did to them: Thai digits as Arabic, no tone marks or upper and lower vowels (they come
# out in different orders), no spaces, and without the watermark of the law library
DIGITS = str.maketrans("๐๑๒๓๔๕๖๗๘๙", "0123456789")
MARKS = "\u0e31\u0e34-\u0e3a\u0e47-\u0e4e"
WATERMARK = re.sub(f"[{MARKS}]", "", "สำนักงานคณะกรรมการกฤษฎีกา".replace("ำ", "า"))


def norm(s):
    s = (s or "").translate(DIGITS).replace("ำ", "า")
    return re.sub(rf"[\s|\u200b{MARKS}\uf700-\uf71f]+", "", s).replace(WATERMARK, "")


Line = namedtuple("Line", "page x0 top x1 bottom text")
Table = namedtuple("Table", "page x0 top x1 bottom")


# ---------- the page as a picture ----------
class Ink:
    """Where a page is printed on, so an outline runs between the lines instead of through them."""

    def __init__(self, page):
        p = page.get_pixmap(matrix=fitz.Matrix(ZOOM, ZOOM), colorspace=fitz.csGRAY, alpha=False)
        a = np.frombuffer(p.samples, np.uint8).reshape(p.height, p.stride)[:, : p.width].astype(np.int16)
        # a letter is a sudden change of tone; a coloured panel is not
        self.along = np.zeros(a.shape, bool)
        self.along[:, 1:] = np.abs(np.diff(a, axis=1)) > 60
        self.down = np.zeros(a.shape, bool)
        self.down[1:, :] = np.abs(np.diff(a, axis=0)) > 60
        # the vertical lines of a table cross every row, so they do not count
        k = 3 * ZOOM
        c = np.cumsum(np.pad(self.along, ((k + 1, k), (0, 0))), axis=0)
        self.rule = (c[2 * k + 1:] - c[: -2 * k - 1])[: a.shape[0]] >= 2 * k - 1

    def row(self, y, x0, x1):
        """how much print a horizontal edge at y would touch"""
        y = max(1, min(self.along.shape[0] - 2, int(round(y * ZOOM))))
        q = slice(max(0, int(x0 * ZOOM)), int(x1 * ZOOM))
        return int((self.along[y - 1: y + 2, q] & ~self.rule[y - 1: y + 2, q]).any(axis=0).sum())

    def col(self, x, y0, y1):
        """how much print a vertical edge at x would touch"""
        x = max(1, min(self.down.shape[1] - 2, int(round(x * ZOOM))))
        return int(self.down[int(y0 * ZOOM) + 4: int(y1 * ZOOM) - 4, x - 1: x + 2].any(axis=1).sum())

    def gap(self, lo, hi, x0, x1, want):
        """the middle of the widest empty stretch between lo and hi; without one, the emptiest row nearest to want"""
        if hi <= lo:
            return want
        ys = np.arange(lo, hi + 0.01, 1 / ZOOM)
        n = np.array([self.row(y, x0, x1) for y in ys])
        least, best, start = n.min(), None, None
        for i in range(len(ys) + 1):
            if i < len(ys) and n[i] == least:
                start = i if start is None else start
            elif start is not None:
                a, b = ys[start], ys[i - 1]
                mid = min(max(want, a + 1.5), b - 1.5) if b - a > 3 else (a + b) / 2
                key = (min(i - start, 3 * ZOOM), -abs(mid - want))
                if best is None or key > best[0]:
                    best = (key, mid)
                start = None
        return float(best[1])

    def right(self, x0, y0, y1, most):
        """where the print of these rows ends, going right from x0; a wide empty stretch ends the column"""
        q = slice(int(y0 * ZOOM) + 3, max(int(y0 * ZOOM) + 4, int(y1 * ZOOM) - 3))
        on = np.flatnonzero((self.along[q] & ~self.rule[q]).any(axis=0))
        on = on[(on >= x0 * ZOOM) & (on <= most * ZOOM)]
        if not len(on):
            return x0
        cut = np.flatnonzero(np.diff(on) > 42 * ZOOM)
        return float((on[cut[0]] if len(cut) else on[-1]) / ZOOM)

    def side(self, lo, hi, want, y0, y1):
        """the x between lo and hi that touches the least print, nearest to want"""
        return float(min((self.col(x, y0, y1), abs(x - want), x) for x in np.arange(lo, hi + 0.01, 0.5))[2])


# ---------- which printed lines belong to a clause ----------
def find(line, text):
    """(start, end) of a printed line in the clause, or None. A line may end inside the clause or start before it."""
    if not line:
        return None
    p = text.find(line)
    if p >= 0 and len(line) >= 3:
        return p, p + len(line)
    if len(line) < 10:
        return None
    m = difflib.SequenceMatcher(None, line, text, False).find_longest_match(0, len(line), 0, len(text))
    return (m.b, m.b + m.size) if m.size >= max(8, 0.55 * len(line)) else None


def new_share(span, got):
    return len(set(range(*span)) - got) / max(1, span[1] - span[0])


def stretch(lines, hits, tables, text):
    """The run of lines that covers most of the clause in reading order: ({line: (start, end)}, first, last)."""
    best = (0, 0, -1, {})
    for s in range(len(lines)):
        if not hits[s]:
            continue
        got, own, miss = set(range(*hits[s])), {s: hits[s]}, 0
        top = (len(got), s, dict(own))
        for q in range(s + 1, len(lines)):
            hit, words = hits[q], lines[q].text
            if hit and new_share(hit, got) < 0.5:   # these words were already met: look for them further on in the clause
                p = text.find(words, hit[0] + 1)
                while p >= 0 and new_share((p, p + len(words)), got) < 0.5:
                    p = text.find(words, p + 1)
                hit = (p, p + len(words)) if p >= 0 else None
            if hit:
                got |= set(range(*hit))
                own[q], miss = hit, 0
                top = (len(got), q, dict(own))
                continue
            miss += 1
            # at most two lines in a row that are not its own, or six inside one of its tables
            in_table = any(b.page == lines[q].page and b.top - 4 <= lines[q].bottom <= b.bottom + 8 for b in tables)
            if miss > (6 if in_table else 2):
                break
        if top[0] > best[0] + 2:
            best = (top[0], s, top[1], top[2])
    return best[3], best[1], best[2]


def lines_of(clause, lines, tables, text):
    """(indexes of the lines that belong to the clause, share of its text they hold)"""
    hits = [find(l.text, text) for l in lines]
    own, first, last = stretch(lines, hits, tables, text)
    if last < 0 and not tables:
        return [], 0
    use, cov = list(range(first, last + 1)), set()

    # a title above the clause can repeat its words: a first or last line that adds nothing is not part of it
    def spare(i):
        if i not in own:
            return True
        a, b = own[i]
        rest = {x for j, (p, q) in own.items() if j != i and j in use for x in range(p, q)}
        return len(set(range(a, b)) - rest) <= 0.25 * (b - a)

    while len(use) > 1 and spare(use[0]):
        use.pop(0)
    while len(use) > 1 and spare(use[-1]):
        use.pop()
    # a short last line ("ต่อครั้ง") is too short to look for, but the clause ends with it
    while use and use[-1] + 1 < len(lines) and lines[use[-1] + 1].text and text.endswith(lines[use[-1] + 1].text) \
            and not text.endswith(lines[use[-1]].text):
        use.append(use[-1] + 1)
        cov |= set(range(len(text) - len(lines[use[-1]].text), len(text)))
    for i in use:
        if hits[i]:
            cov |= set(range(*hits[i]))
    # "มาตรา 20" often stands alone on the line above the text
    number = re.sub(r"\D", "", (re.findall(r"\d+", clause["ref"]) or [""])[-1])
    if use and use[0] > 0 and number and re.fullmatch(rf"(?:มาตรา|ข้อ){number}\.?", lines[use[0] - 1].text):
        use.insert(0, use[0] - 1)
    if tables:
        for cell in filter(None, map(norm, re.split(r"[|\n]", clause["text"]))):
            p = text.find(cell)
            if p >= 0:
                cov |= set(range(p, p + len(cell)))
    return use, len(cov) / len(text)


# ---------- the box around them ----------
def fit(run, page, ink, tables, width):
    """Move each edge of a box into the gap next to the clause. run = [page, x0, top, x1, bottom]"""
    _, x0, top, x1, bottom = run
    printed = [l for l in page["lines"] if norm(l["text"])]
    mine = [l for l in printed if top - 1 <= l["y"] - l["size"] * 0.32 <= bottom + 1]
    here = [b for b in tables if b.page == run[0]]
    if mine:
        a, z = min(mine, key=lambda l: l["y"]), max(mine, key=lambda l: l["y"])
        above = [l["y"] for l in printed if l["y"] < a["y"] - a["size"] * 0.5]
        below = [l["y"] - l["size"] * 0.62 for l in printed if l["y"] > z["y"] + z["size"] * 0.5]
        # an edge that is the edge of a table stays where the table ends
        if not any(b.top < a["y"] - a["size"] and b.top >= top - 2 for b in here):
            lo = max(a["y"] - a["size"] * 1.75, max(above) + 1 if above else 0)
            top = ink.gap(lo, a["y"] - a["size"] * 0.62, x0, x1, a["y"] - a["size"] * 1.12)
        if not any(b.bottom > z["y"] + z["size"] * 0.4 and b.bottom <= bottom + 2 for b in here):
            hi = min(z["y"] + z["size"] * 1.1, min(below) if below else 1e9)
            bottom = ink.gap(z["y"] + z["size"] * 0.04, hi, x0, x1, z["y"] + z["size"] * 0.42)
    x0 = ink.side(max(1, x0 - 9), x0 - 2, x0 - 4, top, bottom)
    end = max(ink.right(x0, top, bottom, width - 4), x1 - 2 if here else 0)
    want = max(end + 4, x1 + 2 if ink.right(x0, top, bottom, x1 + 30) <= x1 + 2 else 0)
    x1 = ink.side(min(width - 2, max(end + 1.5, want - 3)), min(width - 1, want + 5), min(width - 1, want), top, bottom)
    return [run[0], x0, top, x1, bottom]


def boxes(use, lines, tables):
    """one box per stretch of lines that follow each other on a page"""
    runs = []
    for b in sorted([list(lines[i][:5]) for i in use] + [list(b) for b in tables], key=lambda b: (b[0], b[2])):
        r = runs[-1] if runs else None
        if r and b[0] == r[0] and b[2] - r[4] < 16:
            runs[-1] = [r[0], min(r[1], b[1]), r[2], max(r[3], b[3]), max(r[4], b[4])]
        else:
            runs.append(b)
    return runs


# ---------- one document ----------
def place(key):
    src = next(d for d in SOURCES["documents"] if d["key"] == key)
    path = ROOT / SOURCES["source_dir"] / src["file"]
    pdf, data = fitz.open(path), read_data()
    pages = {p["page"]: p for p in json.loads((PAGES / f"{src['id']}.json").read_text(encoding="utf-8"))["pages"]}

    printed, rows = {}, {}
    for i, p in enumerate(pdf):   # the number printed at the foot of the page is not always the number of the page
        foot = [w[4] for w in p.get_text("words") if w[1] > p.rect.height * 0.88 and re.fullmatch(r"\d{1,3}", w[4])]
        if foot:
            printed[i + 1] = int(foot[0])
    for n, p in pages.items():   # the rows of each table, so the row an answer used can be marked
        if p.get("tables"):
            rows[n] = [[round(v, 1) for v in r.bbox] + [norm("".join(x or "" for x in cells))]
                       for t in pdf[n - 1].find_tables().tables for r, cells in zip(t.rows, t.extract())]

    out, fits, ink = {}, [], {}
    for cid, c in data["clauses"].items():
        span, text = [int(x) for x in re.findall(r"\d+", str(c["page"]))], norm(c["text"])
        if c["doc"] != key or not span or not text:
            continue
        lines, tables, table_rows = [], [], []
        for n in range(span[0], span[-1] + 1):
            p = pages.get(n)
            if not p:
                continue
            width, ls = pdf[n - 1].rect.width, p.get("lines", [])
            left = min([l["x"] for l in ls] or [20])
            for t in p.get("tables", []):
                cells = [norm(str(x)) for r in t["rows"] for x in r if x and norm(str(x))]
                if cells and sum(len(x) for x in cells if x in text) > 0.6 * sum(map(len, cells)):
                    tables.append(Table(n, *t["bbox"][:4]))
                    table_rows += [[n] + r for r in rows.get(n, [])]
            lines += [Line(n, l["x"], l["y"] - l["size"] * 1.02, width - left + 2, l["y"] + l["size"] * 0.38, norm(l["text"]))
                      for l in ls if norm(l["text"])]
        use, share = lines_of(c, lines, tables, text)
        if share < MIN_COVER:
            continue
        runs = []
        for r in boxes(use, lines, tables):
            ink.setdefault(r[0], None)
            ink[r[0]] = ink[r[0]] or Ink(pdf[r[0] - 1])
            runs.append(fit(r, pages[r[0]], ink[r[0]], tables, pdf[r[0] - 1].rect.width))
        out[cid] = {"b": [[r[0]] + [round(v, 1) for v in r[1:]] for r in runs], **({"r": table_rows} if table_rows else {})}
        for r in runs:
            edge = max(ink[r[0]].row(r[2], r[1] + 1, r[3] - 1), ink[r[0]].row(r[4], r[1] + 1, r[3] - 1))
            fits.append((cid, share, edge))
    size = pdf[0].rect
    info = {"url": src["file"], "w": round(size.width, 1), "h": round(size.height, 1), "n": len(pdf), "printed": printed,
            "sha": hashlib.sha256(path.read_bytes()).hexdigest()[:16]}
    return key, info, out, fits


def read_data():
    text = DATA_JS.read_text(encoding="utf-8")
    return json.JSONDecoder().raw_decode(text[text.index("{"):])[0]


def signature(clauses):
    """which data.js the places were made from; eval/eval_places.mjs works out the same"""
    return hashlib.sha256("\n".join(f"{k}\t{c['page']}\t{c['text']}" for k, c in clauses.items()).encode()).hexdigest()[:16]


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    data = read_data()
    if not PAGES.exists():
        sys.exit("ไม่พบ out/build/pages ให้รัน python -I ingest/extract.py ก่อน")
    docs, clauses, fits = {}, {}, {}
    # the documents with the most pages first, so no process is left with a long one at the end
    order = sorted(data["docs"], key=lambda k: k not in ("T1", "T5", "EV1", "TRF", "LCMI", "CLM"))
    with ProcessPoolExecutor(4) as pool:
        for key, info, out, fit_ in pool.map(place, order):
            docs[key], fits[key] = info, fit_
            clauses.update(out)
    places = {"from": signature(data["clauses"]), "docs": {k: docs[k] for k in data["docs"]}, "clauses": clauses}
    OUT.write_text("const PLACES = " + json.dumps(places, ensure_ascii=False, separators=(",", ":")) + ";\n",
                   encoding="utf-8", newline="\n")
    total, touch = sum(map(len, fits.values())), sum(1 for v in fits.values() for x in v if x[2])
    print(f"วางตำแหน่งได้ {len(clauses)}/{len(data['clauses'])} ข้อ รวม {total} กรอบ ขอบบนหรือล่างแตะตัวพิมพ์ {touch} กรอบ")
    print(f"เขียน {OUT.relative_to(ROOT)} ({OUT.stat().st_size // 1024} KB)")
    if "--report" in sys.argv:
        for key, v in fits.items():
            n = sum(1 for c in data["clauses"].values() if c["doc"] == key)
            got = {x[0]: x[1] for x in v}
            print(f"{key:6} {len(got):4}/{n:<4} ข้อ ข้อความอยู่ในกรอบ {sum(got.values()) / max(1, len(got)):.1%} "
                  f"ขอบแตะตัวพิมพ์ {sum(1 for x in v if x[2])}")


if __name__ == "__main__":
    main()
