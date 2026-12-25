"""Run: python -I -m unittest discover -s ingest/tests -v   (from the project root)

rules.apply(): validation of FACTS / RULES against the graph (C1)."""
import copy
import json
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HERE / "knowledge"))
import rules  # noqa: E402

DATA_JS = HERE.parent / "public" / "js" / "data.js"


def graph():
    """the smallest graph shape apply() reads"""
    det = lambda kind: {"kind": kind, "name": kind, "desc": "", "clauses": [], "tech": ""}  # noqa: E731
    return {
        "details": {"ex_t1": det("excl"), "ex_t5": det("excl"), "exc_t1": det("exc"), "exc_t5": det("exc"),
                    "ded_t1": det("ded"), "cmi_x": det("excl")},
        "factors": [{"id": "drunk", "name": "เมา"}, {"id": "named", "name": "ระบุชื่อ"}],
        "coverages": [{"id": "col"}, {"id": "flood"}],
        "events": [{"id": "evt_a"}],
    }


FACTS = {
    "drunk": {"ask": "เมาไหมคะ"},
    "named": {"ask": "ระบุชื่อไหมคะ", "open": True, "yes": "ระบุชื่อ", "no": "ไม่ระบุชื่อ", "implies": {"policy": True}},
    "policy": {"name": "กรมธรรม์ระบุชื่อ", "ask": "แบบระบุชื่อไหมคะ", "open": True, "yes": "แบบระบุชื่อ", "no": "ไม่ใช่แบบระบุชื่อ", "by_cov": {"flood": True}, "events": ["evt_a"]},
}
RULES = {
    "ex": {"when": {"any": ["drunk", {"all": ["policy", {"not": "named"}]}]}, "effect": {"type": "exclude"}},
    "exc": {"when": "named", "effect": {"type": "restore", "of": ["ex"]}},
    "ded": {"when": {"any": ["drunk", "policy"]}, "effect": {"type": "deductible", "amount": 2000, "each": True}},
    "cmi_x": {"when": {"all": []}, "effect": {"type": "exclude"}},
}


def run(facts=None, rules_=None, data=None):
    data = data or graph()
    rules.apply(data, facts=FACTS if facts is None else facts, rules=RULES if rules_ is None else rules_)
    return data


def errors(**kw):
    try:
        run(**kw)
    except ValueError as e:
        return str(e)
    raise AssertionError("apply() did not raise")


class Ok(unittest.TestCase):
    def test_writes_facts_and_rules(self):
        d = run()
        self.assertEqual([f["id"] for f in d["facts"]], ["drunk", "named", "policy"])
        self.assertEqual(d["facts"][0], {"id": "drunk", "name": "เมา", "ask": "เมาไหมคะ", "factor": True, "open": False})
        self.assertFalse(d["facts"][2]["factor"])
        self.assertEqual(d["facts"][2]["by_cov"], {"flood": True})
        self.assertEqual(d["details"]["ex_t5"]["rule"]["effect"], {"type": "exclude"})
        # `of` names a template and resolves to the detail with the same suffix
        self.assertEqual(d["details"]["exc_t5"]["rule"]["effect"]["of"], ["ex_t5"])
        self.assertEqual(d["details"]["ded_t1"]["rule"]["effect"]["amount"], 2000)
        self.assertIn("rule", d["details"]["cmi_x"])   # a detail id without a plan suffix is its own template

    def test_full_id_overrides_template(self):
        r = dict(RULES, ex_t5={"when": "named", "effect": {"type": "exclude"}})
        d = run(rules_=r)
        self.assertEqual(d["details"]["ex_t5"]["rule"]["when"], "named")
        self.assertEqual(d["details"]["ex_t1"]["rule"]["when"], RULES["ex"]["when"])

    def test_real_rules_validate_against_built_graph(self):
        if not DATA_JS.exists():
            self.skipTest("public/js/data.js not built")
        src = DATA_JS.read_text(encoding="utf-8")
        data = json.loads(src[src.index("const DATA = ") + len("const DATA = "):].rstrip().rstrip(";"))
        for d in data["details"].values():
            d.pop("rule", None)
        rules.apply(data)
        self.assertEqual(len([f for f in data["facts"] if f["factor"]]), len(data["factors"]))
        for d in data["details"].values():
            if "rule" in d:
                self.assertIn(d["rule"]["effect"]["type"], rules.EFFECTS)


class Invalid(unittest.TestCase):
    def test_unknown_fact_in_when(self):
        e = errors(rules_=dict(RULES, ex={"when": {"all": ["drunk", {"not": "sober"}]}, "effect": {"type": "exclude"}}))
        self.assertIn("sober", e)

    def test_template_without_detail(self):
        e = errors(rules_=dict(RULES, nothing={"when": "drunk", "effect": {"type": "exclude"}}))
        self.assertIn("nothing", e)

    def test_malformed_when(self):
        for bad in ({"all": "drunk"}, {"xor": ["drunk"]}, {"any": []}, 5, {"all": ["drunk"], "any": ["named"]}):
            with self.subTest(when=bad):
                e = errors(rules_=dict(RULES, ex={"when": bad, "effect": {"type": "exclude"}}))
                self.assertIn("rule ex", e)

    def test_partial(self):
        d = run(rules_=dict(RULES, ex=dict(RULES["ex"], partial=True)))
        self.assertIs(d["details"]["ex_t5"]["rule"]["partial"], True)
        self.assertNotIn("partial", d["details"]["exc_t5"]["rule"])
        self.assertIn("partial", errors(rules_=dict(RULES, ex=dict(RULES["ex"], partial="yes"))))

    def test_extend(self):
        d = run(rules_=dict(RULES, ex={"when": "drunk", "effect": {"type": "extend"}}, exc={"when": "named", "effect": {"type": "exclude"}}))
        self.assertEqual(d["details"]["ex_t5"]["rule"]["effect"], {"type": "extend"})
        self.assertIn("rule ex", errors(rules_=dict(RULES, ex={"when": "drunk", "effect": {"type": "extend", "amount": 5}})))

    def test_bad_effect(self):
        cases = [{"type": "ban"}, {"type": "deductible", "amount": "2000"}, {"type": "deductible", "amount": True},
                 {"type": "deductible"}, {"type": "restore"}, {"type": "exclude", "amount": 5}]
        for eff in cases:
            with self.subTest(effect=eff):
                self.assertIn("rule ded", errors(rules_=dict(RULES, ded={"when": "drunk", "effect": eff})))

    def test_each_needs_any(self):
        e = errors(rules_=dict(RULES, ded={"when": "drunk", "effect": {"type": "deductible", "amount": 1, "each": True}}))
        self.assertIn("each", e)

    def test_restore_target_must_exist_and_have_a_rule(self):
        self.assertIn("of nope", errors(rules_=dict(RULES, exc={"when": "named", "effect": {"type": "restore", "of": ["nope"]}})))
        r = {k: v for k, v in RULES.items() if k != "ex"}
        self.assertIn("ไม่มี rule", errors(rules_=r))

    def test_every_factor_needs_a_fact(self):
        f = {k: v for k, v in FACTS.items() if k != "drunk"}
        self.assertIn("drunk", errors(facts=f, rules_={"exc": RULES["exc"], "ex": {"when": "named", "effect": {"type": "exclude"}}}))

    def test_bad_fact_entries(self):
        f = copy.deepcopy(FACTS)
        f["policy"].pop("name")
        f["named"]["implies"] = {"ghost": True}
        f["drunk"]["by_cov"] = {"moon": True}
        f["drunk"]["events"] = ["evt_none"]
        e = errors(facts=f)
        for word in ("policy", "ghost", "moon", "evt_none"):
            self.assertIn(word, e)

    def test_open_facts_say_both_sides(self):
        for side in ("yes", "no"):
            f = copy.deepcopy(FACTS)
            f["named"].pop(side)
            self.assertIn("named", errors(facts=f))
        f = copy.deepcopy(FACTS)
        f["policy"].pop("yes"), f["policy"].pop("no")
        self.assertIn("policy", errors(facts=f))
        self.assertEqual(run()["facts"][1]["no"], "ไม่ระบุชื่อ")

    def test_all_problems_in_one_error(self):
        r = dict(RULES, ex={"when": "sober", "effect": {"type": "ban"}}, nothing={"when": "drunk", "effect": {"type": "exclude"}})
        e = errors(rules_=r)
        for word in ("sober", "ban", "nothing"):
            self.assertIn(word, e)


if __name__ == "__main__":
    unittest.main()
