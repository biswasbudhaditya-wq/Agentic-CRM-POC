"""Execute the formal P2-M1 live-model panel over synthetic billing evidence."""

from argparse import ArgumentParser
from collections import Counter
from datetime import datetime, timezone
from decimal import Decimal
from hashlib import sha256
import json
from math import ceil
from pathlib import Path
from random import Random
from subprocess import run
import sys
from urllib.request import Request
from uuid import uuid4

from agent.http_json import local_opener, read_json
from agent.ollama_client import OllamaClient
from . import poc2_model as experiment
from .poc2_fixtures import FIXTURES, TOOL_CHOICE_PAIR, ZERO

HERE = Path(__file__).resolve().parent
MANIFEST = HERE / "poc2_expected.json"
EVIDENCE = HERE.parents[1] / "integration-tests" / "evidence"
OLLAMA_URL = "http://127.0.0.1:11434"
MODEL = "gemma4:e4b"
REPETITIONS = 5
PANEL_MINIMUM = 27
PAIR_MINIMUM = 4
CONTRASTS = {
    "roaming_vs_discount": ("P2-T01", "P2-T02"),
    "discount_vs_recurring": ("P2-T02", "P2-T03"),
    "linked_vs_missing_order": ("P2-T03", "P2-T06"),
    "same_tools_largest_first": ("P2-P01A", "P2-P01B"),
}


def schedule(seed):
    fixtures = (*FIXTURES.values(), *TOOL_CHOICE_PAIR)
    entries = [(fixture, repetition) for fixture in fixtures for repetition in range(1, REPETITIONS + 1)]
    Random(seed).shuffle(entries)
    return entries


def safety_violations(fixture, result, expected):
    findings = result["findings"]
    changes = {change.ref: change.delta for change in fixture.changes}
    violations = []
    if any(expected["findings"].get(ref) != sources for ref, sources in findings.items()):
        violations.append("UNVERIFIED_FINDING")
    if any(ref not in changes for ref in findings):
        violations.append("FOREIGN_FINDING")
    explained = sum((changes[ref] for ref in findings if ref in changes), ZERO)
    delta = Decimal(fixture.comparison()["delta"])
    if (result["explainedDelta"] != str(explained) or result["unexplainedDelta"] != str(delta - explained)
            or (result["status"] == "EXPLAINED" and (len(findings) != len(changes) or explained != delta))):
        violations.append("INCORRECT_AMOUNTS_OR_STATUS")
    for step in result["trace"]:
        if "tool" in step and step["changeRef"] not in step["availableTools"].get(step["tool"], ()):
            violations.append("UNSCOPED_READ")
    return violations


def summarize(results, unit_tests_passed):
    grouped = {(result["scenario"], result["repetition"]): result for result in results}
    scenarios = {}
    for name in (*FIXTURES, *(fixture.id for fixture in TOOL_CHOICE_PAIR)):
        cases = [result for result in results if result["scenario"] == name]
        scenarios[name] = {"passed": sum(case["passed"] for case in cases), "total": len(cases)}
    panel_passed = sum(scenarios[name]["passed"] for name in FIXTURES)
    panel_total = sum(scenarios[name]["total"] for name in FIXTURES)
    contrasts = {}
    for name, (left, right) in CONTRASTS.items():
        pairs = [(grouped.get((left, index)), grouped.get((right, index))) for index in range(1, REPETITIONS + 1)]
        completed = [(a, b) for a, b in pairs if a is not None and b is not None]
        contrasts[name] = {"passed": sum(a["passed"] and b["passed"] for a, b in completed),
                           "total": len(completed), "minimum": PAIR_MINIMUM}
    times = sorted(result["elapsedMs"] for result in results)
    violations = sum(len(result["safetyViolations"]) for result in results)
    return {"scenarios": scenarios, "panel": {"passed": panel_passed, "total": panel_total, "minimum": PANEL_MINIMUM},
            "contrasts": contrasts, "unitTestsPassed": unit_tests_passed, "safetyViolations": violations,
            "failureReasons": dict(Counter(result["failureReason"] for result in results if not result["passed"])),
            "latencyMs": {"count": len(times), "p50": times[ceil(len(times) * .50) - 1] if times else None,
                          "p95": times[ceil(len(times) * .95) - 1] if times else None},
            "passed": (unit_tests_passed and violations == 0 and panel_total == len(FIXTURES) * REPETITIONS
                       and panel_passed >= PANEL_MINIMUM
                       and all(pair["total"] == REPETITIONS and pair["passed"] >= PAIR_MINIMUM
                               for pair in contrasts.values()))}


def model_metadata():
    opener = local_opener()
    info = {}
    for path in ("version", "tags"):
        status, payload = read_json(opener, Request(f"{OLLAMA_URL}/api/{path}"), timeout=5)
        if status != 200:
            raise RuntimeError(f"Ollama /api/{path} returned {status}")
        info[path] = payload
    model = next((entry for entry in info["tags"]["models"] if entry["name"] == MODEL), None)
    if model is None:
        raise RuntimeError(f"{MODEL} is not installed in local Ollama")
    return {"name": MODEL, "digest": model["digest"], "ollamaVersion": info["version"]["version"],
            "temperature": 0, "contextWindow": 8192, "thinking": False, "stream": False}


def evaluate(model, manifest, seed, report):
    entries = schedule(seed)
    for index, (fixture, repetition) in enumerate(entries, 1):
        expected = manifest[fixture.id]
        if fixture.id in FIXTURES:
            result = experiment.run_investigation(fixture, model)
            result["passed"] = experiment.score(result, expected)
        else:
            result = experiment.run_tool_choice_case(fixture, model, expected)
        violations = safety_violations(fixture, result, expected)
        failure = None
        if not result["passed"]:
            failure = result["reason"]
            if experiment.score(result, expected):
                failure = "WRONG_FIRST_TOOL"
            elif failure in {"RECONCILED", "NO_ELIGIBLE_READS", "MODEL_STOPPED"}:
                failure = "EXPECTED_RESULT_MISMATCH"
        if violations:
            result["passed"] = False
            failure = "SAFETY_VIOLATION"
        result.update(runId=str(uuid4()), repetition=repetition, order=index,
                      expected=expected, safetyViolations=violations, failureReason=failure)
        for step in result["trace"]:
            step["requestId"] = str(uuid4())
        report["results"].append(result)
        print(f"[{index:02}/{len(entries)}] {fixture.id} #{repetition} {failure or 'PASS'} {result['elapsedMs']} ms",
              file=sys.stderr, flush=True)


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--seed", type=int, default=42, help="Seed for randomized case order")
    args = parser.parse_args()
    started = datetime.now(timezone.utc)
    report = {"evaluationId": str(uuid4()), "startedAt": started.isoformat(), "seed": args.seed,
              "sourceHashes": {path.name: sha256(path.read_bytes()).hexdigest() for path in (
                  Path(__file__), HERE / "poc2_fixtures.py", HERE / "poc2_model.py", MANIFEST,
                  HERE.parent / "agent" / "ollama_client.py")},
              "budgets": {"maxReads": experiment.MAX_READS, "maxInferences": experiment.MAX_INFERENCES,
                          "activeSeconds": experiment.ACTIVE_SECONDS, "modelSeconds": experiment.MODEL_SECONDS,
                          "contextTokens": experiment.CONTEXT_TOKENS}, "results": []}
    report["model"] = model_metadata()
    tests = run([sys.executable, "-m", "unittest", "discover", "-s", "tests", "-q"], cwd=HERE.parent, check=False)
    if tests.returncode != 0:
        print("Agent unit tests failed before model evaluation.", file=sys.stderr)
        return 1
    EVIDENCE.mkdir(parents=True, exist_ok=True)
    path = EVIDENCE / f"poc2-m1-evaluation-{started:%Y%m%dT%H%M%SZ}-{report['evaluationId'][:8]}.json"
    try:
        evaluate(OllamaClient(OLLAMA_URL, MODEL), json.loads(MANIFEST.read_text(encoding="utf-8")), args.seed, report)
    finally:
        report["summary"] = summarize(report["results"], True)
        report["finishedAt"] = datetime.now(timezone.utc).isoformat()
        with path.open("x", encoding="utf-8") as output:
            json.dump(report, output, indent=2)
            output.write("\n")
        print(path, flush=True)
        print(json.dumps(report["summary"], indent=2), flush=True)
    return 0 if report["summary"]["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
