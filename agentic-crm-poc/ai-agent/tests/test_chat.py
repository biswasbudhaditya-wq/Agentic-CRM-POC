from concurrent.futures import ThreadPoolExecutor
from threading import Event
from time import monotonic
from unittest import TestCase
from unittest.mock import Mock
from uuid import uuid4
import json

from agent.chat import ChatService
from agent.sessions import CsrSession
from agent.tools import InvalidToolCall, REGISTRY, parse_tool_call


def call(name, arguments):
    return {"function": {"name": name, "arguments": arguments}}


class ChatTests(TestCase):
    def setUp(self):
        self.crm = Mock()
        self.model = Mock()
        self.chat = ChatService(self.crm, self.model)
        self.session = CsrSession("fixture-a", monotonic() + 3600)

    def test_rejects_unsupported_malformed_and_multiple_calls_without_crm(self):
        for proposal in [
            call("commit_customer", {"customerId": str(uuid4())}),
            call("search_customer", {"name": "  "}),
            call("search_customer", {"url": "http://127.0.0.1"}),
            call("prepare_customer_creation", {"attributes": {"address": {"unknown": "x"}}}),
            call("update_customer_draft", {"draftId": str(uuid4()), "version": True, "attributes": {"email": None}}),
        ]:
            with self.subTest(proposal=proposal):
                self.model.chat.return_value = {"tool_calls": [proposal]}
                with self.assertRaises(InvalidToolCall):
                    self.chat.turn(self.session, "Example request", "trace")
        self.model.chat.return_value = {"tool_calls": [call("search_customer", {"name": "A"})] * 2}
        with self.assertRaises(InvalidToolCall):
            self.chat.turn(self.session, "Search", "trace")
        self.assertEqual(self.crm.mock_calls, [])

    def test_rejects_foreign_resource_ids_without_crm(self):
        for name, field in [("get_customer_details", "customerId"), ("get_draft_status", "draftId"),
                            ("check_creation_status", "transactionId")]:
            with self.subTest(tool=name):
                self.model.chat.return_value = {"tool_calls": [call(name, {field: str(uuid4())})]}
                with self.assertRaises(InvalidToolCall):
                    self.chat.turn(self.session, "Read record", "trace")
        self.assertEqual(self.crm.mock_calls, [])

    def test_valid_search_writes_selection_only_to_own_session(self):
        customer = uuid4()
        self.model.chat.return_value = {"tool_calls": [call("search_customer", {"name": "Priya"})]}
        data = {"hasMore": False, "items": [{"id": str(customer), "fullName": "Priya Sen"}]}
        self.crm.search.return_value = 200, data
        status, body = self.chat.turn(self.session, "Find Priya", "trace")
        self.assertEqual(status, 200)
        self.assertEqual(body["result"], {"type": "CUSTOMER_SEARCH", "data": data})
        self.crm.search.assert_called_once_with({"name": "Priya"}, "fixture-a", "trace")
        self.assertEqual(self.session.customer_candidates, {customer})
        other = CsrSession("fixture-b", 999999)
        self.assertEqual(self.chat.select_customer(other, customer, "trace")[0], 404)
        self.crm.get_customer.assert_not_called()

    def test_validates_six_tool_shapes_including_partial_draft(self):
        item = str(uuid4())
        cases = {
            "search_customer": {"name": "Meera"},
            "get_customer_details": {"customerId": item},
            "prepare_customer_creation": {"attributes": {"fullName": "Meera"}},
            "update_customer_draft": {"draftId": item, "version": 1, "attributes": {"email": None}},
            "get_draft_status": {"draftId": item},
            "check_creation_status": {"transactionId": item},
        }
        self.assertEqual(set(cases), REGISTRY.keys())
        for name, arguments in cases.items():
            self.assertEqual(parse_tool_call({"tool_calls": [call(name, arguments)]}), (name, arguments))

    def test_unstructured_model_claim_is_never_returned(self):
        self.model.chat.return_value = {"content": "Customer ID: invented"}
        status, body = self.chat.turn(self.session, "Create now", "trace")
        self.assertEqual(status, 200)
        self.assertIsNone(body["result"])
        self.assertNotIn("invented", body["message"])
        self.assertEqual(self.crm.mock_calls, [])

    def test_new_turn_omits_prior_raw_customer_details(self):
        first_id = uuid4()
        self.crm.prepare_draft.return_value = 200, {
            "draftId": str(first_id), "version": 1, "state": "INCOMPLETE",
            "validation": {"missingFields": ["address"], "fieldErrors": []},
        }
        self.model.chat.return_value = {
            "tool_calls": [call("prepare_customer_creation", {"attributes": {"identityRef": "DEMO-PREVIOUS"}})],
        }
        self.chat.turn(self.session, "Previous customer identity DEMO-PREVIOUS", "trace")
        self.model.chat.return_value = {"content": ""}
        self.chat.turn(self.session, "Start a new draft for a different customer", "trace")
        messages = self.model.chat.call_args.args[0]
        self.assertNotIn("DEMO-PREVIOUS", json.dumps(messages))
        self.assertEqual(len(messages), 2)
        self.assertIn(str(first_id), messages[0]["content"])

    def test_slow_inference_allows_selection_and_rejects_stale_tool(self):
        started, release = Event(), Event()
        chosen = uuid4()
        self.session.customer_candidates.add(chosen)
        self.crm.get_customer.return_value = 200, {"id": str(chosen)}

        def model_chat(messages, tools):
            started.set()
            assert release.wait(5)
            return {"tool_calls": [call("search_customer", {"name": "Previous context"})]}

        self.model.chat.side_effect = model_chat
        with ThreadPoolExecutor(max_workers=2) as pool:
            pending = pool.submit(self.chat.turn, self.session, "Find a customer", "trace")
            try:
                self.assertTrue(started.wait(2))
                selection = pool.submit(self.chat.select_customer, self.session, chosen, "trace")
                self.assertEqual(selection.result(timeout=2)[0], 200)
            finally:
                release.set()
            status, body = pending.result(timeout=2)
        self.assertEqual(status, 409)
        self.assertEqual(body["code"], "CHAT_CONTEXT_CHANGED")
        self.crm.search.assert_not_called()

    def test_account_scope_change_discards_inflight_assistant_reply(self):
        started, release = Event(), Event()
        self.session.selected_customer_id = uuid4()

        def model_chat(messages, tools):
            started.set()
            assert release.wait(5)
            return {"content": "old account context"}

        self.model.chat.side_effect = model_chat
        with ThreadPoolExecutor(max_workers=2) as pool:
            pending = pool.submit(self.chat.turn, self.session, "Summarize this account", "trace")
            try:
                self.assertTrue(started.wait(2))
                with self.session.lock:
                    self.session.selected_account_id = uuid4()
                    self.session.selection_epoch += 1
            finally:
                release.set()
            status, body = pending.result(timeout=2)
        self.assertEqual(status, 409)
        self.assertEqual(body["code"], "CHAT_CONTEXT_CHANGED")
        self.assertNotIn("old account context", str(body))

    def test_model_and_tool_logs_include_only_safe_metadata(self):
        secret = "DEMO-LOGS-PRIVATE"
        self.model.chat.return_value = {"tool_calls": [call("search_customer", {"name": secret})]}
        self.crm.search.return_value = 200, {"items": [], "hasMore": False}
        with self.assertLogs("uvicorn.error.crm_agent", level="INFO") as capture:
            self.chat.turn(self.session, secret, "review-trace")
        events = [json.loads(record.getMessage()) for record in capture.records]
        self.assertEqual([event["operation"] for event in events], ["ollama.chat", "search_customer"])
        self.assertEqual([event["outcome"] for event in events], ["tool_proposed", 200])
        for event in events:
            self.assertEqual(set(event), {"operation", "correlationId", "durationMs", "outcome"})
            self.assertEqual(event["correlationId"], "review-trace")
            self.assertGreaterEqual(event["durationMs"], 0)
        self.assertNotIn(secret, "\n".join(capture.output))
