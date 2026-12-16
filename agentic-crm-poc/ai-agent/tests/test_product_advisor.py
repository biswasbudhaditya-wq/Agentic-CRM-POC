import unittest
from unittest.mock import Mock, patch
from uuid import UUID
from time import sleep

from agent.product_advisor import (ACTIVE_SECONDS, ADVISOR_TOOLS, AdvisorError, ProductAdvisor,
                                   guard_budget_basis, parse_proposal, question_for_needs, validate_needs)
from agent.sessions import CsrSession


CUSTOMER = UUID("a0000000-0000-4000-8000-000000000001")
ACCOUNT = UUID("a0000000-0000-4000-8002-000000000001")
NEEDS = {"connectionType": "POSTPAID", "allowSharedData": False,
         "guaranteedLineQuotaRequired": False,
         "budget": {"amount": "600.00", "basis": "RECURRING", "hard": True},
         "lines": [{"lineKey": "L1", "dataGb": {"value": 60, "hard": True},
                    "ott": {"value": "BASIC", "hard": True}}]}
CANDIDATE = {"candidateRef": "CND-0123456789abcdef", "rank": 1,
             "configuration": {"lines": [{"lineKey": "L1"}]}, "label": "POST-499",
             "price": {"recurringTotal": "588.82", "firstPeriodTotal": "647.82",
                       "components": [{"chargeCode": "RENTAL"}]},
             "verifiedBenefits": ["L1:75 GB data", "L1:BASIC OTT"], "unmetPreferences": []}


def session():
    item = CsrSession("test-session", 10**12)
    item.selected_customer_id, item.selected_account_id = CUSTOMER, ACCOUNT
    item.selected_account_summary = {"id": str(ACCOUNT), "type": "POSTPAID"}
    item.selection_epoch = 3
    return item


class ProductAdvisorTests(unittest.TestCase):
    def setUp(self):
        self.crm, self.model = Mock(), Mock()
        self.advisor = ProductAdvisor(self.crm, self.model)
        self.session = session()

    def test_structured_needs_use_core_and_server_owned_alias(self):
        self.crm.catalog_offerings.return_value = (200, {"catalogRevision": "CAT-DEMO-1"})
        self.crm.match_products.return_value = (200, {"status": "MATCHED", "catalogRevision": "CAT-DEMO-1",
                                                     "needsVersion": 1, "candidates": [CANDIDATE]})
        started = self.advisor.start(self.session, 3, None, NEEDS, "trace")
        self.assertEqual(started["status"], "READY_TO_MATCH")
        result = self.advisor.recommend(self.session, started["runId"], 1, 3, "trace")
        self.assertEqual(result["status"], "RECOMMENDED")
        self.assertEqual(result["recommendedCandidateRef"], CANDIDATE["candidateRef"])
        self.assertEqual(result["executionMode"], "DETERMINISTIC")
        self.assertEqual(self.crm.match_products.call_args.args[3]["version"], 1)
        self.model.chat.assert_not_called()

    def test_message_is_unconfirmed_and_forbidden_tool_stays_inconclusive(self):
        self.model.chat.return_value = {"role": "assistant", "tool_calls": [{"function": {
            "name": "create_order", "arguments": {}}}]}
        result = self.advisor.start(self.session, 3, "Activate a plan", None, "trace")
        self.assertEqual(result["status"], "INCONCLUSIVE")
        self.assertEqual(result["reason"], "MODEL_INVALID_RESPONSE")
        self.assertEqual(ADVISOR_TOOLS[0]["function"]["name"], "submit_needs")
        self.assertEqual(len(ADVISOR_TOOLS), 1)
        self.crm.match_products.assert_not_called()

    def test_model_outage_allows_explicit_structured_fallback(self):
        from agent.ollama_client import ModelUnavailable
        self.model.chat.side_effect = ModelUnavailable()
        initial = self.advisor.start(self.session, 3, "Need postpaid data", None, "trace")
        self.assertEqual((initial["status"], initial["executionMode"]), ("INCONCLUSIVE", "MANUAL_FALLBACK"))
        updated = self.advisor.answer(self.session, initial["runId"], 1, 3, None, NEEDS, "trace")
        self.assertEqual((updated["status"], updated["executionMode"]), ("READY_TO_MATCH", "DETERMINISTIC"))
        self.crm.match_products.assert_not_called()

    def test_stale_scope_and_version_block_dispatch(self):
        started = self.advisor.start(self.session, 3, None, NEEDS, "trace")
        with self.assertRaises(AdvisorError) as old:
            self.advisor.answer(self.session, started["runId"], 9, 3, None, NEEDS, "trace")
        self.assertEqual(old.exception.code, "STALE_ADVISORY")
        self.session.selection_epoch = 4
        with self.assertRaises(AdvisorError) as changed:
            self.advisor.recommend(self.session, started["runId"], 1, 3, "trace")
        self.assertEqual(changed.exception.code, "CONTEXT_CHANGED")
        self.crm.match_products.assert_not_called()

    def test_scope_change_during_model_call_discards_result(self):
        def switch(*args, **kwargs):
            self.session.selection_epoch += 1
            self.session.advisory = None
            return {"role": "assistant", "tool_calls": []}
        self.model.chat.side_effect = switch
        with self.assertRaises(AdvisorError) as changed:
            self.advisor.start(self.session, 3, "Need a plan", None, "trace")
        self.assertEqual(changed.exception.code, "CONTEXT_CHANGED")
        self.crm.match_products.assert_not_called()

    def test_catalog_change_and_crm_outage_are_inconclusive(self):
        self.crm.catalog_offerings.return_value = (200, {"catalogRevision": "CAT-DEMO-1"})
        for result, reason in (((409, {"code": "CATALOG_CHANGED"}), "CATALOG_CHANGED"),
                               ((503, {"code": "DATABASE_UNAVAILABLE"}), "CRM_UNAVAILABLE")):
            with self.subTest(reason=reason):
                self.crm.match_products.return_value = result
                started = self.advisor.start(self.session, 3, None, NEEDS, "trace")
                answer = self.advisor.recommend(self.session, started["runId"], 1, 3, "trace")
                self.assertEqual((answer["status"], answer["reason"], answer["candidates"]),
                                 ("INCONCLUSIVE", reason, []))

    def test_needs_correction_invalidates_candidates_and_active_quote(self):
        started = self.advisor.start(self.session, 3, None, NEEDS, "trace")
        self.session.advisory.candidates = [CANDIDATE]
        self.session.advisory.status = "RECOMMENDED"
        self.session.active_quote = {"id": "old"}
        changed_needs = {**NEEDS, "budget": {**NEEDS["budget"], "amount": "500.00"}}
        updated = self.advisor.answer(self.session, started["runId"], 1, 3, None, changed_needs, "trace")
        self.assertEqual(updated["version"], 2)
        self.assertEqual(updated["candidates"], [])
        self.assertIsNone(self.session.active_quote)
        with self.assertRaises(AdvisorError):
            self.advisor.recommend(self.session, started["runId"], 1, 3, "trace")

    def test_new_run_clears_prior_advisory_quote_summary(self):
        first = self.advisor.start(self.session, 3, None, NEEDS, "trace")
        self.session.active_quote = {"id": "saved-quote"}
        self.session.advisory_quote_bindings["saved-quote"] = (first["runId"], 1)
        self.advisor.start(self.session, 3, None, NEEDS, "trace")
        self.assertIsNone(self.session.active_quote)

    def test_bad_core_candidate_and_overbudget_cannot_be_published(self):
        self.crm.catalog_offerings.return_value = (200, {"catalogRevision": "CAT-DEMO-1"})
        for candidate in ({**CANDIDATE, "candidateRef": "X999"},
                          {**CANDIDATE, "price": {**CANDIDATE["price"], "recurringTotal": "600.01"}}):
            with self.subTest(candidate=candidate):
                self.crm.match_products.return_value = (200, {"status": "MATCHED", "catalogRevision": "CAT-DEMO-1",
                                                             "needsVersion": 1, "candidates": [candidate]})
                started = self.advisor.start(self.session, 3, None, NEEDS, "trace")
                result = self.advisor.recommend(self.session, started["runId"], 1, 3, "trace")
                self.assertEqual(result["status"], "INCONCLUSIVE")
                self.assertEqual(result["candidates"], [])

    def test_soft_budget_excess_is_labeled_not_claimed_within_budget(self):
        self.crm.catalog_offerings.return_value = (200, {"catalogRevision": "CAT-DEMO-1"})
        expensive = {**CANDIDATE, "price": {**CANDIDATE["price"], "recurringTotal": "600.01"}}
        self.crm.match_products.return_value = (200, {"status": "MATCHED", "catalogRevision": "CAT-DEMO-1",
                                                     "needsVersion": 1, "candidates": [expensive]})
        soft = {**NEEDS, "budget": {**NEEDS["budget"], "hard": False}}
        started = self.advisor.start(self.session, 3, None, soft, "trace")
        result = self.advisor.recommend(self.session, started["runId"], 1, 3, "trace")
        self.assertEqual(result["status"], "RECOMMENDED")
        self.assertIn("PREFERRED_BUDGET_EXCEEDED", result["reasonCodes"])
        self.assertNotIn("WITHIN_GROSS_BUDGET", result["reasonCodes"])

    def test_invalid_needs_and_repeated_proposal(self):
        with self.assertRaises(AdvisorError):
            validate_needs({**NEEDS, "budget": {**NEEDS["budget"], "amount": "600"}}, "POSTPAID", 1)
        valid = {"role": "assistant", "tool_calls": [{"function": {"name": "submit_needs", "arguments": {}}}]}
        from agent.ollama_client import ModelInvalidResponse
        with self.assertRaises(ModelInvalidResponse):
            parse_proposal({**valid, "tool_calls": valid["tool_calls"] * 2})
        self.assertIn("gross budget", question_for_needs({
            "connectionType": "POSTPAID", "lines": [{"lineKey": "L1", "dataGb": {"value": 60}}],
            "budget": None}))

    def test_late_model_result_is_discarded(self):
        proposal = {"connectionType": "POSTPAID", "lineCount": 1, "dataGbByLine": [60],
                    "ottTier": "BASIC", "budgetBasis": "RECURRING", "budgetAmount": "600.00",
                    "sharedDataAccepted": "NO", "guaranteedLineQuota": "NO",
                    "spareDataPreferred": "UNKNOWN", "roamingRequired": "NO",
                    "roamingZone": "UNKNOWN", "needsChanged": False}
        def delayed(*args, **kwargs):
            sleep(0.02)
            return {"role": "assistant", "tool_calls": [{"function": {
                "name": "submit_needs", "arguments": proposal}}]}
        self.model.chat.side_effect = delayed
        with patch("agent.product_advisor.ACTIVE_SECONDS", 0.005):
            result = self.advisor.start(self.session, 3, "Need a plan", None, "trace")
        self.assertEqual(result["status"], "INCONCLUSIVE")
        self.assertEqual(result["reason"], "ACTIVE_LIMIT_REACHED")
        self.assertEqual(result["needs"], {})

    def test_extracted_budget_basis_remains_unconfirmed_and_unknown_requires_clarification(self):
        for basis in ("RECURRING", "FIRST_PERIOD", "UNKNOWN"):
            with self.subTest(basis=basis):
                proposal = {"connectionType": "POSTPAID", "lineCount": 1, "dataGbByLine": [20],
                            "ottTier": "UNKNOWN", "budgetBasis": basis, "budgetAmount": "500.00",
                            "sharedDataAccepted": "UNKNOWN", "guaranteedLineQuota": "UNKNOWN",
                            "spareDataPreferred": "UNKNOWN", "roamingRequired": "UNKNOWN",
                            "roamingZone": "UNKNOWN", "needsChanged": False}
                self.model.chat.return_value = {"role": "assistant", "tool_calls": [{"function": {
                    "name": "submit_needs", "arguments": proposal}}]}
                period = {"RECURRING": "per month", "FIRST_PERIOD": "first bill", "UNKNOWN": ""}[basis]
                result = self.advisor.start(self.session, 3, "One line needs 20 GB, INR 500.00 " + period, None, "trace")
                self.assertEqual(result["status"], "NEEDS_CLARIFICATION")
                budget = result["needs"]["budget"]
                self.assertEqual(budget["basis"] if budget else None, None if basis == "UNKNOWN" else basis)
                if basis == "UNKNOWN":
                    self.assertIn("gross budget", result["question"])
                result = self.advisor.recommend(self.session, result["runId"], result["version"], 3, "trace")
                self.assertEqual(result["status"], "NEEDS_CLARIFICATION")
                self.crm.match_products.assert_not_called()

    def test_budget_period_guard_rejects_missing_conflicting_and_wrong_model_basis(self):
        for text, proposed, accepted in (
                ("gross monthly cap 650", "RECURRING", "RECURRING"),
                ("650 every 30 days", "RECURRING", "RECURRING"),
                ("gross 30-day budget 650", "RECURRING", "RECURRING"),
                ("first bill limit 650", "FIRST_PERIOD", "FIRST_PERIOD"),
                ("upfront total 650", "FIRST_PERIOD", "FIRST_PERIOD"),
                ("650 gross", "RECURRING", "UNKNOWN"),
                ("monthly or first-period; undecided", "FIRST_PERIOD", "UNKNOWN"),
                ("each month", "FIRST_PERIOD", "UNKNOWN"),
                ("monthly", "UNKNOWN", "UNKNOWN")):
            with self.subTest(text=text, proposed=proposed):
                original = {"budgetBasis": proposed, "budgetAmount": "650.00"}
                result = guard_budget_basis(original, text)
                self.assertEqual(result["budgetBasis"], accepted)
                self.assertEqual(result["budgetAmount"], "650.00")
                self.assertEqual(original["budgetBasis"], proposed)


if __name__ == "__main__":
    unittest.main()
