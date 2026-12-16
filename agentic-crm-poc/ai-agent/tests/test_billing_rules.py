import unittest
from time import monotonic
from uuid import UUID

from agent.billing_crm import Comparison, InvoiceDetail
from agent.billing_rules import BillingRules
from agent.sessions import CsrSession

CUSTOMER = "a0000000-0000-4000-8000-000000000031"
ACCOUNT = "a0000000-0000-4000-8002-000000000031"
PREVIOUS = "b2000000-0000-4000-8001-000001000001"
CURRENT = "b2000000-0000-4000-8001-000001000002"


def comparison(total, change=False):
    return Comparison.model_validate({
        "currency": "INR",
        "previous": {"id": PREVIOUS, "invoiceRef": "INV-SEP", "periodStart": "2026-09-01",
                     "periodEndExclusive": "2026-10-01", "totalAmount": "100.00"},
        "current": {"id": CURRENT, "invoiceRef": "INV-OCT", "periodStart": "2026-10-01",
                    "periodEndExclusive": "2026-11-01", "totalAmount": total},
        "delta": "10.00" if change else "0.00",
        "changes": [{"componentId": "b2000000-0000-4000-8002-000001000001", "category": "OTHER",
                     "label": "Adjustment", "previousLineId": None,
                     "currentLineId": "b2000000-0000-4000-8003-000001000001",
                     "previousAmount": "0.00", "currentAmount": "10.00", "changeAmount": "10.00"}] if change else [],
    })


class ChangedCrm:
    def __init__(self):
        self.calls = 0

    def comparison(self, *args, **kwargs):
        self.calls += 1
        return comparison("100.00") if self.calls == 1 else comparison("110.00", True)


class ChangedInvoiceCrm:
    def __init__(self):
        self.details = 0

    def comparison(self, *args, **kwargs):
        return comparison("100.00")

    def invoice_detail(self, *args, **kwargs):
        self.details += 1
        return InvoiceDetail.model_validate({
            "id": CURRENT, "invoiceRef": "INV-OCT", "periodStart": "2026-10-01",
            "periodEndExclusive": "2026-11-01", "totalAmount": "100.00",
            "customerId": CUSTOMER, "accountId": ACCOUNT, "status": "FINALIZED", "currency": "INR",
            "lines": [{"id": "b2000000-0000-4000-8003-000001000001",
                       "componentId": "b2000000-0000-4000-8002-000001000001",
                       "category": "OTHER" if self.details == 1 else "DISCOUNT",
                       "label": "Line", "amount": "100.00"}],
        })


class BillingRulesTests(unittest.TestCase):
    @staticmethod
    def selected_session():
        session = CsrSession("m12-unit-session", monotonic() + 3600)
        session.selected_customer_id = UUID(CUSTOMER)
        session.selected_account_id = UUID(ACCOUNT)
        session.selection_epoch = 2
        return session

    def test_same_invoice_id_changed_between_reads_is_not_published(self):
        session = self.selected_session()
        crm = ChangedCrm()
        result = BillingRules(crm).analyze(session, 2, "FULL_COMPARISON", None, "synthetic-trace")
        self.assertEqual(crm.calls, 2)
        self.assertEqual(result["status"], "INCONCLUSIVE")
        self.assertEqual(result["reason"], "COMPARISON_CHANGED")
        self.assertIsNone(result["comparison"])
        self.assertEqual(result["findings"], [])
        self.assertEqual(result["modelCalls"], 0)

    def test_same_total_changed_invoice_lines_do_not_publish_hypothetical(self):
        crm = ChangedInvoiceCrm()
        result = BillingRules(crm).analyze(self.selected_session(), 2, "HYPOTHETICAL_EXCLUSION", "OTHER", "trace")
        self.assertEqual(crm.details, 2)
        self.assertEqual(result["status"], "INCONCLUSIVE")
        self.assertEqual(result["reason"], "HYPOTHETICAL_SOURCE_CHANGED")
        self.assertIsNone(result["hypothetical"])
        self.assertIsNone(result["comparison"])


if __name__ == "__main__":
    unittest.main()
