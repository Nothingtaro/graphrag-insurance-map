"""C1/C2: evaluable conditions on graph details.

FACTS are the things a question can establish (one per factor in graph_ext.py, plus a few the wording needs).
RULES say, for a detail, when it applies (`when`) and what it does (`effect`). public/js/rules.js evaluates them.

    when    fact id | {"all": [...]} | {"any": [...]} | {"not": x}        ({"all": []} = always)
    effect  {"type": "exclude"}                                  not paid in this case
            {"type": "restore", "of": [templates]}               exception to an exclusion/deductible: the
                                                                 listed details stop applying
            {"type": "recourse", "of": [templates]}              the listed exclusions are not raised against the
                                                                 claimant: paid, then recovered from the insured
            {"type": "deductible", "amount": int, "each": bool}  `each`: the amount is owed once per true branch
                                                                 of a top-level "any" (the wording adds them up)
            {"type": "limit", "amount": int?}
            {"type": "extend"}                                   an endorsement bought on top: a cell the plan does
                                                                 not cover becomes covered with conditions

RULES keys are detail templates (`dtp` -> dtp_t1, dtp_t2, ...; same template = same condition in another plan's
wording) or full detail ids, which override the template. `of` names templates too and resolves to the detail
with the same suffix. Every rule below was written from the clause text of its detail (quoted in the comment);
it says what the wording says and nothing more. Details the wording leaves open are listed in NOT_ANNOTATED.

Evaluation (rules.js), so that unstated facts do not turn every answer into "it depends":
- a fact with open=False is assumed false unless stated (the user would mention racing or a drunk driver);
  open=True facts stay unknown and may be asked back (C2).
- an exclude / deductible / limit rule counts only once a stated fact makes one of its literals true;
  restore / recourse rules count whenever a detail they name applies or may apply.
- `implies`: what a true fact also settles; `by_cov`: what the coverage cell itself settles;
  `events`: graph events (graph_ext.py) that establish the fact when the router detects them.

`apply(data)` validates everything and raises one ValueError listing every problem, then writes
`data["facts"]` and `data["details"][id]["rule"]`.
"""
from __future__ import annotations

import re

SUFFIX = re.compile(r"_(t1|t2|t3|t5|t4|ev1|ev2|ev3|cmi)$")
EFFECTS = ("exclude", "restore", "deductible", "recourse", "limit", "extend")

# ---------------------------------------------------------------- facts
# Factor facts take their name from the factor. `ask` is the question put back to the user (C2).
# `yes` / `no` say each side outright, to follow "ถ้า": rules.js uses them to spell out the result of every open case.
# Claude once turned "จะไม่นำมาใช้ ถ้าไม่ใช่ความประมาท" round, so no result is given as a condition on a negative alone.
FACTS: dict = {
    # roles
    "role_permitted": {"ask": "คนขับขณะเกิดเหตุเป็นคนอื่นที่ได้รับความยินยอมจากผู้เอาประกันให้ใช้รถใช่ไหมคะ"},
    "role_named": {"ask": "คนขับขณะเกิดเหตุเป็นผู้ขับขี่ที่ระบุชื่อไว้ในกรมธรรม์ใช่ไหมคะ", "open": True,
                   "yes": "คนขับเป็นคนที่ระบุชื่อไว้ในกรมธรรม์", "no": "คนขับไม่ใช่คนที่ระบุชื่อไว้ในกรมธรรม์",
                   "implies": {"named_policy": True, "role_unnamed": False}},
    "role_unnamed": {"ask": "คนขับขณะเกิดเหตุไม่ใช่ผู้ขับขี่ที่ระบุชื่อไว้ในกรมธรรม์ใช่ไหมคะ",
                     "implies": {"named_policy": True, "role_named": False}},
    "role_passenger": {"ask": "ผู้บาดเจ็บเป็นผู้โดยสารที่นั่งมาในรถคันที่เอาประกันใช่ไหมคะ"},
    "role_employer": {"ask": "ผู้ถูกเรียกร้องเป็นนายจ้างของคนขับ ซึ่งให้ลูกจ้างใช้รถในทางการที่จ้างใช่ไหมคะ"},
    "role_employee": {"ask": "ผู้บาดเจ็บเป็นลูกจ้างของคนขับที่กำลังทำงานในทางการที่จ้างใช่ไหมคะ"},
    "role_family": {"ask": "ผู้บาดเจ็บหรือเจ้าของทรัพย์สินที่เสียหายเป็นคู่สมรส บิดามารดา หรือบุตรของคนขับใช่ไหมคะ"},
    "role_partner": {"ask": "คนที่เอารถไปเป็นหุ้นส่วนธุรกิจของผู้เอาประกัน หรือเป็นผู้ค้ำประกันสัญญาเช่าซื้อรถคันนี้ใช่ไหมคะ"},
    "role_service": {"ask": "ขณะเกิดเหตุรถอยู่ในความดูแลของอู่ ศูนย์บริการ ร้านล้างรถ หรือร้านติดตั้งอุปกรณ์ใช่ไหมคะ"},
    "role_third_party": {"ask": "ผู้เสียหายเป็นบุคคลภายนอก (คู่กรณี) ใช่ไหมคะ"},
    "role_victim_cmi": {"ask": "มีคนได้รับบาดเจ็บหรือเสียชีวิตจากรถคันนี้ใช่ไหมคะ"},
    "role_transferee": {"ask": "คุณเป็นผู้รับโอนหรือซื้อรถคันนี้ต่อมาใช่ไหมคะ"},
    "role_heir": {"ask": "ผู้เรียกร้องเป็นทายาทของผู้เสียชีวิตใช่ไหมคะ"},
    "role_maker": {"ask": "ความเสียหายเกี่ยวกับผู้ผลิตหรือผู้จำหน่ายรถ เช่น ซอฟต์แวร์ควบคุมรถขัดข้อง ใช่ไหมคะ"},
    "role_juristic": {"ask": "ผู้เอาประกันเป็นนิติบุคคล (รถในนามบริษัท) ใช่ไหมคะ"},
    # use of the car
    "use_tow": {"ask": "ขณะเกิดเหตุรถคันนี้กำลังลากจูงหรือผลักดันรถหรือทรัพย์สินอื่นอยู่ใช่ไหมคะ"},
    "use_territory": {"ask": "ขณะเกิดเหตุใช้รถนอกอาณาเขตคุ้มครอง เช่น ขับไปต่างประเทศ ใช่ไหมคะ"},
    "use_illegal": {"ask": "ขณะเกิดเหตุใช้รถในทางผิดกฎหมาย เช่น ก่ออาชญากรรม ขนยาเสพติด หรือหลบหนีเจ้าหน้าที่ ใช่ไหมคะ"},
    "use_racing": {"ask": "ขณะเกิดเหตุใช้รถในการแข่งขันความเร็วใช่ไหมคะ"},
    "use_off_schedule": {"ask": "ขณะเกิดเหตุใช้รถผิดจากลักษณะการใช้ที่ระบุในตารางกรมธรรม์ เช่น วิ่งรับจ้างทั้งที่ระบุเป็นรถใช้ส่วนตัว ใช่ไหมคะ"},
    "use_contract": {"ask": "คนขับได้ทำบันทึกหรือตกลงยอมรับผิดกับคู่กรณีเองใช่ไหมคะ"},
    "use_overload": {"ask": "รถบรรทุกน้ำหนักหรือผู้โดยสารเกินกว่าที่ได้รับอนุญาตใช่ไหมคะ"},
    # driver state
    "ds_drunk": {"ask": "ขณะขับ คนขับมีแอลกอฮอล์ในเลือดเกินเกณฑ์ที่กฎหมายถือว่าเมาสุราใช่ไหมคะ"},
    "ds_refuse_test": {"ask": "คนขับไม่ยอมให้เจ้าหน้าที่ทดสอบวัดปริมาณแอลกอฮอล์ใช่ไหมคะ"},
    "ds_drugs": {"ask": "ขณะขับ คนขับมีสารเสพติดหรือวัตถุออกฤทธิ์ต่อจิตและประสาทในร่างกายใช่ไหมคะ"},
    "ds_no_license": {"ask": "คนขับไม่เคยมีใบขับขี่ ถูกตัดสิทธิตามกฎหมาย หรือใช้ใบขับขี่รถจักรยานยนต์มาขับรถยนต์ใช่ไหมคะ"},
    "ds_expired_license": {"ask": "ใบขับขี่ของคนขับหมดอายุใช่ไหมคะ"},
    "ds_young_temp": {"ask": "คนขับอายุต่ำกว่า 20 ปี มีใบขับขี่ชั่วคราว หรืออยู่ระหว่างถูกพักใช้ใบขับขี่ใช่ไหมคะ"},
    "ds_gross_negligence": {"ask": "คนขับประมาทร้ายแรง เช่น หลับใน เล่นโทรศัพท์ หรือฝ่าไฟแดง ใช่ไหมคะ"},
    "ds_bad_faith": {"ask": "มีการให้ข้อมูลเท็จหรือเรียกร้องค่าสินไหมโดยไม่สุจริตใช่ไหมคะ"},
    # what the policy has beyond the plan's own wording
    "pol_flood_end": {"ask": "กรมธรรม์มีเอกสารแนบท้ายคุ้มครองภัยน้ำท่วมที่ซื้อเพิ่มไว้ใช่ไหมคะ"},
    # fault: open (asked back), and the answers settle each other
    "fault_ours": {"ask": "ฝ่ายเรา (คนขับรถคันที่เอาประกัน) เป็นฝ่ายผิดใช่ไหมคะ", "open": True,
                   "yes": "คนขับรถเราเป็นฝ่ายผิด", "no": "คนขับรถเราไม่ได้เป็นฝ่ายผิด",
                   "implies": {"fault_theirs": False, "fault_none": False, "fault_fled": False, "fault_not_driver": False},
                   "events": ["evt_rear_end_ours"]},
    "fault_theirs": {"ask": "คู่กรณีเป็นฝ่ายผิด และรู้ตัวคู่กรณีที่ต้องรับผิดใช่ไหมคะ", "open": True,
                     "yes": "คู่กรณีเป็นฝ่ายผิดและรู้ตัวคู่กรณี", "no": "ไม่ใช่กรณีที่คู่กรณีผิดและรู้ตัวคู่กรณี",
                     "implies": {"fault_ours": False, "fault_none": False, "fault_fled": False, "fault_not_driver": True}},
    "fault_shared": {"ask": "ทั้งสองฝ่ายประมาทร่วมกันใช่ไหมคะ", "open": True,
                     "yes": "ทั้งสองฝ่ายประมาทร่วมกัน", "no": "ไม่ใช่กรณีประมาทร่วมกัน", "implies": {"fault_none": False}},
    "fault_none": {"ask": "เหตุครั้งนี้ไม่มีคู่กรณี เช่น ชนหรือเฉี่ยวเอง ใช่ไหมคะ", "open": True,
                   "yes": "เหตุครั้งนี้ไม่มีคู่กรณี", "no": "เหตุครั้งนี้มีคู่กรณี",
                   "implies": {"fault_theirs": False, "fault_fled": False}, "events": ["evt_hit_object"]},
    "fault_fled": {"ask": "แจ้งให้บริษัททราบตัวคู่กรณีไม่ได้ เช่น ชนแล้วหนีและจำทะเบียนไม่ได้ ใช่ไหมคะ", "open": True,
                   "yes": "แจ้งตัวคู่กรณีให้บริษัททราบไม่ได้", "no": "แจ้งตัวคู่กรณีให้บริษัททราบได้",
                   "implies": {"fault_theirs": False, "fault_none": False}, "events": ["evt_hit_run", "evt_parked_hit"]},
    "fault_not_driver": {"ask": "ความเสียหายนี้ไม่ได้เกิดจากความประมาทของคนขับรถคันที่เอาประกันใช่ไหมคะ", "open": True,
                         "yes": "คนขับรถเราไม่ได้ประมาท", "no": "คนขับรถเราประมาท",
                         "implies": {"fault_ours": False}},

    # extra facts, each needed by the clause cited
    # Section 2 ข้อ 2 (ค), Section 4 ข้อ 4 (ค), Section 4 ข้อ 10.5 last paragraph
    "named_policy": {"name": "กรมธรรม์ระบุชื่อผู้ขับขี่", "ask": "กรมธรรม์เป็นแบบระบุชื่อผู้ขับขี่หรือไม่คะ", "open": True,
                     "yes": "กรมธรรม์เป็นแบบระบุชื่อผู้ขับขี่", "no": "กรมธรรม์ไม่ได้เป็นแบบระบุชื่อผู้ขับขี่"},
    # 8.6.3 / 8.7 / 10.3.3 / 10.4 / T4 8.1.10 (3) and 8.1.11: "จนถูกดำเนินคดี...และผู้ขับขี่ได้ยอมรับหรือศาลได้มีคำพิพากษาถึงที่สุด"
    "convicted": {"name": "ถูกดำเนินคดีและยอมรับผิดหรือศาลพิพากษาถึงที่สุด",
                  "ask": "คนขับถูกดำเนินคดีในความผิดนั้น และยอมรับผิดหรือศาลพิพากษาถึงที่สุดแล้วใช่ไหมคะ", "open": True,
                  "yes": "คนขับถูกดำเนินคดี และยอมรับผิดหรือศาลพิพากษาถึงที่สุด", "no": "คดียังไม่ถึงขั้นที่คนขับยอมรับผิดหรือศาลพิพากษาถึงที่สุด"},
    # 8.4 / 10.1 / T4 8.1.8: "เว้นแต่รถที่ถูกลากจูง...ได้ประกันภัยไว้กับบริษัทด้วย หรือเป็นรถลากจูงโดยสภาพ หรือรถที่มีระบบห้ามล้อเชื่อมโยงถึงกัน"
    "tow_exempt": {"name": "รถที่ถูกลากประกันกับบริษัทเดียวกัน เป็นรถลากจูงโดยสภาพ หรือห้ามล้อเชื่อมกัน",
                   "ask": "รถที่ถูกลากจูงประกันภัยไว้กับบริษัทเดียวกัน เป็นรถลากจูงโดยสภาพ หรือมีระบบห้ามล้อเชื่อมโยงถึงกันใช่ไหมคะ",
                   "yes": "รถที่ถูกลากประกันกับบริษัทเดียวกัน เป็นรถลากจูงโดยสภาพ หรือห้ามล้อเชื่อมกัน",
                   "no": "รถที่ถูกลากไม่ได้ประกันกับบริษัทเดียวกัน ไม่ใช่รถลากจูงโดยสภาพ และห้ามล้อไม่เชื่อมกัน",
                   "open": True},
    # Section 4 ข้อ 4 (ก): "ความเสียหายอันมิได้เกิดจากการชนหรือคว่ำ"; flood damage is that by definition, and damage in the
    # two crash coverages is not, unless an event says otherwise (a stone, a falling tree), so it is not asked back
    "not_collision": {"name": "ความเสียหายไม่ได้เกิดจากการชนหรือคว่ำ", "ask": "ความเสียหายไม่ได้เกิดจากการชนหรือการคว่ำใช่ไหมคะ",
                      "yes": "ความเสียหายไม่ได้เกิดจากการชนหรือคว่ำ", "no": "ความเสียหายเกิดจากการชนหรือคว่ำ",
                      "open": True, "by_cov": {"flood": True, "col": False, "nocp": False},
                      "events": ["evt_vandal", "evt_riot", "evt_glass_stone", "evt_tree_fall"]},
    # Section 4 ข้อ 4 (ก) for a crash with no other party (a pole, a wall): see d1000
    "origin_known": {"name": "แจ้งบริษัทได้ชัดว่าชนอะไร ที่ไหน เมื่อไร",
                     "ask": "แจ้งบริษัทได้ชัดว่ารถชนอะไร ที่ไหน เมื่อไร ใช่ไหมคะ", "open": True,
                     "yes": "แจ้งบริษัทได้ชัดว่าชนอะไร ที่ไหน เมื่อไร", "no": "แจ้งบริษัทไม่ได้ชัดว่าชนอะไร ที่ไหน เมื่อไร"},
    # Section 2 ข้อ 1.1 last paragraph ("ไม่รวมถึงผู้ขับขี่ที่เป็นฝ่ายที่จะต้องรับผิด"), CMI ข้อ 3.1.7
    "injured_driver": {"name": "ผู้บาดเจ็บคือคนขับรถคันที่เอาประกัน", "ask": "ผู้บาดเจ็บคือคนขับรถคันที่เอาประกันเองใช่ไหมคะ",
                       "events": ["evt_driver_hurt"]},
}

# ---------------------------------------------------------------- rules
ALWAYS = {"all": []}
EXCLUDE = {"type": "exclude"}
# 8.6 / 10.3 / T4 8.1.10: (1)(2) blood alcohol over the limit = ds_drunk; (3) refusing the test only once prosecuted and
# admitted or finally convicted. The 20 mg% limit for young/provisional/unlicensed drivers is a threshold, not a fact here.
DRUNK = {"any": ["ds_drunk", {"all": ["ds_refuse_test", "convicted"]}]}
DRUGS = {"all": ["ds_drugs", "convicted"]}               # 8.7 / 10.4 / T4 8.1.11 "จนถูกดำเนินคดี...และ...ยอมรับหรือศาล...พิพากษาถึงที่สุด"
TOWING = {"all": ["use_tow", {"not": "tow_exempt"}]}       # 8.4 / 10.1 / T4 8.1.8 with its "เว้นแต่"
USE = ["use_territory", "use_illegal", "use_racing"]       # 8.1-8.3 / 9.1-9.3 / T4 8.1.5-8.1.7
UNNAMED = {"all": ["named_policy", {"not": "role_named"}]}  # "ประเภทระบุชื่อผู้ขับขี่ หากผู้ขับขี่...มิใช่ผู้ขับขี่ที่ระบุชื่อ"

# "partial": the rule covers only some of the cases the exclusion lists, so its not firing does not mean the exclusion
# does not apply (public/js/check.js reads it; the evaluation itself does not change)
RULES: dict = {
    # ---- Section 2: liability to third parties (2568 wordings T1/T2/T3/T5/EV1-3; T4 = 46/2567 TPPD form where noted)
    "alc_tp": {"when": DRUNK, "effect": EXCLUDE},              # 8.6 (T4: 8.1.10)
    "drug_tp": {"when": DRUGS, "effect": EXCLUDE},             # 8.7 (T4: 8.1.11)
    # ข้อ 9 วรรคสอง-สาม: "ข้อ 8.6 และ 8.7 บริษัทจะไม่นำมาเป็นข้อต่อสู้บุคคลภายนอก...ทั้งตาม 1.1 และ 1.2" then the insured repays in 7 days
    "x9": {"when": ALWAYS, "effect": {"type": "recourse", "of": ["alc_tp", "drug_tp"]}},
    # T4 8.1.11 last paragraph: "เงื่อนไขข้อ 8.1.10 บริษัทจะไม่นำมาเป็นข้อต่อสู้บุคคลภายนอก" (8.1.10 only, not drugs)
    "x7": {"when": ALWAYS, "effect": {"type": "recourse", "of": ["alc_tp"]}},
    "illegal": {"when": {"any": USE}, "effect": EXCLUDE},      # 8.1 territory, 8.2 unlawful use, 8.3 racing
    # T4 bundles towing (8.1.8) into the same detail
    "illegal_t4": {"when": {"any": USE + [TOWING]}, "effect": EXCLUDE},
    "towx": {"when": TOWING, "effect": EXCLUDE},               # 8.4
    # 8.5 (T4 8.1.9): liability from a memo the driver made "ซึ่งถ้าไม่มีสัญญาหรือบันทึกนั้นแล้ว ความรับผิดของผู้ขับขี่จะไม่เกิดขึ้น"
    "contract": {"when": {"all": ["use_contract", {"not": "fault_ours"}]}, "effect": EXCLUDE},
    # ข้อ 9 วรรคหนึ่ง: "ข้อ 8.1 8.2 8.3 8.4 8.5 ... เป็นข้อต่อสู้บุคคลภายนอกเพื่อปฏิเสธความรับผิดตาม 1.1" (bodily injury only)
    "x9bi": {"when": ALWAYS, "effect": {"type": "recourse", "of": ["illegal", "towx", "contract"]}},
    # 1.1 last paragraph: third parties exclude "ผู้ขับขี่ที่เป็นฝ่ายที่จะต้องรับผิด...ลูกจ้างในทางการที่จ้าง คู่สมรส บิดา มารดา บุตรของผู้ขับขี่นั้น"
    "nodrv": {"when": {"all": ["fault_ours", {"any": ["injured_driver", "role_family", "role_employee"]}]}, "effect": EXCLUDE},
    # 1.2 (ก) (T4 7.2.1): property of "ผู้ขับขี่ที่เป็นฝ่ายต้องรับผิด...คู่สมรส บิดา มารดา บุตรของ...ผู้ขับขี่นั้น"; only the
    # family part has a fact (role_family = family of the driver); the other items (cargo, roads, own property) have none
    "prop": {"when": {"all": ["fault_ours", "role_family"]}, "effect": EXCLUDE, "partial": True},
    # ข้อ 2 (ก) "2,000 บาทแรก...ในกรณีที่ใช้รถยนต์...นอกเหนือจากที่ระบุไว้ในตาราง" (ค) 2,000 บาทแรก when the driver is not named;
    # "ในกรณีที่...ต้องรับผิดชอบในความเสียหายส่วนแรก เกินหนึ่งข้อ ให้ถือว่าความรับผิดชอบแต่ละข้อเป็นความรับผิดชอบที่เพิ่มขึ้น"
    "dtp": {"when": {"any": ["use_off_schedule", UNNAMED]}, "effect": {"type": "deductible", "amount": 2000, "each": True}},

    # ---- Section 3: theft and fire
    "terr3": {"when": "use_territory", "effect": EXCLUDE},     # 6.2 "การใช้รถยนต์นอกอาณาเขตที่คุ้มครอง"
    # 6.1 theft or embezzlement by "บุคคลที่เป็นหุ้นส่วนทางธุรกิจ...หรือผู้ค้ำประกันตามสัญญาเช่าซื้อ" (also spouses and borrowers,
    # which no fact captures: role_family includes parents and children, role_permitted does not say who took the car)
    "rent": {"when": "role_partner", "effect": EXCLUDE, "partial": True},

    # ---- endorsement: "extend" turns a cell the plan does not cover into one it covers with conditions
    # end_flood_1: "ความเสียหายอันมีสาเหตุมาจากน้ำท่วมไม่เกินจำนวนเงินที่ระบุไว้ในหน้าตารางเอกสารแนบท้ายนี้"
    "floodend": {"when": "pol_flood_end", "effect": {"type": "extend"}},

    # ---- Section 4 (T1, EV1) and ร.ย.ภ.10 (T5): damage to the insured car
    "d6000": {"when": UNNAMED, "effect": {"type": "deductible", "amount": 6000}},       # ข้อ 4 (ค)
    # ข้อ 4 (ก) "1,000 บาทแรกของความเสียหายอันมิได้เกิดจากการชนหรือคว่ำหรือกรณีที่เกิดจากการชนแต่ผู้เอาประกันภัยไม่สามารถแจ้ง
    # ให้บริษัททราบถึงคู่กรณีอีกฝ่ายหนึ่งได้". The wording does not say what a pole or a wall is. Most published explanations
    # (sources: `refs` of pole-1 in eval/answers.json) read it as: no 1,000 when the insured can say what was hit, where and
    # when; insurers may differ, and the approved interpretation manual (ข้อ 11) is not in the data.
    "d1000": {"when": {"any": ["not_collision", "fault_fled", {"all": ["fault_none", {"not": "origin_known"}]}]},
              "effect": {"type": "deductible", "amount": 1000}},
    # ข้อ 4 วรรคสาม: no deductible under (ข) and (ค) "หากความเสียหายนั้น เกิดขึ้นจากการกระทำของบุคคลภายนอกและรู้ตัวผู้ต้องรับผิด"
    # ((ข) = dsched_od, amount in the schedule, not annotated)
    "dedx": {"when": "fault_theirs", "effect": {"type": "restore", "of": ["d6000"]}},
    "use_od": {"when": {"any": USE}, "effect": EXCLUDE},       # 9.1-9.3 (no exception for the driver's negligence)
    "towod": {"when": TOWING, "effect": EXCLUDE},              # 10.1
    "usex_od": {"when": "use_off_schedule", "effect": EXCLUDE},  # 10.2 "การใช้รถยนต์นอกเหนือจากที่ระบุไว้ในตาราง"
    "alc_od": {"when": DRUNK, "effect": EXCLUDE},              # 10.3
    "drug_od": {"when": DRUGS, "effect": EXCLUDE},             # 10.4
    # 10.5 "ไม่เคยได้รับใบอนุญาตขับขี่ใดๆ หรือเคยได้รับแต่ถูกตัดสิทธิ...หรือใช้ใบขับขี่รถจักรยานยนต์" (an expired licence is not listed)
    "lic": {"when": "ds_no_license", "effect": EXCLUDE},
    # 10.5 วรรคสอง: "การยกเว้นตามข้อ 10.1 10.2 10.3 10.4 และ 10.5 จะไม่นำมาใช้ในกรณีที่...มิใช่ความประมาทของผู้ขับขี่"
    "xod": {"when": "fault_not_driver", "effect": {"type": "restore", "of": ["towod", "usex_od", "alc_od", "drug_od", "lic"]}},
    # 10.5 วรรคสาม: named-driver policy, the named driver is driving -> 10.5 does not apply
    "named_lic": {"when": {"all": ["named_policy", "role_named"]}, "effect": {"type": "restore", "of": ["lic"]}},
    # ร.ย.ภ.10 ข้อ 3: "2,000 บาทแรก...ในกรณีที่ผู้ขับขี่หรือผู้เอาประกันภัยเป็นฝ่ายที่ต้องรับผิดตามกฎหมาย"
    # (shared fault is not settled by the wording: fault_shared is deliberately not in here)
    "d2000": {"when": "fault_ours", "effect": {"type": "deductible", "amount": 2000}},
    # ร.ย.ภ.10 ข้อ 1: covered only if "ผู้เอาประกันภัยสามารถแจ้งให้บริษัททราบถึงคู่กรณีอีกฝ่ายหนึ่งได้"
    "cp": {"when": {"any": ["fault_fled", "fault_none"]}, "effect": EXCLUDE},

    # ---- Compulsory Motor Insurance (พ.ร.บ.)
    "cmi_excl": {"when": {"any": USE}, "effect": EXCLUDE},     # 18.6 outside Thailand, 18.7 unlawful use, 18.8 racing
    # ข้อ 19: conditions are not raised against victims "เว้นแต่ข้อ 18.1 ... 18.6"; the insured repays within 7 days
    "cmi_recover": {"when": {"all": [{"any": ["use_illegal", "use_racing"]}, {"not": "use_territory"}]},
                    "effect": {"type": "recourse", "of": ["cmi_excl"]}},
    # 3.1.7: "กรณีผู้ประสบภัยเป็นผู้ขับขี่รถคันที่เอาประกันภัย บริษัทจะรับผิด...ไม่เกินค่าเสียหายเบื้องต้นเท่านั้น"
    "cmi_driver": {"when": "injured_driver", "effect": {"type": "limit"}},
}

# Reachable from factors but deliberately left without a rule: the wording turns on something no fact can settle.
NOT_ANNOTATED: dict = {
    "overload": "8.3 excludes only damage 'อันมิได้เกิดจากอุบัติเหตุ'; whether the damage came from an accident is not a fact",
    "use": "T4 ข้อ 11: repay up to 2,000 only for off-schedule use 'ซึ่งทำให้การเสี่ยงภัยเพิ่มขึ้น', a judgement call",
    "cmi_use": "CMI ข้อ 14: same 'ซึ่งทำให้การเสี่ยงภัยเพิ่มขึ้น' qualifier",
    "cmi_claims": "CMI ข้อ 10.1: the insurer 'อาจ' claim, only if the promise 'ทำให้บริษัทเสียหาย', with its own exception",
    "brep": "battery repair is covered only if done by the maker's, a certified or an insurer-approved technician; "
            "role_service does not say which",
    "brep_od": "as brep, for damage to the car",
    "dsched_od": "ข้อ 4 (ข): the amount is in the policy schedule, which is not in the dataset",
    "dsched_tp": "ข้อ 2 (ข): the amount is in the policy schedule",
    "waive": "waiver of subrogation against a permitted driver (except service businesses): does not change what the "
             "insured is paid",
    "waive3": "as waive, for theft and fire",
    "cmi_stolen_car": "18.5 stolen car: no fact for it",
    "land": "ร.ย.ภ.10 ข้อ 1: the counterparty must be a land vehicle: no fact for it",
}


# ---------------------------------------------------------------- apply
def template(did: str) -> str:
    return SUFFIX.sub("", did)


def _check_when(w, where: str, facts: dict, errors: list) -> None:
    if isinstance(w, str):
        if w not in facts:
            errors.append(f"{where}: ไม่มี fact \"{w}\"")
        return
    if not isinstance(w, dict) or len(w) != 1:
        errors.append(f"{where}: when ผิดรูปแบบ {w!r} (ใช้ fact id | {{all: [...]}} | {{any: [...]}} | {{not: x}})")
        return
    (op, arg), = w.items()
    if op in ("all", "any"):
        if not isinstance(arg, list):
            errors.append(f"{where}: {op} ต้องเป็น list")
            return
        if op == "any" and not arg:
            errors.append(f"{where}: any ว่างเป็นเท็จเสมอ")
        for i, x in enumerate(arg):
            _check_when(x, f"{where}.{op}[{i}]", facts, errors)
    elif op == "not":
        _check_when(arg, f"{where}.not", facts, errors)
    else:
        errors.append(f"{where}: ไม่รู้จัก \"{op}\" ใน when (ใช้ all / any / not)")


def _is_int(x) -> bool:
    return isinstance(x, int) and not isinstance(x, bool)


def _check_effect(e, where: str, when, errors: list) -> None:
    if not isinstance(e, dict) or e.get("type") not in EFFECTS:
        errors.append(f"{where}: effect.type ต้องเป็นหนึ่งใน {', '.join(EFFECTS)} (ได้ {e!r})")
        return
    t = e["type"]
    allowed = {"exclude": {"type"}, "restore": {"type", "of"}, "recourse": {"type", "of", "amount"},
               "deductible": {"type", "amount", "each"}, "limit": {"type", "amount"}, "extend": {"type"}}[t]
    extra = set(e) - allowed
    if extra:
        errors.append(f"{where}: effect {t} ไม่รับ {', '.join(sorted(extra))}")
    if t == "deductible" and not (_is_int(e.get("amount")) and e["amount"] > 0):
        errors.append(f"{where}: deductible ต้องมี amount เป็นจำนวนเต็มบวก (ได้ {e.get('amount')!r})")
    if "amount" in e and t != "deductible" and not (_is_int(e["amount"]) and e["amount"] > 0):
        errors.append(f"{where}: amount ต้องเป็นจำนวนเต็มบวก (ได้ {e['amount']!r})")
    if "each" in e:
        if not isinstance(e["each"], bool):
            errors.append(f"{where}: each ต้องเป็น true/false")
        elif e["each"] and not (isinstance(when, dict) and "any" in when):
            errors.append(f"{where}: each ใช้ได้เมื่อ when เป็น {{any: [...]}}")
    if t == "restore" and not e.get("of"):
        errors.append(f"{where}: restore ต้องมี of (detail ที่ข้อยกเว้นนี้ทำให้ไม่มีผล)")
    if "of" in e and not (isinstance(e["of"], list) and e["of"] and all(isinstance(x, str) for x in e["of"])):
        errors.append(f"{where}: of ต้องเป็น list ของ template/detail id")


def _resolve_of(target: str, did: str, details: dict) -> str | None:
    """`of` entry for the detail `did`: the same template in did's plan wording, or a full id."""
    m = SUFFIX.search(did)
    if m and f"{target}_{m.group(1)}" in details:
        return f"{target}_{m.group(1)}"
    return target if target in details else None


def apply(data: dict, facts: dict | None = None, rules: dict | None = None) -> None:
    """Validate FACTS/RULES against the built graph, then write data["facts"] and details[id]["rule"].
    `facts` / `rules` replace FACTS / RULES (tests)."""
    facts = FACTS if facts is None else facts
    rules = RULES if rules is None else rules
    errors: list[str] = []
    details = data["details"]
    factors = {f["id"]: f for f in data.get("factors", [])}
    covs = {c["id"] for c in data.get("coverages", [])}
    events = {e["id"] for e in data.get("events", [])}

    # facts
    for fid in factors:
        if fid not in facts:
            errors.append(f"fact: ปัจจัย {fid} ไม่มีใน FACTS (ต้องมี ask)")
    for fid, f in facts.items():
        where = f"fact {fid}"
        if not isinstance(f, dict):
            errors.append(f"{where}: ต้องเป็น dict")
            continue
        unknown = set(f) - {"name", "ask", "yes", "no", "open", "implies", "by_cov", "events"}
        if unknown:
            errors.append(f"{where}: ไม่รู้จัก {', '.join(sorted(unknown))}")
        if fid not in factors and not (isinstance(f.get("name"), str) and f["name"].strip()):
            errors.append(f"{where}: ไม่ใช่ปัจจัยในกราฟ จึงต้องมี name")
        if not (isinstance(f.get("ask"), str) and f["ask"].strip()):
            errors.append(f"{where}: ต้องมี ask")
        sides = [k for k in ("yes", "no") if isinstance(f.get(k), str) and f[k].strip()]
        if len(sides) == 1 or (f.get("open") is True and not sides):
            errors.append(f"{where}: ข้อเท็จจริงที่ถามกลับต้องมี yes และ no")
        if "open" in f and not isinstance(f["open"], bool):
            errors.append(f"{where}: open ต้องเป็น true/false")
        for k, v in (f.get("implies") or {}).items():
            if k not in facts or k == fid or not isinstance(v, bool):
                errors.append(f"{where}: implies {k}={v!r} ผิด (ต้องเป็น fact อื่นที่มีอยู่ = true/false)")
        for k, v in (f.get("by_cov") or {}).items():
            if k not in covs or not isinstance(v, bool):
                errors.append(f"{where}: by_cov {k}={v!r} ผิด (ต้องเป็นความคุ้มครองที่มีอยู่ = true/false)")
        for ev in f.get("events") or []:
            if ev not in events:
                errors.append(f"{where}: ไม่มีเหตุการณ์ {ev}")

    # rules: a full detail id overrides its template
    chosen: dict[str, str] = {}
    for key, rule in rules.items():
        where = f"rule {key}"
        hits = [d for d in details if d == key or template(d) == key]
        if not hits:
            errors.append(f"{where}: ไม่มี detail {key} หรือ {key}_<แผน>")
        if not isinstance(rule, dict) or set(rule) - {"partial"} != {"when", "effect"}:
            errors.append(f"{where}: ต้องมี when และ effect เท่านั้น (partial ใส่หรือไม่ก็ได้)")
            continue
        if "partial" in rule and rule["partial"] is not True:
            errors.append(f"{where}: partial ใส่ได้เฉพาะ true")
        _check_when(rule["when"], f"{where}.when", facts, errors)
        _check_effect(rule["effect"], f"{where}.effect", rule["when"], errors)
        for d in hits:
            if d not in chosen or d == key:
                chosen[d] = key
    for key in NOT_ANNOTATED if rules is RULES else ():
        if not any(d == key or template(d) == key for d in details):
            errors.append(f"NOT_ANNOTATED {key}: ไม่มี detail นี้")
        if key in rules:
            errors.append(f"NOT_ANNOTATED {key}: มี rule อยู่แล้ว")

    out: dict[str, dict] = {}
    if not errors:
        for d, key in chosen.items():
            eff = dict(rules[key]["effect"])
            if "of" in eff:
                of = []
                for t in eff["of"]:
                    r = _resolve_of(t, d, details)
                    if r is None:
                        errors.append(f"rule {key} ({d}): of {t} ไม่มี detail ในแผนเดียวกัน")
                    elif r == d:
                        errors.append(f"rule {key} ({d}): of ชี้ไปที่ตัวเอง")
                    else:
                        of.append(r)
                eff["of"] = of
            out[d] = {"when": rules[key]["when"], "effect": eff, **({"partial": True} if rules[key].get("partial") else {})}
        for d, r in out.items():
            for t in r["effect"].get("of", []):
                if t not in out:
                    errors.append(f"rule {chosen[d]} ({d}): of {t} ไม่มี rule จึงไม่มีอะไรให้ยกเลิก")
                elif out[t]["effect"]["type"] not in ("exclude", "deductible", "limit"):
                    errors.append(f"rule {chosen[d]} ({d}): of {t} ต้องเป็น exclude / deductible / limit")

    if errors:
        raise ValueError("\n".join(errors))

    rows = []
    order = [f for f in factors if f in facts] + [f for f in facts if f not in factors]
    for fid in order:
        f = facts[fid]
        row = {"id": fid, "name": f.get("name") or factors[fid]["name"], "ask": f["ask"],
               "factor": fid in factors, "open": bool(f.get("open"))}
        for k in ("yes", "no", "implies", "by_cov", "events"):
            if f.get(k):
                row[k] = f[k]
        rows.append(row)
    data["facts"] = rows
    for d, r in out.items():
        details[d]["rule"] = r
