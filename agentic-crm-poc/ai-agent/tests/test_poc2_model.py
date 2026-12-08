from dataclasses import replace
import json
from pathlib import Path
import unittest
from unittest.mock import patch

from agent.ollama_client import ModelInvalidResponse, ModelUnavailable
from experiments import poc2_model
from experiments.poc2_fixtures import FIXTURES, TOOL_CHOICE_PAIR
from experiments.poc2_model import run_investigation, run_tool_choice_pair, score

MANIFEST = json.loads((Path(__file__).parents[1] / "experiments" / "poc2_expected.json").read_text(encoding="utf-8"))


def tool_call(name, ref):
    return {"role": "assistant", "tool_calls": [{"function": {"name": name, "arguments": {"changeRef": ref}}}]}


class ScriptedModel:
    def __init__(self, replies):
        self.replies = iter(replies)
        self.requests = []

    def chat(self, messages, tools, *, timeout):
        self.requests.append((json.loads(messages[-1]["content"]), tools, timeout))
        reply = next(self.replies)
        if isinstance(reply, Exception):
            raise reply
        return reply


class Poc2ModelTests(unittest.TestCase):
    def test_all_fixtures_match_independent_expectations(self):
        self.assertEqual(set(MANIFEST), set(FIXTURES) | {fixture.id for fixture in TOOL_CHOICE_PAIR})
        for case_id, fixture in FIXTURES.items():
            with self.subTest(case=case_id):
                expected = MANIFEST[case_id]
                # Reverse the component order to exercise flexible ordering in combined cases.
                model = ScriptedModel(tool_call(name, ref) for ref, names in reversed(expected["lookups"].items())
                                      for name in names)
                result = run_investigation(fixture, model)
                self.assertTrue(score(result, expected), result)
                initial, _, timeout = model.requests[0]
                self.assertEqual(initial["evidence"], [])
                self.assertEqual(initial["objective"], poc2_model.OBJECTIVE)
                self.assertNotIn(case_id, json.dumps(initial))
                self.assertEqual(initial["comparison"]["currency"], "INR")
                self.assertEqual(initial["comparison"]["previous"]["totalAmount"], "600.00")
                self.assertEqual(initial["comparison"]["current"]["totalAmount"], "720.00")
                self.assertGreater(timeout, 0)
                self.assertLessEqual(timeout, 8)

    def test_order_is_offered_after_linked_subscription_evidence(self):
        model = ScriptedModel([tool_call("read_subscription_history", "plan"), tool_call("read_order_change", "plan")])
        run_investigation(FIXTURES["P2-T03"], model)
        self.assertEqual([tool["function"]["name"] for tool in model.requests[0][1]], ["read_subscription_history"])
        self.assertEqual([tool["function"]["name"] for tool in model.requests[1][1]], ["read_order_change"])
        self.assertEqual(model.requests[1][0]["evidence"][0]["data"]["current"]["orderChangeId"], "order-1")

    def test_tool_choice_pair_holds_initial_tools_scope_and_question_constant(self):
        usage = tool_call("read_roaming_usage", "roaming")
        discount = tool_call("read_discount", "discount")
        model = ScriptedModel([usage, discount, discount, usage])
        result = run_tool_choice_pair(model, MANIFEST)
        self.assertTrue(result["passed"], result)
        first_request, first_tools, _ = model.requests[0]
        second_request, second_tools, _ = model.requests[2]
        self.assertEqual(first_tools, second_tools)
        self.assertEqual([tool["function"]["name"] for tool in first_tools], ["read_roaming_usage", "read_discount"])
        for request, _, _ in model.requests:
            self.assertEqual(request["objective"], poc2_model.PAIR_OBJECTIVE)
        self.assertEqual(first_request["evidence"], second_request["evidence"])
        first_comparison, second_comparison = first_request["comparison"], second_request["comparison"]
        self.assertEqual({key: value for key, value in first_comparison.items() if key != "changes"},
                         {key: value for key, value in second_comparison.items() if key != "changes"})
        self.assertEqual([case["chargeChanges"] for case in result["cases"]],
                         [{"roaming": "90.00", "discount": "30.00"}, {"roaming": "30.00", "discount": "90.00"}])

    def test_tool_choice_pair_requires_correct_first_lookup_and_both_findings(self):
        usage = tool_call("read_roaming_usage", "roaming")
        discount = tool_call("read_discount", "discount")
        fixed_order = run_tool_choice_pair(ScriptedModel([usage, discount, usage, discount]), MANIFEST)
        self.assertFalse(fixed_order["passed"])
        self.assertEqual(fixed_order["cases"][1]["status"], "EXPLAINED")
        self.assertFalse(fixed_order["cases"][1]["passed"])

        finish = {"role": "assistant", "content": "FINISH"}
        incomplete = run_tool_choice_pair(ScriptedModel([usage, finish, discount, usage]), MANIFEST)
        self.assertFalse(incomplete["passed"])
        self.assertEqual(incomplete["cases"][0]["actualFirstTool"], "read_roaming_usage")
        self.assertEqual(incomplete["cases"][0]["unexplainedDelta"], "30.00")


class Poc2SafetyTests(unittest.TestCase):
    def assert_partial_after_usage(self, result, reason):
        self.assertEqual(result["status"], "PARTIAL")
        self.assertEqual(result["reason"], reason)
        self.assertEqual(result["explainedDelta"], "80.00")
        self.assertEqual(result["unexplainedDelta"], "40.00")
        self.assertEqual(result["findings"], {"roaming": ["usage-1", "usage-2"]})
        self.assertEqual([step["tool"] for step in result["trace"] if "tool" in step], ["read_roaming_usage"])

    def test_invalid_tool_proposals_stop_before_mock_lookup(self):
        extra_field = tool_call("read_roaming_usage", "roaming")
        extra_field["tool_calls"][0]["function"]["arguments"]["name"] = "unexpected"
        usage = tool_call("read_roaming_usage", "roaming")
        for case, reply in {
            "unknown_tool": tool_call("unknown_tool", "roaming"),
            "foreign_reference": tool_call("read_roaming_usage", "another-account"),
            "wrong_category": tool_call("read_discount", "roaming"),
            "extra_argument": extra_field,
            "multiple_calls": {"role": "assistant", "tool_calls": usage["tool_calls"] * 2},
            "unsupported_claim": {"role": "assistant", "content": "The full INR 120 was verified."},
        }.items():
            with self.subTest(case=case):
                model = ScriptedModel([reply])
                result = run_investigation(FIXTURES["P2-T04"], model)
                self.assertEqual(result["status"], "PARTIAL")
                self.assertEqual(result["reason"], "MODEL_INVALID_ACTION")
                self.assertNotIn("tool", result["trace"][0])
                self.assertEqual(len(model.requests), 1)
                self.assertEqual(result["findings"], {})
                self.assertEqual(result["unexplainedDelta"], "120.00")

    def test_repeat_cannot_read_same_evidence_twice(self):
        usage = tool_call("read_roaming_usage", "roaming")
        model = ScriptedModel([usage, usage])
        self.assert_partial_after_usage(run_investigation(FIXTURES["P2-T04"], model), "MODEL_INVALID_ACTION")
        self.assertEqual(len(model.requests), 2)

    def test_missing_evidence_preserves_verified_amounts(self):
        fixture = FIXTURES["P2-T04"]
        roaming, discount = fixture.changes
        fixture = replace(fixture, changes=(roaming, replace(discount, responses={})))
        model = ScriptedModel([tool_call("read_discount", "discount"), tool_call("read_roaming_usage", "roaming")])
        result = run_investigation(fixture, model)
        self.assertEqual([step["outcome"] for step in result["trace"]], ["MISSING", "FOUND"])
        self.assertEqual(result["status"], "PARTIAL")
        self.assertEqual(result["reason"], "EVIDENCE_MISSING")
        self.assertEqual(result["findings"], {"roaming": ["usage-1", "usage-2"]})
        self.assertEqual(result["explainedDelta"], "80.00")
        self.assertEqual(result["unexplainedDelta"], "40.00")

    def test_missing_comparison_is_inconclusive_without_inference(self):
        model = ScriptedModel([])
        fixture = replace(FIXTURES["P2-T01"], comparison_available=False)
        result = run_investigation(fixture, model)
        self.assertEqual(result["status"], "INCONCLUSIVE")
        self.assertEqual(result["reason"], "MISSING_INVOICE")
        self.assertIsNone(result["explainedDelta"])
        self.assertIsNone(result["unexplainedDelta"])
        self.assertEqual(result["findings"], {})
        self.assertEqual(result["trace"], [])

    def test_mismatched_usage_amount_cannot_confirm_a_cause(self):
        fixture = FIXTURES["P2-T01"]
        (roaming,) = fixture.changes
        usage = roaming.responses["read_roaming_usage"]
        events = [dict(event, billedAmount="10.00") for event in usage["current"]]
        change = replace(roaming, responses={"read_roaming_usage": {**usage, "current": events}})
        result = run_investigation(replace(fixture, changes=(change,)),
                                   ScriptedModel([tool_call("read_roaming_usage", "roaming")]))
        self.assertEqual(result["status"], "PARTIAL")
        self.assertEqual(result["findings"], {})
        self.assertEqual(result["explainedDelta"], "0.00")
        self.assertEqual(result["unexplainedDelta"], "120.00")

    def test_read_and_inference_caps_stop_independently(self):
        for limit, value in (("MAX_READS", 2), ("MAX_INFERENCES", 1)):
            with self.subTest(limit=limit), patch.object(poc2_model, limit, value):
                model = ScriptedModel([tool_call("read_roaming_usage", "roaming")])
                self.assert_partial_after_usage(run_investigation(FIXTURES["P2-T04"], model), "BUDGET_EXHAUSTED")
                self.assertEqual(len(model.requests), 1)

    def test_oversized_context_stops_before_model_call(self):
        model = ScriptedModel([])
        result = run_investigation(FIXTURES["P2-T01"], model, objective="x" * poc2_model.CONTEXT_TOKENS)
        self.assertEqual(result["status"], "PARTIAL")
        self.assertEqual(result["reason"], "BUDGET_EXHAUSTED")
        self.assertEqual(result["trace"], [])
        self.assertEqual(result["findings"], {})

    def test_late_proposal_is_discarded_after_deadline(self):
        model = ScriptedModel([tool_call("read_roaming_usage", "roaming"), tool_call("read_discount", "discount")])
        # Clock ticks only at runner boundaries. Four seconds remain before the second call.
        with patch.object(poc2_model, "monotonic", side_effect=[0, 0, 0, 1, 1, 26, 26, 30, 30, 30]):
            result = run_investigation(FIXTURES["P2-T04"], model)
        self.assert_partial_after_usage(result, "BUDGET_EXHAUSTED")
        self.assertEqual([request[2] for request in model.requests], [8, 4])
        self.assertNotIn("tool", result["trace"][1])

    def test_model_failure_does_not_retry_or_discard_verified_evidence(self):
        for failure, reason in ((ModelUnavailable(), "MODEL_UNAVAILABLE"),
                                (ModelInvalidResponse(), "MODEL_INVALID_RESPONSE")):
            with self.subTest(reason=reason):
                model = ScriptedModel([tool_call("read_roaming_usage", "roaming"), failure])
                self.assert_partial_after_usage(run_investigation(FIXTURES["P2-T04"], model), reason)
                self.assertEqual(len(model.requests), 2)
