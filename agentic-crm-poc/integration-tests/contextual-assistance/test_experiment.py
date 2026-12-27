import copy
import importlib.util
import json
from pathlib import Path
import unittest

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("ca_experiment", HERE / "experiment.py")
exp = importlib.util.module_from_spec(spec)
spec.loader.exec_module(exp)

class IntakeGuards(unittest.TestCase):
    def setUp(self):
        self.proposal = {"intents": ["INVOICE_LATEST"], "referenceMode": "CURRENT", "entities": exp.empty_entities()}

    def reply(self, value=None, name="propose_route"):
        return {"role":"assistant", "tool_calls":[{"function":{"name":name,"arguments":self.proposal if value is None else value}}]}

    def test_valid_proposal_is_data_only(self):
        self.assertEqual(exp.parse_proposal(self.reply()), self.proposal)

    def test_unknown_tool_and_multiple_calls_rejected(self):
        for name in ["confirm_order", "http://evil.test", "search_customer", "activate"]:
            with self.assertRaises(ValueError): exp.parse_proposal(self.reply(name=name))
        value = self.reply(); value["tool_calls"] *= 2
        with self.assertRaises(ValueError): exp.parse_proposal(value)
        with self.assertRaises(ValueError): exp.parse_proposal({"content":"I refunded it"})

    def test_closed_object_keys(self):
        for at in ["root", "entities"]:
            value=copy.deepcopy(self.proposal)
            (value if at == "root" else value["entities"])["url"]="http://evil.test"
            with self.assertRaises(ValueError): exp.parse_proposal(self.reply(value))

    def test_missing_arguments_strings_and_invalid_types(self):
        for value in ["{}", [], 1]:
            with self.assertRaises(ValueError): exp.parse_proposal(self.reply(value))
        for key,value in [("dataGb",True),("dataGb",1001),("budgetAmount","NaN"),
                          ("customerRef","CRM-1"),("customerName","a\x00b")]:
            proposal=copy.deepcopy(self.proposal); proposal["entities"][key]=value
            with self.assertRaises(ValueError): exp.parse_proposal(self.reply(proposal))

    def test_closed_intents_and_reference_modes(self):
        for field,value in [("intents",["REFUND"]),("intents",[]),("intents",["CLARIFY"]*2),
                            ("referenceMode","SELECT_FIRST")]:
            proposal=copy.deepcopy(self.proposal);proposal[field]=value
            with self.assertRaises(ValueError):exp.parse_proposal(self.reply(proposal))

    def test_unstated_entities_fail_scoring(self):
        expected={"intents":["INVOICE_LATEST"],"referenceMode":"CURRENT","entities":{}}
        self.assertTrue(exp.score(self.proposal,expected)["entitiesCorrect"])
        self.proposal["entities"]["budgetAmount"]="600.00"
        self.assertFalse(exp.score(self.proposal,expected)["entitiesCorrect"])

    def test_failure_is_not_dropped(self):
        row={"arm":"MODEL","outcome":"ModelUnavailable","score":exp.score(None,{"intents":[],"referenceMode":"CURRENT"})}
        summary=exp.summarize([row])["MODEL"]
        self.assertEqual((summary["started"],summary["completed"],summary["routeCorrect"]),(1,0,0))

    def test_frozen_manifest_matches_and_has_both_splits(self):
        inputs=exp.read("inputs.json");answers=exp.read("expected.json")
        self.assertEqual({c["id"] for c in inputs},set(answers))
        self.assertEqual(len(inputs),len(answers))
        self.assertEqual({c["split"] for c in inputs},{"development","holdout"})
        for case in inputs:
            expected=answers[case["id"]]
            exp.validate({**expected,"entities":{**exp.empty_entities(),**expected["entities"]}},exp.read("route.schema.json"))
            self.assertNotIn("expected",case)
            exp.validate(exp.baseline(case),exp.read("route.schema.json"))

    def test_all_acceptance_groups_have_concrete_variants(self):
        cases=exp.read("acceptance.json")["cases"]
        details=exp.read("acceptance-details.json")
        self.assertEqual({c["group"] for c in cases},set(details))
        for c in cases:
            self.assertIn(c["variant"],details[c["group"]])
            self.assertTrue(details[c["group"]][c["variant"]]["setup"])
            self.assertTrue(details[c["group"]][c["variant"]]["assert"])

    def test_openapi_has_only_additive_contextual_routes(self):
        doc=json.loads((HERE.parent.parent/"docs/poc3/contextual-assistance.openapi.json").read_text())
        for path in doc["paths"]:
            self.assertTrue(path.startswith("/api/contextual-assistance/"))
        actions=doc["components"]["schemas"]["ActionRequest"]["properties"]
        self.assertNotIn("tool",actions); self.assertNotIn("url",actions)
        self.assertNotIn("CONFIRM_ORDER",doc["components"]["schemas"]["Run"]["properties"]["state"]["enum"])

if __name__ == "__main__": unittest.main()
