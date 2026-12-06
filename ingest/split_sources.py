"""Cut the pages a document needs out of a downloaded official PDF, into doc/.

    python -I ingest/split_sources.py                                # every document in sources.json with an "origin"
    python -I ingest/split_sources.py --sources other_sources.json        # another registry with the same layout
    python -I ingest/split_sources.py --check                        # only verify hashes and page ranges

A registrar order such as 46/2567 is one 447-page PDF that holds several policy forms and the tariff.
A document entry names the part it uses:

    "origin": {"url": "https://oiceservice.oic.or.th/...pdf",
               "local": "external/motor-insurance/oic-order-46-2567/source.pdf",   # relative to source_dir
               "sha256": "0e1c...", "pages": "22-28,31"}

The full PDF lives under doc/external/ (downloaded by fetch_sources.py, not committed). This script checks
its sha256, so a re-issued file with the same URL is noticed, and writes only the listed pages (1-based,
inclusive) to the document's "file". The cut PDFs are committed, so a fresh clone can run extract.py
without downloading anything. The PDFs are opened with PyMuPDF only to copy pages; nothing in them runs.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
from pathlib import Path

import fitz  # PyMuPDF

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent


def page_list(spec: str, count: int) -> list[int]:
    """'22-28,31' -> [21, ..., 27, 30] (0-based), checked against the page count."""
    out: list[int] = []
    for part in spec.replace(" ", "").split(","):
        a, _, b = part.partition("-")
        lo, hi = int(a), int(b or a)
        if not (1 <= lo <= hi <= count):
            raise ValueError(f"page range {part} outside 1-{count}")
        out.extend(range(lo - 1, hi))
    if len(set(out)) != len(out):
        raise ValueError(f"page range {spec} lists a page twice")
    return out


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--sources", default=str(HERE / "sources.json"))
    ap.add_argument("--check", action="store_true", help="verify only, write nothing")
    a = ap.parse_args()
    sys.stdout.reconfigure(encoding="utf-8")
    cfg = json.loads(Path(a.sources).read_text(encoding="utf-8"))
    src_dir = ROOT / cfg["source_dir"]
    bad = 0
    for d in cfg["documents"]:
        o = d.get("origin")
        if not o or not o.get("pages"):
            continue
        full = src_dir / o["local"]
        if not full.exists():
            print(f"ข้าม {d['id']}: ไม่มี {full.relative_to(ROOT)} (ดึงด้วย ingest/fetch_sources.py ก่อน)")
            continue
        got = sha256(full)
        if o.get("sha256") and got != o["sha256"]:
            print(f"พลาด {d['id']}: sha256 ของ {full.name} ไม่ตรงกับที่บันทึกไว้ ไฟล์ต้นทางอาจถูกเปลี่ยน ให้ตรวจก่อน")
            bad += 1
            continue
        src = fitz.open(full)
        try:
            pages = page_list(o["pages"], src.page_count)
        except ValueError as e:
            print(f"พลาด {d['id']}: {e}")
            bad += 1
            continue
        dest = src_dir / d["file"]
        if a.check:
            print(f"ok   {d['id']}: {len(pages)} หน้าจาก {full.name} -> {dest.relative_to(ROOT)}")
            continue
        out = fitz.open()
        for p in pages:
            out.insert_pdf(src, from_page=p, to_page=p)
        dest.parent.mkdir(parents=True, exist_ok=True)
        out.save(dest, garbage=4, deflate=True)
        print(f"เขียน {dest.relative_to(ROOT)}: {len(pages)} หน้า ({dest.stat().st_size // 1024} KB) จากหน้า {o['pages']}")
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
