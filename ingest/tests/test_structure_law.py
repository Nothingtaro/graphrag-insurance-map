"""Run: python -I -m unittest discover -s ingest/tests -v   (from the project root)

Layouts below follow the real files: A4 pages, 16 pt body text, rows 21 pt apart, headings
indented (x 144 in the Act, 113 in a ministerial regulation), wrapped lines at the margin."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from structure import chunks  # noqa: E402
from structure_law import clean_text, fn_strip, form_table_rows, parse_law, stamp_number  # noqa: E402

FOOT = {"size": 12.0}
BOLD = {"bold": True}
WM = "สำนักงานคณะกรรมการกฤษฎีกา"


def doc(*pages, keep=None):
    """pages: lists of (text, x[, kwargs]) -> the phase-1 page JSON shape. kwargs: size, bold,
    dy (space above the row, default 21 pt). The first row of a page is at y 150."""
    out = []
    for n, rows in enumerate(pages, 1):
        lines, y = [], 129.0
        for row in rows:
            text, x, kw = (row + ({},))[:3]
            y += kw.get("dy", 21.0)
            lines.append({"text": text, "x": x, "y": y, "size": kw.get("size", 16.0),
                          "font": "THSarabunPSK", "bold": kw.get("bold", False)})
        out.append({"page": n, "lines": lines, "tables": []})
    d = {"pages": out, "page_size": [595.0, 842.0]}
    if keep:
        d["keep"] = keep
    return d


def texts(clauses):
    return {c.key: " ".join(l.text for l in c.lines) for c in clauses}


ACT = doc(
    [("พระราชบัญญัติ", 250), ("คุ้มครองผู้ประสบภัยจากรถ", 230), ("พ.ศ. ๒๕๓๕", 270),
     ("โดยที่เป็นการสมควรมีกฎหมายว่าด้วยการคุ้มครองผู้ประสบภัยจากรถ", 144),
     ("จึงทรงพระกรุณาโปรดเกล้า ฯ ให้ตราพระราชบัญญัติขึ้นไว้โดยคำแนะนำและยินยอมของรัฐสภา ดังต่อไปนี้", 72),
     ("มาตรา ๑ พระราชบัญญัตินี้เรียกว่า “พระราชบัญญัติคุ้มครองผู้ประสบภัยจากรถ", 144),
     ("พ.ศ. ๒๕๓๕”", 72),
     # footnote 3 glued to the section number: มาตรา 2, footnote 3 (not มาตรา 23)
     ("มาตรา ๒๓ พระราชบัญญัตินี้ให้ใช้บังคับเมื่อพ้นกำหนดหนึ่งร้อยแปดสิบวันนับแต่วันประกาศ", 144),
     ("หมวด ๑", 280), ("บททั่วไป", 270),
     ("มาตรา ๓ ในพระราชบัญญัตินี้", 144),
     ("“รถ”๔ หมายความว่า รถตามกฎหมายว่าด้วยรถยนต์ และรถตามกฎหมายว่าด้วยการขนส่งทางบก", 144),
     ("มาตรา ๓/๑ เจ้าของรถต้องจัดให้มีการประกันความเสียหายสำหรับผู้ประสบภัยตามที่กำหนดไว้ใน", 144),
     # a cross-reference wrapped to the margin is text, not a heading
     ("มาตรา ๑๐ วรรคสอง และต้องปฏิบัติตามพระราชบัญญัตินี้", 72),
     ("๓ มาตรา ๒ แก้ไขเพิ่มเติมโดยพระราชบัญญัติคุ้มครองผู้ประสบภัยจากรถ (ฉบับที่ ๒) พ.ศ. ๒๕๓๕", 72, FOOT),
     ("๔ บทนิยามคำว่า “รถ” แก้ไขเพิ่มเติมโดยพระราชบัญญัติคุ้มครองผู้ประสบภัยจากรถ (ฉบับที่ ๔)", 72, FOOT)],
    [("มาตรา ๔ ให้รัฐมนตรีว่าการกระทรวงการคลังรักษาการตามพระราชบัญญัตินี้ และให้มีอำนาจออก", 144),
     ("กฎกระทรวงและประกาศเพื่อปฏิบัติการตามพระราชบัญญัตินี้", 72),
     ("กฎกระทรวงและประกาศนั้น เมื่อได้ประกาศในราชกิจจานุเบกษาแล้วให้ใช้บังคับได้", 144),
     # the OIC copy lists the regulations issued under the section in a column of its own
     ("กฎกระทรวง ฉบับที่ ๒ (พ.ศ. ๒๕๓๕) ออกตามความในพระราชบัญญัติคุ้มครองผู้ประสบภัยจากรถ", 77.4),
     ("กฎกระทรวง ฉบับที่ ๕ (พ.ศ. ๒๕๓๕) ออกตามความในพระราชบัญญัติคุ้มครองผู้ประสบภัยจากรถ", 77.4),
     ("กฎกระทรวง ฉบับที่ ๑๖ (พ.ศ. ๒๕๔๓) ออกตามความในพระราชบัญญัติคุ้มครองผู้ประสบภัยจากรถ", 77.4),
     ("ประกาศนายทะเบียน เรื่อง แบบเครื่องหมายแสดงการประกันความเสียหาย", 77.4),
     ("ประกาศคณะกรรมการ เรื่อง การจ่ายเงินกองทุน", 77.4),
     ("มาตรา ๔ ทวิ ให้คณะกรรมการมีอำนาจและหน้าที่ดังต่อไปนี้", 144),
     # 5 and 6 are not in this copy: a small jump at the heading position is accepted
     ("มาตรา ๗ เจ้าของรถซึ่งไม่ปฏิบัติตามมาตรา ๓/๑ ต้องระวางโทษปรับไม่เกินหนึ่งหมื่นบาท", 144),
     ("บทเฉพาะกาล", 270),
     ("มาตรา ๘ ให้ถือว่ากรมธรรม์ประกันภัยที่ออกก่อนวันที่พระราชบัญญัตินี้ใช้บังคับเป็นกรมธรรม์ตามพระราชบัญญัตินี้", 144),
     ("หมายเหตุ :- เหตุผลในการประกาศใช้พระราชบัญญัติฉบับนี้ คือ เนื่องจากอุบัติเหตุอันเกิดจากรถได้ทวีจำนวนขึ้น", 144),
     ("พระราชบัญญัติคุ้มครองผู้ประสบภัยจากรถ (ฉบับที่ ๒)", 200, {"dy": 45}), ("พ.ศ. ๒๕๓๕", 270),
     ("มาตรา ๒ พระราชบัญญัตินี้ให้ใช้บังคับตั้งแต่วันถัดจากวันประกาศในราชกิจจานุเบกษาเป็นต้นไป", 144),
     ("หมายเหตุ :- เหตุผลในการประกาศใช้พระราชบัญญัติฉบับนี้ คือ โดยที่พระราชบัญญัติคุ้มครองผู้ประสบภัยจากรถมีบทบัญญัติบางประการ", 144)])


class Act(unittest.TestCase):
    def setUp(self):
        self.sections, self.clauses, self.rejected = parse_law(ACT, "พ.ร.บ.คุ้มครองผู้ประสบภัยจากรถ พ.ศ. 2535")
        self.by = {c.key: c for c in self.clauses}
        self.text = texts(self.clauses)

    def test_clause_keys_in_order(self):
        self.assertEqual([c.key for c in self.clauses],
                         ["h0", "m1", "m2", "m3", "m3_1", "m4", "m4bis", "m7", "m8", "r0", "a1_m2", "a1_r"])
        self.assertEqual(self.rejected, [])

    def test_refs(self):
        self.assertEqual(self.by["h0"].ref, "คำปรารภ")
        self.assertEqual(self.by["m3_1"].ref, "มาตรา 3/1")
        self.assertEqual(self.by["m4bis"].ref, "มาตรา 4 ทวิ")
        self.assertEqual(self.by["r0"].ref, "หมายเหตุ (เหตุผลในการประกาศใช้)")
        self.assertEqual(self.by["a1_m2"].ref, "มาตรา 2 แห่งพระราชบัญญัติคุ้มครองผู้ประสบภัยจากรถ (ฉบับที่ 2) พ.ศ. 2535")
        self.assertTrue(self.by["a1_r"].ref.startswith("หมายเหตุ (เหตุผลในการประกาศใช้) พระราชบัญญัติ"))

    def test_glued_footnote_numbers_removed(self):
        self.assertTrue(self.text["m2"].startswith("มาตรา 2 พระราชบัญญัตินี้ให้ใช้บังคับ"))
        self.assertIn("“รถ” หมายความว่า", self.text["m3"])

    def test_footnotes_and_annotation_column_dropped(self):
        everything = " ".join(self.text.values())
        self.assertNotIn("แก้ไขเพิ่มเติมโดยพระราชบัญญัติ", everything)
        self.assertNotIn("กฎกระทรวง ฉบับที่", everything)
        self.assertNotIn("ประกาศนายทะเบียน", everything)

    def test_wrapped_cross_reference_stays_in_the_clause(self):
        self.assertIn("มาตรา 10 วรรคสอง", self.text["m3_1"])

    def test_sections(self):
        self.assertEqual([(s.key, s.title) for s in self.sections],
                         [("c1", "หมวด 1 บททั่วไป"), ("tr", "บทเฉพาะกาล"),
                          ("a1", "พระราชบัญญัติคุ้มครองผู้ประสบภัยจากรถ (ฉบับที่ 2) พ.ศ. 2535")])
        self.assertEqual(self.by["m1"].sec, "พ.ร.บ.คุ้มครองผู้ประสบภัยจากรถ พ.ศ. 2535")
        self.assertEqual(self.by["m3"].sec, "หมวด 1 บททั่วไป")
        self.assertEqual(self.by["m8"].sec, "บทเฉพาะกาล")
        self.assertEqual(self.by["a1_m2"].sec, "พระราชบัญญัติคุ้มครองผู้ประสบภัยจากรถ (ฉบับที่ 2) พ.ศ. 2535")

    def test_chunks(self):
        out = chunks(self.clauses, "lact", "LACT")
        self.assertIn("lact_m3_1", out)
        self.assertTrue(all(len(c["text"]) <= 1000 for c in out.values()))
        self.assertEqual(out["lact_m4bis"]["ref"], "มาตรา 4 ทวิ")
        self.assertEqual(out["lact_m4bis"]["head"], ["มาตรา 4 ทวิ ให้คณะกรรมการมีอำนาจและหน้าที่ดังต่อไปนี้"])
        # Thai digits become Arabic digits, so a query "มาตรา 3/1" finds the text
        self.assertIn("ไม่ปฏิบัติตามมาตรา 3/1", out["lact_m7"]["text"])
        # a one-row paragraph after a wrapped row starts a new line
        self.assertIn("พระราชบัญญัตินี้\nกฎกระทรวงและประกาศนั้น", out["lact_m4"]["text"])


REG = doc(
    [("กฎกระทรวง", 270), ("กำหนดความเสียหายที่จะให้ได้รับค่าเสียหายเบื้องต้น", 180), ("พ.ศ. ๒๕๕๒", 270),
     ("อาศัยอำนาจตามความในมาตรา ๕ และมาตรา ๒๐ วรรคสอง แห่งพระราชบัญญัติคุ้มครองผู้ประสบภัยจากรถ", 113),
     ("พ.ศ. ๒๕๓๕ รัฐมนตรีว่าการกระทรวงการคลังออกกฎกระทรวงไว้ ดังต่อไปนี้", 69),
     ("ขอ ๑ กฎกระทรวงนี้ใหใชบังคับเมื่อพนกำหนดสามสิบวันนับแต่วันประกาศในราชกิจจานุเบกษาเป็นต้นไป", 113),
     ("ข้อ ๒ ค่าเสียหายที่จะให้ได้รับค่าเสียหายเบื้องต้น ได้แก่ ค่าใช้จ่ายตามที่กำหนดไว้ใน", 113),
     ("ข้อ ๓ วรรคหนึ่ง และค่าปลงศพตามที่กำหนดไว้ในกฎกระทรวงนี้ แล้วแต่กรณี", 69),
     ("ค่าใช้จ่ายตามวรรคหนึ่ง ให้รวมถึงค่าพาหนะนำผู้ประสบภัยไปสถานพยาบาล", 113),
     ("ข้อ ๓ จำนวนเงินค่าเสียหายเบื้องต้น ให้เป็นไปตามที่กำหนดไว้ดังต่อไปนี้", 113),
     ("(๑) จำนวนเท่าที่จ่ายจริงแต่ไม่เกินสามหมื่นบาท สำหรับความเสียหายต่อร่างกาย", 113),
     ("ข้อ ๓.๑ ในกรณีที่ผู้ประสบภัยได้รับความเสียหายต่อร่างกายและต่อมาเสียชีวิต ให้ได้รับรวมกันไม่เกินแปดหมื่นบาท", 113),
     ("ให้ไว้ ณ วันที่ ๑๖ ธันวาคม พ.ศ. ๒๕๕๒", 250),
     ("กรณ์ จาติกวณิช", 280),
     ("รัฐมนตรีว่าการกระทรวงการคลัง", 260),
     ("หมายเหตุ :- เหตุผลในการประกาศใช้กฎกระทรวงฉบับนี้ คือ เนื่องจากความเสียหายที่จะให้ได้รับค่าเสียหายเบื้องต้นไม่เหมาะสม", 113)])


class Regulation(unittest.TestCase):
    def setUp(self):
        self.sections, self.clauses, _ = parse_law(REG, "กฎกระทรวงกำหนดความเสียหาย พ.ศ. 2552")
        self.text = texts(self.clauses)

    def test_keys_and_refs(self):
        self.assertEqual([(c.key, c.ref) for c in self.clauses],
                         [("h0", "คำปรารภ"), ("k1", "ข้อ 1"), ("k2", "ข้อ 2"), ("k3", "ข้อ 3"), ("k3_1", "ข้อ 3.1"),
                          ("r0", "หมายเหตุ (เหตุผลในการประกาศใช้)")])
        self.assertEqual(self.sections, [])

    def test_presentation_forms_and_digits(self):
        self.assertTrue(self.text["k1"].startswith("ข้อ 1 กฎกระทรวงนี้ให้ใช้บังคับเมื่อพ้นกำหนด"))

    def test_cross_reference_at_the_margin_is_text(self):
        self.assertIn("ข้อ 3 วรรคหนึ่ง", self.text["k2"])

    def test_signature_dropped_date_kept(self):
        self.assertIn("ให้ไว้ ณ วันที่ 16 ธันวาคม พ.ศ. 2552", self.text["k3_1"])
        everything = " ".join(self.text.values())
        self.assertNotIn("กรณ์", everything)
        self.assertNotIn("รัฐมนตรีว่าการกระทรวงการคลัง", self.text["k3_1"])

    def test_line_breaks(self):
        out = chunks(self.clauses, "lreg", "LREG")
        self.assertIn("แล้วแต่กรณี\nค่าใช้จ่ายตามวรรคหนึ่ง", out["lreg_k2"]["text"])
        self.assertIn("แปดหมื่นบาท\nให้ไว้ ณ วันที่", out["lreg_k3_1"]["text"])


class Notice(unittest.TestCase):
    def test_chapter_title_wider_than_the_heading_indent(self):
        d = doc([("ข้อ ๑ ประกาศนี้เรียกว่า “ประกาศคณะกรรมการกำกับและส่งเสริมการประกอบธุรกิจประกันภัย", 166),
                 ("เรื่อง หลักเกณฑ์ วิธีการ เงื่อนไข และระยะเวลาในการชดใช้ค่าสินไหมทดแทน พ.ศ. ๒๕๖๖”", 93),
                 ("ข้อ ๒ ประกาศนี้ให้ใช้บังคับตั้งแต่วันถัดจากวันประกาศเป็นต้นไป", 166),
                 ("หมวด ๑", 284),
                 ("หลักเกณฑ์ วิธีการ และเงื่อนไขในการชดใช้เงินหรือค่าสินไหมทดแทนตามสัญญาประกันภัย", 108),
                 ("ข้อ ๓ บริษัทต้องชดใช้ค่าสินไหมทดแทนภายในสิบห้าวันนับแต่วันที่ได้รับเอกสารครบถ้วน", 166)])
        sections, clauses, _ = parse_law(d, "ประกาศ คปภ. เรื่อง การชดใช้ค่าสินไหมทดแทน")
        self.assertEqual([c.key for c in clauses], ["k1", "k2", "k3"])
        self.assertEqual(sections[0].title, "หมวด 1 หลักเกณฑ์ วิธีการ และเงื่อนไขในการชดใช้เงินหรือค่าสินไหมทดแทนตามสัญญาประกันภัย")
        self.assertEqual(clauses[2].sec, sections[0].title)


class Tariff(unittest.TestCase):
    def test_numbered_titles_and_subclauses(self):
        d = doc([("1. การประกันภัยรถยนต์", 72, BOLD),
                 ("1.1 การประกันภัยรถยนต์ หมายถึง การประกันภัยรถยนต์ตามกรมธรรม์ประกันภัยรถยนต์ภาคสมัครใจ", 107),
                 ("1.1.1 ความคุ้มครองตามกรมธรรม์ประกันภัย", 128),
                 ("1.2 ระยะเวลาประกันภัย คือ วันที่กรมธรรม์ประกันภัยมีผลเริ่มต้นให้ความคุ้มครอง", 107),
                 # the source skips 1.3: fine in the column of the other N.M headings
                 ("1.4 การโอนรถยนต์ ให้บริษัทออกเอกสารแนบท้ายการโอนรถยนต์", 107),
                 ("2. ประเภทความคุ้มครอง", 72, BOLD),
                 ("2.1 ความคุ้มครองผู้ประสบภัยจากรถ หมายถึง ความคุ้มครองตามพระราชบัญญัติ", 107),
                 ("2.3 และ 2.4 ให้ใช้บังคับเฉพาะรถยนต์นั่ง", 160)])
        sections, clauses, rejected = parse_law(d, "พิกัดอัตราเบี้ยประกันภัยรถยนต์")
        self.assertEqual([c.key for c in clauses], ["n1", "n1_1", "n1_2", "n1_4", "n2", "n2_1"])
        self.assertEqual([c.ref for c in clauses][:4], ["ข้อ 1", "ข้อ 1.1", "ข้อ 1.2", "ข้อ 1.4"])
        self.assertEqual([(s.key, s.title) for s in sections], [("n1", "1. การประกันภัยรถยนต์"), ("n2", "2. ประเภทความคุ้มครอง")])
        self.assertEqual(clauses[1].sec, "1. การประกันภัยรถยนต์")
        self.assertIn("1.1.1 ความคุ้มครอง", texts(clauses)["n1_1"])
        self.assertIn("2.3 และ 2.4", texts(clauses)["n2_1"])
        self.assertEqual(len(rejected), 1)


class QuestionsAndAnswers(unittest.TestCase):
    def test_questions(self):
        d = doc([("ถาม-ตอบ การระงับข้อพิพาท", 200, BOLD),
                 ("1. Q : กระบวนการระงับข้อพิพาทด้วยวิธีอนุญาโตตุลาการคืออะไร", 143),
                 ("A : การระงับข้อพิพาทโดยบุคคลภายนอกซึ่งคู่พิพาทเลือก", 143),
                 ("2. Q : ผู้เสนอข้อพิพาทหมายถึงใคร", 143), ("A : บุคคลที่ยื่นคำเสนอข้อพิพาท", 143),
                 ("4. Q : มีค่าใช้จ่ายหรือไม่", 143), ("A : ไม่มีค่าธรรมเนียม", 143)])
        _, clauses, _ = parse_law(d, "ถาม-ตอบ อนุญาโตตุลาการ")
        # a preamble that is only the title is left out
        self.assertEqual([(c.key, c.ref) for c in clauses],
                         [("q1", "คำถามข้อ 1"), ("q2", "คำถามข้อ 2"), ("q4", "คำถามข้อ 4")])
        self.assertIn("A : บุคคลที่ยื่นคำเสนอข้อพิพาท", texts(clauses)["q2"])


class CivilCode(unittest.TestCase):
    def test_watermark_keep_and_section_chain(self):
        d = doc([(f"{WM} {WM}", 90), ("มาตรา ๔๔๘ สิทธิเรียกร้องค่าเสียหายอันเกิดแต่มูลละเมิดนั้น", 162),
                 ("ท่านว่าขาดอายุความเมื่อพ้นปีหนึ่งนับแต่วันที่ผู้ต้องเสียหายรู้ถึงการละเมิด", 90),
                 (f"{WM} {WM}", 90),
                 ("มาตรา ๔๔๙ ถ้าบุคคลใดเมื่อกระทำการป้องกันโดยชอบด้วยกฎหมายก็ดี", 162),
                 ("ลักษณะ ๒๐", 280), ("ประกันภัย", 280), ("หมวด ๑", 290), ("บทเบ็ดเสร็จทั่วไป", 260),
                 (f"{WM}\tมาตรา ๘๖๑ อันว่าสัญญาประกันภัยนั้น คือสัญญาซึ่งบุคคลคนหนึ่ง", 90),
                 ("ตกลงจะใช้ค่าสินไหมทดแทนหรือใช้เงินจำนวนหนึ่งให้", 90),
                 (f"{WM} {WM}", 90),
                 ("มาตรา ๘๖๒ ตามความในลักษณะนี้", 162)],
                keep="448,861")
        sections, clauses, _ = parse_law(d, "ประมวลกฎหมายแพ่งและพาณิชย์")
        self.assertEqual([c.key for c in clauses], ["m448", "m861"])
        t = texts(clauses)
        self.assertNotIn(WM, " ".join(t.values()))
        self.assertTrue(t["m861"].startswith("มาตรา 861 อันว่าสัญญาประกันภัย"))
        self.assertNotIn("มาตรา 449", " ".join(t.values()))
        self.assertEqual(clauses[1].sec, "ลักษณะ 20 ประกันภัย / หมวด 1 บทเบ็ดเสร็จทั่วไป")
        self.assertEqual([s.key for s in sections], ["t20c1"])


class Cleaning(unittest.TestCase):
    def test_clean_text(self):
        self.assertEqual(clean_text("ขอ ๑๒"), "ข้อ 12")
        self.assertEqual(clean_text("ป"), "ปี")
        self.assertEqual(clean_text("กก"), "กุกู")

    def test_stamped_order_number_put_back(self):
        self.assertEqual(stamp_number("ที่ /2569\t17"), "ที่ 17/2569")
        self.assertEqual(stamp_number("“คำสั่งนายทะเบียน ที่ /2569 เรื่อง การกำหนดระยะเวลาประกันภัย\t17"),
                         "“คำสั่งนายทะเบียน ที่ 17/2569 เรื่อง การกำหนดระยะเวลาประกันภัย")
        self.assertEqual(stamp_number("ที่ / 2568"), "ที่ / 2568")          # not stamped: left blank
        self.assertEqual(stamp_number("ที่ 46/2567\t12"), "ที่ 46/2567\t12")

    def test_fn_strip(self):
        self.assertEqual(fn_strip("“รถ”๒ หมายความว่า".translate(str.maketrans("๒", "2")), {2}), "“รถ” หมายความว่า")
        self.assertEqual(fn_strip("ค่าสินไหมทดแทน24 ให้", {24}), "ค่าสินไหมทดแทน ให้")
        self.assertEqual(fn_strip("พ.ศ. 255150", {50}), "พ.ศ. 2551")
        self.assertEqual(fn_strip("ค่าสินไหมทดแทน24 ให้", {3}), "ค่าสินไหมทดแทน24 ให้")

    def test_form_table_keeps_thai_rows_with_figures(self):
        table = {"bbox": [30, 300, 560, 600], "rows": [
            ["รายการ\t4. จำนวนเงินคุ้มครองผู้ประสบภัย: (๑) ๘๐,๐๐๐ บาท ต่อหนึ่งคน สำหรับความเสียหายต่อร่างกาย\n"
             "Item\t4. Limit of Coverage 80,000 Baht per person"],
            ["ชื่อ: ..........\nName"]]}
        rows = form_table_rows(table, 3)
        self.assertEqual([r.text for r in rows],
                         ["รายการ 4. จำนวนเงินคุ้มครองผู้ประสบภัย: (1) 80,000 บาท ต่อหนึ่งคน สำหรับความเสียหายต่อร่างกาย"])


if __name__ == "__main__":
    unittest.main()
