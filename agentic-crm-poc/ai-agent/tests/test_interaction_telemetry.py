import json
from time import monotonic
from unittest import TestCase

from agent.interaction_telemetry import classify, record


class InteractionTelemetryTests(TestCase):
    def test_only_fixed_operation_names_and_safe_fields_are_logged(self):
        secret = "DEMO-PRIVATE-REFERENCE"
        self.assertEqual(classify("/api/manual/customers/" + secret + "/accounts"),
                         ("account_action", "MANUAL"))
        self.assertIsNone(classify("/api/unknown/" + secret))
        with self.assertLogs("uvicorn.error.crm_interactions", level="INFO") as captured:
            record("/api/manual/customers/" + secret + "/accounts", "POST", "trace", monotonic(), 409)
        event = json.loads(captured.records[0].getMessage())
        self.assertEqual(set(event), {"operation", "method", "eventType", "assignedMode", "actualMode",
                                       "outcome", "statusCode", "durationMs", "correlationId"})
        self.assertEqual((event["operation"], event["actualMode"], event["outcome"]),
                         ("account_action", "MANUAL", "FAILED"))
        self.assertNotIn(secret, captured.output[0])

    def test_start_event_has_no_result_or_elapsed_time(self):
        with self.assertLogs("uvicorn.error.crm_interactions", level="INFO") as captured:
            record("/api/workspace", "GET", "trace", monotonic(), None)
        event = json.loads(captured.records[0].getMessage())
        self.assertEqual((event["eventType"], event["outcome"], event["statusCode"], event["durationMs"]),
                         ("STARTED", "STARTED", None, None))

    def test_order_diagnosis_records_fallback_without_order_reference(self):
        self.assertEqual(classify("/api/order-investigations/opaque-run"),
                         ("order_investigation", "UNSPECIFIED"))
        with self.assertLogs("uvicorn.error.crm_interactions", level="INFO") as captured:
            record("/api/order-investigations/opaque-run", "POST", "trace", monotonic(), 200,
                   "AGENTIC", "DETERMINISTIC_FALLBACK")
        event = json.loads(captured.records[0].getMessage())
        self.assertEqual((event["assignedMode"], event["actualMode"]),
                         ("AGENTIC", "DETERMINISTIC_FALLBACK"))
        self.assertNotIn("opaque-run", captured.output[0])
