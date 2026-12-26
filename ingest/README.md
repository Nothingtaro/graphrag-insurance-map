# ingest: from policy PDFs to `public/js/data.js`

The data pipeline behind the app. It turns the policy wordings in [`doc/`](../doc) into the knowledge graph and clause index that the web app loads.
The tests are in [`eval/`](../eval/README.md), and the scripts that write reports are in `tools/`.

| Phase | What it does |
|---|---|
| **1. Extract** | Read the PDFs, repair corrupted Thai text, recover tables, and measure quality |
| **2. Build** | Split pages into sections, clauses and chunks, attach the hand-reviewed coverage graph, and write `public/js/data.js` |

## Usage

Use Python 3.11+ in a fresh virtual environment. The versions in `requirements.txt` are pinned on purpose:
PyMuPDF 2.x extracts some Thai lines differently, and `build_data.py` then refuses to build because quoted phrases no longer match.

```bash
pip install -r ingest/requirements.txt       # pymupdf, pythainlp, numpy (pinned)
python -I ingest/split_sources.py            # only after downloading a registrar order again: cut the pages each
                                             #   document uses into doc/oic/ (the cut PDFs are committed; --check verifies)
python -I ingest/extract.py                  # phase 1: every document in sources.json (or --only ev-t1-2568)
python -I ingest/quality.py                  # quality report, written to out/build/quality.md
python -I ingest/build_data.py               # phase 2: writes public/js/data.js and out/build/structure.md (--check = validate only)
                                             #   also runs check_bm25.mjs --verify (requires node)
python -I ingest/places.py                   # after build_data.py: writes public/js/places.js, about 20 seconds (--report: fit per document)
node eval/check_bm25.mjs                   # what full-text search (the app's own BM25) finds for the example questions
python -I -m unittest discover -s ingest/tests -v
```

Everything under `out/` is generated and is not committed. `npm test` runs every free check at once.

## Files

| File | Purpose |
|---|---|
| `sources.json` | Document registry: id, in-app key (such as `T1` or `EV1`), clause-id prefix, file name, product, type. Documents cut from a registrar order also carry `issuer`, `effective`, and `origin` (URL, sha256, page range); corpus-only documents carry `with`, the documents whose questions also search them |
| `split_sources.py` | Cuts the pages a document uses out of a downloaded registrar order (46/2567 is one 447-page PDF), after checking its sha256 |
| `thai_fix.py` | Glyph-level Thai text repair (no I/O, unit-testable) |
| `extract.py` | Reads the text, tables and layout of each PDF page |
| `quality.py` | Before/after repair metrics and a manual review list |
| `tests/` | Unit tests built from real samples in the files |
| `structure.py` | Phase 2: splits page text into sections, clauses and chunks (no I/O, unit-testable) |
| `structure_law.py` | Phase 2 for laws, regulations, registrar orders and OIC guides (`"layout": "law"` in sources.json): มาตรา / ข้อ / N. numbering, Thai digits and presentation forms, footnotes and signature blocks; same chunk ids as `structure.py` |
| `knowledge/graph.py` | Phase 2: the hand-reviewed graph layer: plans, coverages, grants, conditions/exclusions, clause descriptions, example questions |
| `knowledge/graph_ext.py` | Phase B nodes: events, factors, definitions, deadlines, recovery, and Compulsory Motor Insurance as a plan (`interp` = needs confirmation) |
| `knowledge/interp_review.py` | Review status of each interpretive reading |
| `knowledge/vehicles.py` | Car brands and models sold in Thailand with their powertrain (BEV, PHEV, EREV, HEV, ICE or ambiguous), so `route.js` can choose EV or standard wordings. `python -I -X utf8 ingest/knowledge/vehicles.py` runs a self-check |
| `build_data.py` | Phase 2: merges both layers, validates every reference, and writes `public/js/data.js` |
| `places.py` | Finds where each clause is printed on its PDF page and writes the outlines the page draws there. Edges are moved into the gap between two printed lines, so an outline does not cross the text. A clause that cannot be placed is left out, and the page says so |
| `knowledge/rules.py` | C1: evaluable conditions (`when` / `effect`) on condition templates, and the facts they test; `partial` marks a rule that covers only some of the cases its exclusion lists; validated by the build |

### Outputs (`out/build/`, generated)

| File | Contents |
|---|---|
| `out/build/pages/<id>.json` | Machine-readable: `pages[].text`, `pages[].tables[].rows`, `pages[].lines[]` (x, y, font, bold) |
| `out/build/pages/<id>.md` | Human-readable, to compare against the PDF |
| `out/build/quality.md` | Quality table, review list, and counts of each repair type |
| `out/build/structure.md` | Section/clause split per document, to compare against the PDF |

## Phase 1: problems found in the source files, and the fixes

**2025 edition (made in InDesign with the DB Thai font):** tone marks and upper/lower vowels are drawn twice at the same position, with glyphs that have no Unicode mapping or a wrong one (`� Æ Ç Ã Ä Ê Ë`, `³` after sara am, zero-width `n`/`h`) layered on top.
Raw text therefore comes out as `ภายใต้้การคุ้้�มครอง เงื่่Æอนไข`. Checking every case showed that the stray glyphs are always added on top of a real tone mark and never replace a missing character, so they can be removed without losing information.

**2020 edition (made in Word):** sara am is stored as "zero-width space + า" (`ท า`, `ต ่า`). It is fixed by looking at glyph widths, so real spaces are not affected.
No 2020 file is in the corpus any more, but the fix stays for any 2020 wording added later.

**OIC registrar orders (46/2567, 51/2568; TH SarabunPSK):** in the bold face, พ has no Unicode mapping and comes out as a space,
so `ทุพพลภาพ` reads `ทุ  ลภา `. The lost พ keeps its own advance width (0.482 em against 0.226 em for a real space), so `thai_fix.lost_pho`
restores it from the width, only for bold TH SarabunPSK. Each char carries its span's font and size for this check.

**Tables:** PyMuPDF's table text extraction orders characters along the x axis, which detaches tone marks (`สญหาย ุ`).
So `find_tables()` is used only to find cell boundaries, and the cell text is extracted in stream order instead.
Cells holding a multi-column list without separating lines (the customer service centre directory) are kept as tab-separated rows.

**Other:** headers, footers and page numbers repeated on every page are removed (kept in `pages[].dropped`),
and lines on the same baseline are merged into one tab-separated row (e.g. `“บริษัท”	หมายถึง	...`).

### Results

See `out/build/quality.md` for the latest figures. At the time of writing:

- Dictionary coverage, 2025 edition: from about 76% to about 99.6%
- Dictionary coverage, 46/2567 forms (Type 4, Type 4 with CMI, CMI, endorsements): about 99.3 to 99.7% before the repair, about 99.7 to 99.9% after
- Stray glyphs and malformed vowel/tone clusters: 0 in every file
- 21 tables recovered (premium refund rates, EV battery compensation, service centre directory)

### Known limitations

- Typos in the source are not auto-corrected but listed for review in `quality.md` (currently one: `ผูเอาประกันภัย`, Type 5, page 12). Doubled vowels in the source (`ซึี่ง`) are fixed automatically and counted in the report.
- Some phone numbers in the service centre directory carry a range suffix (`0 2910 0710 9` probably means 0710-9); the source stores this as a space.
- Tables without ruling lines (e.g. the no-claim discount steps) remain tab-separated text lines; phase 2 converts them into structure.

## Phase 2: sections, clauses and the graph

**Structure (`structure.py`):** section and endorsement headings are detected from the font (DB Sathorn ≥ 14 pt in the 2025 edition, bold in the OIC forms).
The OIC forms name their coverage sections (`หมวดการคุ้มครองความรับผิดต่อทรัพย์สินบุคคลภายนอก` is `pd`, `ผู้ประสบภัยจากรถ` is `v`) and open each
endorsement with a header table (`รหัสบริษัท ... ร.ย.04`); the parser turns that table into the endorsement heading and drops the blank form rows.
Multi-line headings are merged, and endorsement codes become ids (`ร.ย.ภ.10` becomes `rp10`, `ร.ย.ฟ.01` becomes `ryf01`).
A clause (`ข้อ N.`) or sub-clause (`N.M`) only counts as a heading if its number follows the previous one,
so a line such as `ข้อ 3.1.5 มาใช้บังคับโดยอนุโลม` (a cross-reference that happens to start a new line) is not split off as a new clause.
Lines that look like headings but skip the numbering are reported in `out/build/structure.md` for review (currently 0).
Tables are inserted at their vertical position as `|`-separated rows, and the service centre directory pages at the back are dropped.

**Text joining:** Thai has no spaces between words, so wrapped lines are joined without a space. A new line is started only for
a new paragraph (a line indented further than the next), a list item (`(ก)`, `(1)`, `1.1.1`) indented past the clause's left margin, a table row, a definition, or after a bold clause title.
That way `(ข) และ (ค)` wrapping onto a new line at the left margin stays part of the same sentence.
Two-column definition tables (`term<tab>หมายถึง<tab>meaning`, where both the term and the meaning may wrap within their column)
are merged into one definition per line, including cases where phase 1 produced `ห<tab>มายถึง`.

**Chunks:** clauses longer than about 800 characters are split into parts (`_p1`, `_p2` and so on, cited as "part k/n"), cutting at the start of a paragraph, list item or definition,
and never separating a table from its heading. If a single paragraph is too long, it is cut at the space before a connective (such as ทั้งนี้, ในกรณี, หาก, เว้นแต่)
rather than mid-sentence.

**Graph (`knowledge/graph.py`):** every relationship has been checked against the 2025 wording. Clauses are cited by clause id (`t1_s4_4`),
or `id@phrase` to point at the part containing that phrase (e.g. the battery table in `ev1_s4_2_2`). `build_data.py` refuses to write output if
any reference cannot be found, a highlight phrase is not in the text, an example question's path is not actually connected,
or a "not covered" cell has no stated reason. So when a new edition renumbers clauses or changes wording, the build stops with an error.

Changes from the 2020 graph: Section 2 exclusions moved from 7.x to 8.x and special conditions from clause 8 to clause 9;
Section 4's use exclusion moved to clause 10; the drunk-driving exclusion in ร.ย.ภ.10 became 10.3; Type 2 gained the third-party drunk-driving exclusion like the other plans;
and three EV plans were added (battery paid by age: 100%, minus 10% a year down to 50%; the wall charger is excluded but the portable charging cable is included).

### What the graph contains

- **Coverage:** 8 topics × 10 plans (`grants`). Each cell has its conditions, exclusions, deductibles and entitlements (`kind: "ben"`),
  for example a 500,000 THB/person minimum, loss of use of 500/700/1,000 THB/day, the insurer defending the case, advance payment when the car's software fails,
  full sum insured for a total loss (≥ 70%), towing capped at 20%, a 30-day choice to take back or give up a recovered stolen car, and the benefits of ร.ย.01 to 03 clause by clause.
- **General policy terms** (`topics` × `terms`): 12 topics not tied to any one coverage: premium payment, claim notice,
  wrongful claim denial (15% interest), arbitration, no-claim discount, claims-history surcharge, rating factors, other discounts, vehicle transfer/sale,
  cancellation and refund, fraud, and general exclusions. Each plan has its own summary; Type 4 words some topics differently (its own transfer clause, a 50% top no-claim step).
  `rating` and `discount` cite the 46/2567 tariff (`TRF`) and exist only for the plans it goes with (Types 1 to 5). `absent` says so for EV and CMI,
  and `cite` lets all their clauses through when no plan is named. The same plans' `pay` adds the tariff's ban on instalments, `malus` adds the driver's
  return to level 1 after an at-fault accident, and Type 4's `ncb` and `malus` quote the tariff's split by use (40% personal, 50% other) next to the form's 50%.
  `lint_graph.mjs` lets a term cite a document that goes with the plan's wording.
- **Example questions**, each with a `bm25` expectation of what full-text search should find (as described in `textOnly`). `build_data.py` checks these on every build.

**Type 4, CMI and the 46/2567 endorsements:** the 2020 Type 4, Type 4 Protection and CMI files were replaced by the official forms attached to
registrar order 46/2567 (in force for every car from 1 January 2026), cut from the order with `split_sources.py`. Against 2020, Type 4 gained
clause 7 (advance payment when the car's software fails), so old clauses 7 to 16 are now 8 to 17, plus 8.3 (cyber breach), 18 (no-claim discount,
20/30/40/50%) and 19 (claims-history surcharge). That is why the separate Type 4 Protection plan is gone: the official form now has what set it apart.
The CMI wording is unchanged apart from spelling, with the advance-payment endorsement added.
Documents that no plan uses are corpus-only (`meta.corpus_only`): `T4C`, Type 4 with CMI in one policy, which repeats both texts word for word
and so is searched only when a question names no plan (`"with": []`); `END`, the endorsements the insurer copies lack (ร.ย.04 to 29, ร.ย.31,
hazardous goods, flood, natural disaster, alcohol-free), searched alongside Types 1, 2, 3 and 5; and twelve laws, regulations, registrar orders and OIC guides
(the CMI Act and its ministerial regulations and orders go with `CMI`, the 46/2567 tariff with the standard plans, the rest with every plan).
`search.js` puts their hits after the plan's own top 5, at most 3 of them (`sharedMax`, `sharedFloor`). Ranked together, short law sections pushed the policy clauses out.
Registrar order 51/2568 is also in the graph: the CMI cap (`cmi_cap`: 504,000 baht a person, 20 million an accident) and a TPBI floor note on the bodily-injury cell of
Types 1, 2, 3, 5 and EV (`tpbi_floor_*`: 500,000 baht a person, 20 million an accident from 1 January 2026, replacing the 10 million in the 46/2567 tariff).
`graph_ext.LAW_DEADLINES` adds deadlines set by law or the regulator (suing the insurer, tort, initial damages, claim payment, CMI policy period).

**Out-of-scope questions** (`graph_ext.OUT_OF_SCOPE`, which becomes `DATA.out_of_scope`): other insurance types, premium prices, choosing an insurer or garage, and contact numbers or claim status.
A price question that also names a tariff topic (`rating`, `discount`) is partial: Claude gives the rule and the percentages, and says the price in baht is not in the data.
The contact reply lists only the channels in `graph_ext.CONTACTS`, each checked against the organisation's own publication, whose URLs are listed with the entry. `build_data.py` refuses a contact without sources. `ignore_topics` keeps "เบอร์แจ้งเคลม" a contact question even though it names the claim topic, and the router reads "ไซเบอร์" as "cyber" before matching so it does not look like "เบอร์".
If the whole question is out of scope, the app replies with a standard message without calling Claude. If only part is, Claude answers the motor insurance part and says the rest is not in the data.

```bash
node tools/gap_report.mjs           # clauses no node cites yet, written to out/reports/gap_report.md (run on every build)
node tools/gap_report.mjs --doc T1  # gaps for one document
```

### Known limitations

- Types 1, 2, 3, 5 and the EV wordings are an insurer's published copies, not the OIC forms. A diff against 46/2567 and 47/2566
  found Type 3 identical in substance; Types 1, 2 and 5 say "ผู้ผลิตรถยนต์ไฟฟ้า" in a recovery clause
  that the form words "ผู้ผลิตรถยนต์"; Type 5 uses the Type 1/2/3 wording of the wrongful-denial clause; and the EV transfer clause (ข้อ 9)
  is newer than 47/2566, probably from order 45/2567, which is not in the corpus.
- Most `END` and `T4C` clauses are found by text search only: no graph node cites them yet (see `out/reports/gap_report.md`).
- Some very long paragraphs are still cut at a space between phrases rather than at a sentence start, and where a new paragraph is not indented, the text stays joined as one line.
- Flood under Type 1 is an interpretation (the cover is all-risks and has no flood exclusion). It is provisionally accepted in `knowledge/interp_review.py` pending claims-team confirmation.
- The 1,000 baht deductible after hitting a pole, a wall or an animal follows most published explanations, not explicit wording: rule `d1000` with fact `origin_known`, sources in `refs` of `pole-1` in `eval/cases/answers.json`. The approved interpretation manual is not in the corpus.
- The 3+ plan does not include the theft/fire section as listed in its policy schedule, which is not in the dataset yet.
- Summaries of new nodes (`desc`, `sum`) are written from the policy wording, and the build checks that they cite a clause containing that phrase, but the wording of each summary is not verified. They should be reviewed by the claims team.
