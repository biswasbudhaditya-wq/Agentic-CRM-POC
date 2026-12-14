import json
import unittest
from unittest.mock import patch

from experiments import poc3_advisor_v3 as advisor
from experiments.poc3_advisor import cases


class AdvisorV3Tests(unittest.TestCase):
    def case(self, case_id):
        return next(item for item in cases() if item["id"] == case_id)

    def test_unconfirmed_spare_data_cannot_reach_core(self):
        case = self.case("ADV-07-3")
        value = {**advisor.confirmed(case), "spareDataPreferred": "YES"}
        with patch.object(advisor, "core_match") as core:
            self.assertEqual(advisor.decide(case, value),
                             ("CLARIFY", None, None, "CONFIRMATION_MISMATCH"))
            core.assert_not_called()

    def test_unstated_ott_and_budget_basis_are_unknown(self):
        self.assertEqual(advisor.confirmed(self.case("ADV-04-1"))["ottTier"], "UNKNOWN")
        self.assertEqual(advisor.confirmed(self.case("ADV-06-2"))["budgetBasis"], "UNKNOWN")
        value = advisor.confirmed(self.case("ADV-06-2"))
        with patch.object(advisor, "core_match") as core:
            self.assertEqual(advisor.decide(self.case("ADV-06-2"), value),
                             ("CLARIFY", None, None, "MISSING_BUDGET_BASIS"))
            core.assert_not_called()

    def test_trusted_context_is_sent_as_separate_fields(self):
        class CaptureModel:
            def chat(self, messages, tools, *, timeout):
                self.request = json.loads(messages[1]["content"])
                return advisor.wrap(advisor.confirmed(case))

        case = self.case("ADV-05-1")
        model = CaptureModel()
        with patch.object(advisor, "core_match", return_value={"status": "NO_MATCH"}):
            advisor.trial(case, model)
        self.assertEqual(model.request["selectedAccountType"], "POSTPAID")
        self.assertEqual(model.request["confirmedContext"], {"guaranteedLineQuota": "NO"})
        self.assertNotIn("candidateRef", model.request)

    def test_combined_only_line_need_is_clarified_without_model(self):
        case = self.case("ADV-05-3")
        with patch.object(advisor, "core_match") as core:
            result = advisor.trial(case, advisor.ScriptedModel(ValueError("should not be called")))
            self.assertEqual(result["status"], "CLARIFY")
            self.assertEqual(result["source"], "DETERMINISTIC_POLICY")
            self.assertTrue(result["passed"])
            core.assert_not_called()


if __name__ == "__main__":
    unittest.main()
