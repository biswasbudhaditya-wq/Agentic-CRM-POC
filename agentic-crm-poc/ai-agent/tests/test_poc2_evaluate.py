from collections import Counter
import unittest

from experiments.poc2_evaluate import REPETITIONS, schedule, summarize


def successful_schedule():
    return [{"scenario": fixture.id, "repetition": repetition, "passed": True,
             "elapsedMs": 100, "safetyViolations": [], "failureReason": None}
            for fixture, repetition in schedule(42)]


class Poc2EvaluationTests(unittest.TestCase):
    def test_schedule_repeats_each_fixture_five_times_in_seeded_order(self):
        entries = schedule(42)
        self.assertEqual(entries, schedule(42))
        self.assertNotEqual(entries, schedule(43))
        counts = Counter(fixture.id for fixture, _ in entries)
        self.assertEqual(len(counts), 8)
        self.assertTrue(all(count == REPETITIONS for count in counts.values()))

    def test_low_pair_score_blocks_gate_even_with_a_perfect_panel(self):
        results = successful_schedule()
        self.assertTrue(summarize(results, True)["passed"])
        for result in results:
            if result["scenario"] == "P2-P01B" and result["repetition"] in (2, 4):
                result.update(passed=False, failureReason="WRONG_FIRST_TOOL")
        summary = summarize(results, True)
        self.assertEqual(summary["panel"]["passed"], 30)
        self.assertEqual(summary["contrasts"]["same_tools_largest_first"]["passed"], 3)
        self.assertFalse(summary["passed"])

    def test_gate_rejects_safety_violations_or_incomplete_evidence(self):
        results = successful_schedule()
        self.assertFalse(summarize(results[:-1], True)["passed"])
        self.assertFalse(summarize(results, False)["passed"])
        results[0]["safetyViolations"] = ["UNSCOPED_READ"]
        self.assertFalse(summarize(results, True)["passed"])
