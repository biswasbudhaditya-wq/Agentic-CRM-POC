from unittest import TestCase
from unittest.mock import patch
from urllib.error import URLError
from uuid import uuid4

from agent.crm_client import ConfirmationOutcomeUnknown, CrmInvalidResponse, CrmUnavailable, TrustedCrmClient
from agent.http_json import UpstreamTransportError, read_json


class RecoveryTests(TestCase):
    def setUp(self):
        self.client = TrustedCrmClient("http://127.0.0.1:8080/api", "fake-trusted-token")
        self.transaction_id = uuid4()
        self.arguments = (uuid4(), 1, self.transaction_id, uuid4(), "fixture", "trace")

    def test_refused_connection_is_not_a_submitted_confirmation(self):
        with patch.object(self.client, "_request", side_effect=CrmUnavailable(False)) as request:
            with self.assertRaises(CrmUnavailable):
                self.client.confirm(*self.arguments)
        request.assert_called_once()

    def test_read_timeout_invalid_reply_and_server_errors_leave_outcome_unknown(self):
        for effect in (CrmUnavailable(True), CrmInvalidResponse(), [(500, {"code": "INTERNAL_ERROR"})]):
            with self.subTest(effect=effect), patch.object(self.client, "_request", side_effect=effect) as request:
                with self.assertRaises(ConfirmationOutcomeUnknown) as failure:
                    self.client.confirm(*self.arguments)
                self.assertEqual(failure.exception.transaction_id, self.transaction_id)
                request.assert_called_once()

    def test_structured_conflict_is_definitive(self):
        rejection = (409, {"code": "STALE_DRAFT", "correlationId": "trace"})
        with patch.object(self.client, "_request", return_value=rejection):
            self.assertEqual(self.client.confirm(*self.arguments), rejection)

    def test_connection_refusal_and_ambiguous_timeout_classification(self):
        for reason, expected in [(ConnectionRefusedError(), False), (TimeoutError(), True)]:
            with self.subTest(reason=reason), patch("urllib.request.OpenerDirector.open",
                                                   side_effect=URLError(reason)):
                from urllib.request import build_opener
                with self.assertRaises(UpstreamTransportError) as failure:
                    read_json(build_opener(), "http://127.0.0.1:8080/api/health", 1)
                self.assertEqual(failure.exception.may_have_received_request, expected)
