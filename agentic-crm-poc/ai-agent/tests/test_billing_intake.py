import copy
import io
import json
from email.message import Message
from threading import Event, Thread
from time import monotonic
import unittest
from unittest.mock import Mock, patch
from uuid import UUID, uuid4

from agent.billing_crm import (Accounts, BillingCrmClient, BillingRejected, BillingUnavailable, Comparison, CustomerSearch,
                               CustomerSummary, Discount, InvalidBillingResponse, LatestInvoice, Order, Subscriptions, Usage)
from agent.billing_investigation import BillingInvestigations, InvestigationError
from agent.http_json import UpstreamTransportError
from agent.ollama_client import ModelInvalidResponse, ModelUnavailable, OllamaClient
from agent.sessions import CsrSession

CUSTOMER = {"id": str(UUID(int=1)), "customerRef": "CRM-000031", "fullName": "Demo Customer", "mobileMasked": "******0131"}
ACCOUNT = {"id": str(UUID(int=2)), "accountRef": "BA-000031", "status": "ACTIVE"}
OTHER = {"id": str(UUID(int=3)), "accountRef": "BA-000032", "status": "ACTIVE"}
TRACE = str(UUID(int=4))
STEP = str(UUID(int=5))
CONTEXT = {"session": "session-cookie", "trace": TRACE, "step": STEP}
BEFORE = {"id": str(UUID(int=6)), "invoiceRef": "BILL-SEP", "periodStart": "2026-09-01",
          "periodEndExclusive": "2026-10-01", "totalAmount": "600.00"}
AFTER = {"id": str(UUID(int=7)), "invoiceRef": "BILL-OCT", "periodStart": "2026-10-01",
         "periodEndExclusive": "2026-11-01", "totalAmount": "720.00"}
CHANGE = {"componentId": str(UUID(int=8)), "category": "ROAMING_USAGE", "label": "Roaming",
          "previousLineId": None, "currentLineId": str(UUID(int=9)), "previousAmount": "0.00",
          "currentAmount": "120.00", "changeAmount": "120.00"}
COMPARISON = {"currency": "INR", "previous": BEFORE, "current": AFTER, "delta": "120.00", "changes": [CHANGE]}


def search_proposal(tool="search_billing_customers", **arguments):
    return {"role": "assistant", "tool_calls": [{"function": {"name": tool, "arguments": arguments}}]}


class Reply(io.BytesIO):
    def __init__(self, body):
        super().__init__(json.dumps(body).encode())
        self.status = 200
        self.headers = Message()
        self.headers["X-Correlation-Id"] = TRACE
        self.headers["X-Investigation-Step-Id"] = STEP


class BillingClientTests(unittest.TestCase):
    def setUp(self):
        self.client = BillingCrmClient("http://127.0.0.1:8080/api", "billing-only")

    def test_fixed_get_routes_and_trace_headers(self):
        customer, account = CUSTOMER["id"], ACCOUNT["id"]
        invoice, change = AFTER["id"], CHANGE["componentId"]
        order_id = str(UUID(int=10))
        account_path = f"/billing/customers/{customer}/accounts/{account}"
        change_path = f"{account_path}/invoices/{invoice}/changes/{change}"
        orders = {"id": order_id, "status": "COMPLETED", "completedOn": "2026-09-29", "effectiveOn": "2026-10-01",
                  "fromMonthlyAmount": "500.00", "toMonthlyAmount": "620.00"}
        previous = {"id": str(UUID(int=11)), "invoiceId": BEFORE["id"], "planRef": "PLAN", "monthlyAmount": "500.00",
                    "effectiveFrom": BEFORE["periodStart"], "orderChangeId": None}
        current = {**previous, "id": str(UUID(int=12)), "invoiceId": invoice, "monthlyAmount": "620.00",
                   "effectiveFrom": AFTER["periodStart"], "orderChangeId": order_id}
        rows = [
            ("search", ({"name": "A & B"},), "/billing/customers?name=A+%26+B", CustomerSearch,
             {"items": [CUSTOMER], "hasMore": False}),
            ("accounts", (customer,), account_path.rsplit("/", 1)[0], Accounts, {"items": [ACCOUNT]}),
            ("comparison", (customer, account), account_path + "/comparison-snapshot", Comparison, {"comparison": COMPARISON, "revision": "7"}),
            ("latest_invoice", (customer, account), account_path + "/invoices/latest", LatestInvoice, {"currency": "INR", "invoice": AFTER}),
            ("usage", (customer, account, invoice, change), change_path + "/usage", Usage, {"current": [], "previous": []}),
            ("discount", (customer, account, invoice, change), change_path + "/discount", Discount,
             {"previous": {"id": str(UUID(int=13)), "invoiceLineId": CHANGE["currentLineId"], "creditAmount": "-30.00",
                           "validFrom": "2026-09-01", "validUntilExclusive": "2026-10-01"}}),
            ("subscriptions", (customer, account, invoice, change), change_path + "/subscriptions", Subscriptions,
             {"previous": previous, "current": current}),
            ("order", (customer, account, invoice, change, order_id), change_path + f"/orders/{order_id}", Order, orders),
        ]
        for method, args, path, schema, body in rows:
            with self.subTest(method=method), patch.object(self.client._opener, "open", return_value=Reply(body)) as send:
                result = getattr(self.client, method)(*args, **CONTEXT, timeout=10)
                self.assertIsInstance(result, schema)
                self.assertEqual(result.model_dump(), body["comparison"] if method == "comparison" else body)
                request = send.call_args.args[0]
                self.assertEqual(request.full_url, "http://127.0.0.1:8080/api" + path)
                self.assertEqual(request.get_method(), "GET")
                self.assertEqual(send.call_args.kwargs["timeout"], 3)
                self.assertEqual({key.lower(): value for key, value in request.header_items()}, {
                    "authorization": "Bearer billing-only", "accept": "application/json", "x-csr-session": CONTEXT["session"],
                    "x-correlation-id": TRACE, "x-investigation-step-id": STEP,
                })

    def test_rejects_bad_echo_malformed_money_and_unconfigured_or_foreign_destination(self):
        with self.assertRaises(ValueError):
            BillingCrmClient("https://outside.invalid/api", "billing-only")
        response = Reply({"items": [], "hasMore": False})
        response.headers.replace_header("X-Investigation-Step-Id", str(uuid4()))
        with patch.object(self.client._opener, "open", return_value=response):
            with self.assertRaises(InvalidBillingResponse):
                self.client.search({"name": "Demo"}, **CONTEXT)
        wrong = copy.deepcopy(COMPARISON)
        wrong["changes"][0]["changeAmount"] = "119.00"
        with patch.object(self.client._opener, "open", return_value=Reply(wrong)):
            with self.assertRaises(InvalidBillingResponse):
                self.client.comparison(CUSTOMER["id"], ACCOUNT["id"], **CONTEXT)
        with self.assertRaises(BillingUnavailable):
            BillingCrmClient("http://localhost/api", "").search({"name": "Demo"}, **CONTEXT)

    def test_transport_and_business_errors_remain_distinct(self):
        with patch("agent.billing_crm.read_json", side_effect=UpstreamTransportError(True)):
            with self.assertRaises(BillingUnavailable):
                self.client.search({"name": "Demo"}, **CONTEXT)
        rejected = {"code": "BILLING_COMPARISON_UNAVAILABLE", "message": "Unavailable", "reason": "MISSING_INVOICE",
                    "correlationId": TRACE}
        with patch("agent.billing_crm.read_json", return_value=(422, rejected)):
            with self.assertRaises(BillingRejected) as error:
                self.client.comparison(CUSTOMER["id"], ACCOUNT["id"], **CONTEXT)
            self.assertEqual(error.exception.reason, "MISSING_INVOICE")

    def test_dependency_timeouts_and_malformed_replies_do_not_retry(self):
        model = OllamaClient("http://127.0.0.1:11434", "test")
        for dependency, invoke, unavailable, invalid, timeout in (
            (self.client, lambda: self.client.search({"name": "Demo"}, **CONTEXT), BillingUnavailable, InvalidBillingResponse, 3),
            (model, lambda: model.chat([], [], timeout=8), ModelUnavailable, ModelInvalidResponse, 8),
        ):
            with (self.subTest(dependency=type(dependency).__name__),
                  patch.object(dependency._opener, "open", side_effect=TimeoutError) as tcp):
                with self.assertRaises(unavailable):
                    invoke()
                tcp.assert_called_once()
                self.assertEqual(tcp.call_args.kwargs["timeout"], timeout)
                reply = Reply({})
                reply.seek(0)
                reply.write(b"not json")
                reply.seek(0)
                tcp.reset_mock(side_effect=True)
                tcp.return_value = reply
                with self.assertRaises(invalid):
                    invoke()
                tcp.assert_called_once()


class BillingIntakeTests(unittest.TestCase):
    def setUp(self):
        self.session = CsrSession("cookie-a", monotonic() + 3600)
        self.crm = Mock()
        self.crm.search.return_value = CustomerSearch(items=[CustomerSummary(**CUSTOMER)], hasMore=False)
        self.crm.accounts.return_value = Accounts.model_validate({"items": [ACCOUNT]})
        self.crm.comparison.return_value = Comparison.model_validate(COMPARISON)
        self.model = Mock()
        self.model.chat.return_value = search_proposal(customerRef="CRM-000031")
        self.service = BillingInvestigations(self.crm, self.model)

    def start(self, selected=False):
        return self.service.start(self.session, "Why did the bill increase for CRM-000031?", selected, TRACE)

    def choose(self, start, kind="CUSTOMER", item=CUSTOMER, version=None, session=None):
        return self.service.select(session or self.session, start["runId"], version or start["version"], kind, item["id"], TRACE)

    def test_offer_selection_comparison_and_no_follow_up(self):
        self.model.chat.side_effect = [search_proposal(customerRef="CRM-000031"), {"role": "assistant", "content": "FINISH"}]
        offer = self.start()
        self.assertEqual(offer["choices"], {"kind": "CUSTOMER", "items": [CUSTOMER], "hasMore": False})
        self.assertIsNone(offer["comparison"])
        self.crm.accounts.assert_not_called()
        self.crm.comparison.assert_not_called()
        result = self.choose(offer)
        self.assertEqual((result["status"], result["reason"], result["version"]), ("PARTIAL", "MODEL_STOPPED", 2))
        self.assertEqual(result["account"], ACCOUNT)
        self.assertEqual(result["comparison"]["unexplainedDelta"], "120.00")
        self.assertEqual(result["evidence"], [])
        self.assertNotIn("id", result["comparison"]["current"])
        [change] = result["comparison"]["changes"]
        self.assertEqual(set(change), {"changeRef", "category", "label", "previousAmount", "currentAmount", "changeAmount"})
        self.assertEqual(self.session.investigation.change_refs[CHANGE["componentId"]], change["changeRef"])
        self.assertEqual([call[0] for call in self.crm.method_calls], ["search", "accounts", "comparison"])
        self.assertEqual(len({call.kwargs["step"] for call in self.crm.method_calls}), 3)
        self.assertEqual([call.kwargs["trace"] for call in self.crm.method_calls], [TRACE] * 3)
        self.assertEqual(self.model.chat.call_count, 2)
        with self.assertRaises(InvestigationError) as stale:
            self.choose(offer)
        self.assertEqual(stale.exception.code, "INVESTIGATION_CONTEXT_CHANGED")

    def test_latest_bill_waits_for_customer_and_account_selection(self):
        another_customer = CustomerSummary.model_validate({**CUSTOMER, "id": str(UUID(int=100)), "customerRef": "CRM-000032"})
        self.crm.search.return_value = CustomerSearch(items=[CustomerSummary(**CUSTOMER), another_customer], hasMore=False)
        self.crm.accounts.return_value = Accounts.model_validate({"items": [ACCOUNT, OTHER]})
        self.crm.latest_invoice.return_value = LatestInvoice.model_validate({"currency": "INR", "invoice": AFTER})
        self.model.chat.return_value = search_proposal(name=CUSTOMER["fullName"])
        offer = self.service.start(self.session, "What is the latest bill amount for Demo Customer?", False, TRACE)
        self.assertEqual(offer["status"], "NEEDS_CUSTOMER")
        self.assertEqual(len(offer["choices"]["items"]), 2)
        self.crm.accounts.assert_not_called()
        accounts = self.choose(offer)
        self.assertEqual(accounts["status"], "NEEDS_ACCOUNT")
        self.assertNotIn("latestInvoice", accounts)
        with self.assertRaises(InvestigationError) as invalid:
            self.choose(accounts, "ACCOUNT", {"id": str(UUID(int=999))})
        self.assertEqual(invalid.exception.code, "INVALID_SELECTION")
        self.crm.latest_invoice.assert_not_called()
        result = self.choose(accounts, "ACCOUNT", OTHER)
        self.assertEqual((result["status"], result["reason"]), ("LATEST_BILL", "LATEST_INVOICE_FOUND"))
        self.assertEqual(result["latestInvoice"], {"currency": "INR", **{k: v for k, v in AFTER.items() if k != "id"}})
        self.assertEqual(self.crm.latest_invoice.call_args.args, (CUSTOMER["id"], OTHER["id"]))
        self.assertEqual([call[0] for call in self.crm.method_calls], ["search", "accounts", "latest_invoice"])
        self.assertEqual(self.model.chat.call_count, 1)

    def test_latest_bill_returns_no_finalized_invoice_when_empty(self):
        self.session.set_customer_selection(UUID(CUSTOMER["id"]), CUSTOMER)
        self.crm.latest_invoice.return_value = LatestInvoice(currency="INR", invoice=None)
        result = self.service.start(self.session, "What is my latest bill amount?", True, TRACE)
        self.assertEqual((result["status"], result["reason"]), ("INCONCLUSIVE", "NO_FINALIZED_INVOICE"))
        self.assertNotIn("latestInvoice", result)
        self.assertEqual([call[0] for call in self.crm.method_calls], ["accounts", "latest_invoice"])
        self.model.chat.assert_not_called()

    def test_change_questions_with_latest_bill_use_existing_comparison(self):
        self.session.set_customer_selection(UUID(CUSTOMER["id"]), CUSTOMER)
        self.model.chat.return_value = {"role": "assistant", "content": "FINISH"}
        for message in ("Why is my latest bill higher?", "Compare the latest invoice to the previous bill",
                        "How much did my latest bill go up?"):
            with self.subTest(message=message):
                result = self.service.start(self.session, message, True, TRACE)
                self.assertEqual(result["comparison"]["delta"], "120.00")
        self.crm.latest_invoice.assert_not_called()

    def test_versioned_multi_account_choice_and_foreign_session(self):
        self.model.chat.side_effect = [search_proposal(customerRef="CRM-000031"), {"role": "assistant", "content": "FINISH"}]
        self.crm.accounts.return_value = Accounts.model_validate({"items": [ACCOUNT, OTHER]})
        offer = self.start()
        foreign = CsrSession("cookie-b", monotonic() + 3600)
        with self.assertRaises(InvestigationError) as unowned:
            self.choose(offer, session=foreign)
        self.assertEqual(unowned.exception.code, "INVESTIGATION_NOT_FOUND")
        with self.assertRaises(InvestigationError) as unoffered:
            self.choose(offer, item=OTHER)
        self.assertEqual(unoffered.exception.code, "INVALID_SELECTION")
        self.crm.accounts.assert_not_called()
        accounts = self.choose(offer)
        self.assertEqual(accounts["choices"], {"kind": "ACCOUNT", "items": [ACCOUNT, OTHER], "hasMore": False})
        self.crm.comparison.assert_not_called()
        result = self.choose(accounts, "ACCOUNT", OTHER)
        self.assertEqual((result["version"], result["account"]), (3, OTHER))
        self.assertEqual(self.crm.comparison.call_args.args, (CUSTOMER["id"], OTHER["id"]))

    def test_truncated_offer_and_no_eligible_accounts(self):
        matches = [CustomerSummary.model_validate({**CUSTOMER, "id": str(UUID(int=index))}) for index in range(1, 11)]
        self.crm.search.return_value = CustomerSearch(items=matches, hasMore=True)
        self.crm.accounts.return_value = Accounts(items=[])
        offer = self.start()
        self.assertTrue(offer["choices"]["hasMore"])
        self.assertEqual(len(offer["choices"]["items"]), 10)
        self.crm.accounts.assert_not_called()
        result = self.choose(offer)
        self.assertEqual((result["status"], result["reason"]), ("INCONCLUSIVE", "NO_ELIGIBLE_ACCOUNT"))
        self.assertIsNone(result["account"])
        self.crm.comparison.assert_not_called()

    def test_explicit_workspace_selection_and_no_increase(self):
        with self.assertRaises(InvestigationError) as missing:
            self.start(selected=True)
        self.assertEqual(missing.exception.code, "INVESTIGATION_CONTEXT_CHANGED")
        self.session.set_customer_selection(UUID(CUSTOMER["id"]), {**CUSTOMER, "address": {"line1": "private"}})
        self.crm.comparison.return_value = Comparison.model_validate({
            **COMPARISON, "current": {**AFTER, "totalAmount": "600.00"}, "delta": "0.00", "changes": [],
        })
        result = self.start(selected=True)
        self.assertEqual((result["status"], result["reason"]), ("NO_INCREASE", "NO_DISCREPANCY"))
        self.assertEqual(result["customer"], CUSTOMER)
        self.assertIsNone(result["comparison"]["explainedDelta"])
        self.assertIsNone(result["comparison"]["unexplainedDelta"])
        self.model.chat.assert_not_called()
        self.crm.search.assert_not_called()

    def test_no_match_no_criteria_invalid_proposal_and_crm_failures(self):
        self.model.chat.return_value = {"role": "assistant", "content": "FINISH"}
        self.assertEqual(self.start()["reason"], "SEARCH_CRITERIA_REQUIRED")
        self.model.chat.return_value = search_proposal(customerRef="CRM-999999")
        self.assertEqual(self.start()["reason"], "MODEL_INVALID_ACTION")
        self.model.chat.return_value = search_proposal("prepare_customer_creation", name="Demo")
        self.assertEqual(self.start()["reason"], "MODEL_INVALID_ACTION")
        self.crm.search.assert_not_called()
        self.model.chat.return_value = search_proposal(customerRef="CRM-000031")
        self.crm.search.return_value = CustomerSearch(items=[], hasMore=False)
        self.assertEqual(self.start()["reason"], "NO_CUSTOMER_MATCH")
        self.crm.search.side_effect = BillingUnavailable
        self.assertEqual(self.start()["reason"], "DEPENDENCY_UNAVAILABLE")
        self.crm.search.side_effect = InvalidBillingResponse
        self.assertEqual(self.start()["reason"], "DEPENDENCY_INVALID_RESPONSE")
        self.session.set_customer_selection(UUID(CUSTOMER["id"]), CUSTOMER)
        self.crm.comparison.side_effect = BillingRejected("BILLING_COMPARISON_UNAVAILABLE", "MISSING_INVOICE")
        result = self.start(selected=True)
        self.assertEqual((result["status"], result["reason"], result["comparison"]), ("INCONCLUSIVE", "MISSING_INVOICE", None))

    def test_replacement_expiry_and_budget_do_not_dispatch_stale_reads(self):
        old = self.start()
        current = self.start()
        with self.assertRaises(InvestigationError) as superseded:
            self.choose(old)
        self.assertEqual(superseded.exception.code, "INVESTIGATION_NOT_FOUND")
        self.session.investigation.expires_at = monotonic() - 1
        with self.assertRaises(InvestigationError) as expired:
            self.choose(current)
        self.assertEqual(expired.exception.code, "INVESTIGATION_NOT_FOUND")
        latest = self.start()
        self.session.investigation.active_seconds = 30
        self.assertEqual(self.choose(latest)["reason"], "BUDGET_EXHAUSTED")
        self.crm.accounts.assert_not_called()

    def test_in_flight_selection_change_discards_reply_and_blocks_overlap(self):
        entered, release = Event(), Event()
        errors = []

        def accounts(*args, **kwargs):
            entered.set()
            self.assertTrue(release.wait(3))
            return Accounts.model_validate({"items": [ACCOUNT]})

        def select():
            try:
                self.choose(offer)
            except Exception as error:
                errors.append(error)

        self.crm.accounts.side_effect = accounts
        offer = self.start()
        worker = Thread(target=select)
        worker.start()
        try:
            self.assertTrue(entered.wait(3))
            with self.assertRaises(InvestigationError) as busy:
                self.start()
            self.assertEqual(busy.exception.code, "INVESTIGATION_IN_PROGRESS")
            with self.session.lock:
                self.session.set_customer_selection(None)
        finally:
            release.set()
            worker.join(3)
        self.assertEqual([error.code for error in errors], ["INVESTIGATION_CONTEXT_CHANGED"])
        self.crm.comparison.assert_not_called()
