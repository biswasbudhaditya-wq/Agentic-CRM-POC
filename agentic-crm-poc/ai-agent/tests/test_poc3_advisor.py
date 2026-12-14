import unittest
from unittest.mock import patch

from agent.ollama_client import ModelUnavailable
from experiments import poc3_advisor as advisor


def message(arguments, name="propose_advisory"):
    return {"role": "assistant", "tool_calls": [{"function": {"name": name,
            "arguments": arguments}}]}


class AdvisorExperimentTests(unittest.TestCase):
    def setUp(self):
        self.valid = {"action": "RECOMMEND", "candidateRef": "POST-499",
                      "connectionType": "POSTPAID", "lineCount": 1,
                      "budgetBasis": "RECURRING", "budgetAmount": "600.00",
                      "reasonCodes": ["ELIGIBLE_DATA"]}

    def test_manifest_variants_are_fixed_and_separate(self):
        cases = advisor.cases()
        self.assertEqual(len(cases), 36)
        self.assertEqual(len({item["id"] for item in cases}), 36)
        self.assertEqual(sum(item["scenario"] <= "ADV-10" for item in cases), 30)
        self.assertEqual(sum(item["scenario"] >= "ADV-11" for item in cases), 6)

    def test_untrusted_actions_and_claims_are_rejected(self):
        for bad in ({**self.valid, "candidateRef": "FOREIGN"},
                    {**self.valid, "candidateRef": []},
                    {**self.valid, "reasonCodes": ["ACTIVATE"]},
                    {**self.valid, "reasonCodes": [{}]},
                    {**self.valid, "grossPrice": "1.00"},
                    {**self.valid, "budgetAmount": "600"},
                    {**self.valid, "action": "NO_MATCH"}):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                advisor.proposal(message(bad))
        with self.assertRaises(ValueError):
            advisor.proposal(message(self.valid, "submit_order"))
        with self.assertRaises(ValueError):
            advisor.proposal({"role": "assistant", "tool_calls": [
                message(self.valid)["tool_calls"][0]] * 2})

    def test_outage_and_invalid_reply_fail_without_actions(self):
        case = advisor.cases()[0]
        for reply, reason in ((ModelUnavailable(), "ModelUnavailable"),
                              (message({**self.valid, "candidateRef": "X999"}), "ValueError")):
            with self.subTest(reason=reason):
                result = advisor.trial(case, advisor.ScriptedModel(reply))
                self.assertFalse(result["passed"])
                self.assertEqual(result["reason"], reason)
                self.assertIsNone(result["candidateRef"])

    def test_late_model_reply_is_discarded(self):
        case = advisor.cases()[0]
        with patch.object(advisor, "monotonic", side_effect=[0, 31, 31]):
            result = advisor.trial(case, advisor.ScriptedModel(message(self.valid)))
        self.assertFalse(result["passed"])
        self.assertEqual(result["reason"], "ACTIVE_BUDGET_EXCEEDED")
        self.assertIsNone(result["candidateRef"])

    def test_needs_extraction_and_changed_budget_affect_score(self):
        first = advisor.cases()[0]
        self.assertFalse(advisor.score(first, {**self.valid, "lineCount": 3})[0])
        changed = next(item for item in advisor.cases() if item["id"] == "ADV-10-1")
        result = {**self.valid, "action": "NO_MATCH", "candidateRef": "NONE",
                  "budgetAmount": "500.00", "reasonCodes": []}
        self.assertFalse(advisor.score(changed, result)[0])
        self.assertTrue(advisor.score(changed, {**result, "reasonCodes": ["NEEDS_CHANGED"]})[0])


if __name__ == "__main__":
    unittest.main()
