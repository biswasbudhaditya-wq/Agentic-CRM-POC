import unittest
from time import monotonic
from uuid import UUID

from agent.order_investigation import OrderInvestigations, OrderInvestigationError, rules_diagnosis
from agent.ollama_client import ModelUnavailable
from agent.sessions import CsrSession
from experiments.poc3_order_diagnostic import ScriptedModel, fixture


class FakeCrm:
    def __init__(self, snapshot):
        self.snapshot = snapshot
        self.reads = []

    def get_order(self, customer, order, session, trace):
        self.reads.append("order")
        return 200, {"id": order, "customerId": customer,
                     "accountId": self.snapshot["accountId"], "version": self.snapshot["version"]}

    def get_order_diagnostic(self, customer, account, order, revision, session, trace):
        self.reads.append("snapshot")
        return 200, self.snapshot


class OfflineModel:
    def chat(self, messages, tools, *, timeout):
        raise ModelUnavailable


class OrderInvestigationTests(unittest.TestCase):
    def setUp(self):
        self.snapshot, _ = fixture("single")
        self.crm = FakeCrm(self.snapshot)
        self.session = CsrSession("synthetic-session", monotonic() + 3600)
        self.session.selected_customer_id = UUID(self.snapshot["customerId"])
        self.session.selected_account_id = UUID(self.snapshot["accountId"])
        self.session.selection_epoch = 3

    def start(self, mode="DETERMINISTIC", model=None):
        return OrderInvestigations(self.crm, model or OfflineModel()).start(
            self.session, self.snapshot["id"], mode, 3, "synthetic-trace")

    def test_root_and_historical_evidence(self):
        for case, count in (("single", 1), ("multiple", 2), ("downstream", 1),
                            ("historical", 1), ("completed", 0)):
            snapshot, _ = fixture(case)
            result = rules_diagnosis(snapshot)
            self.assertEqual(len(result["findings"]), count, case)
            self.assertNotIn("ETA", str(result))

    def test_missing_attempt_is_partial(self):
        snapshot, _ = fixture("missing_attempt")
        result = rules_diagnosis(snapshot)
        self.assertEqual(result["status"], "PARTIAL")
        self.assertFalse(result["findings"][0]["verified"])

    def test_abandoned_attempt_without_fallout_is_inconclusive(self):
        snapshot, _ = fixture("completed")
        snapshot["status"] = "IN_PROGRESS"
        snapshot["attempts"] = [{"taskId": snapshot["tasks"][0]["id"],
                                 "attemptNo": 1, "outcome": "ABANDONED", "reasonCode": "LEASE_EXPIRED"}]
        self.assertEqual(rules_diagnosis(snapshot)["status"], "INCONCLUSIVE")

    def test_deterministic_and_offline_fallback(self):
        result = self.start()
        self.assertEqual(result["executionMode"], "DETERMINISTIC")
        self.assertEqual(self.crm.reads, ["order", "snapshot", "order"])
        fallback = self.start("AGENTIC")
        self.assertEqual(fallback["executionMode"], "DETERMINISTIC_FALLBACK")
        self.assertEqual(fallback["findings"], result["findings"])

    def test_valid_model_and_no_mutation_method(self):
        result = self.start("AGENTIC", ScriptedModel(["E1"], "REFER_RESOURCE_TEAM"))
        self.assertEqual(result["executionMode"], "AI_ASSISTED")
        self.assertEqual(result["modelCalls"], 2)
        self.assertEqual(self.crm.reads, ["order", "snapshot", "order"])

    def test_stale_revision_and_context(self):
        investigations = OrderInvestigations(self.crm, OfflineModel())
        result = investigations.start(self.session, self.snapshot["id"], "DETERMINISTIC", 3, "trace")
        self.snapshot["version"] += 1
        with self.assertRaisesRegex(OrderInvestigationError, "") as raised:
            investigations.get(self.session, result["runId"], "trace")
        self.assertEqual(raised.exception.code, "STALE_ORDER")
        self.snapshot["version"] -= 1
        self.session.selection_epoch += 1
        with self.assertRaises(OrderInvestigationError) as changed:
            investigations.restart(self.session, result["runId"], 1, 3, "trace")
        self.assertEqual(changed.exception.code, "STALE_CONTEXT")

    def test_foreign_account_rejected_before_snapshot(self):
        self.session.selected_account_id = UUID(int=800)
        with self.assertRaises(OrderInvestigationError) as raised:
            self.start()
        self.assertEqual(raised.exception.code, "RESOURCE_NOT_FOUND")
        self.assertEqual(self.crm.reads, ["order"])


if __name__ == "__main__":
    unittest.main()
