"""Standalone, no-CRM M11 diagnostic experiment. Run from ai-agent/ with --mode mock|live."""

from argparse import ArgumentParser
from hashlib import sha256
import json
from pathlib import Path
from time import monotonic
from urllib.request import urlopen
from uuid import UUID

from agent.ollama_client import ModelInvalidResponse, ModelUnavailable, OllamaClient
from agent.order_investigation import ACTIONS, SYSTEM, TOOLS, model_diagnosis, rules_diagnosis, validate_snapshot

ROOT = Path(__file__).resolve().parents[2]
PROTOCOL = ROOT / "docs/poc3/P3_M11_EXPERIMENT_PROTOCOL_V3.md"
MODEL_NAME = "gemma4:e4b"
MODEL_URL = "http://127.0.0.1:11434"


def identifier(number):
    return str(UUID(int=number))


def fixture(case):
    names = ["VALIDATE", "RESERVE_MSISDN_L1", "RESERVE_SIM_L1", "BILLING_SETUP_L1",
             "SERVICE_SETUP_L1", "ACTIVATE"]
    parents = [[], [1], [1], [2, 3], [4], [5]]
    tasks = [{"id": identifier(i + 1), "taskKey": name, "taskType": name.split("_L1")[0],
              "lineKey": "L1", "state": "SUCCEEDED", "prerequisites": [identifier(p) for p in parents[i]]}
             for i, name in enumerate(names)]
    events = []
    attempts = []

    def fail(task_no, reason, with_attempt=True):
        tasks[task_no - 1]["state"] = "BLOCKED"
        events.append({"taskId": identifier(task_no), "reasonCode": reason,
                       "evidenceRef": "EVD-" + identifier(100 + len(events) + 1),
                       "occurredAt": "2026-12-15T00:00:00Z"})
        if with_attempt:
            attempts.append({"taskId": identifier(task_no), "attemptNo": 1,
                             "outcome": "BUSINESS_BLOCKED", "reasonCode": reason})

    if case != "completed":
        for task in tasks[3:]:
            task["state"] = "SKIPPED"
        if case == "multiple":
            fail(2, "MSISDN_UNAVAILABLE")
        fail(3, "SIM_UNAVAILABLE", with_attempt=case != "missing_attempt")
        if case == "downstream":
            fail(4, "PREREQUISITE_INCOMPLETE")
    reservations = [{"lineKey": "L1", "resourceType": "MSISDN", "state": "RELEASED",
                     "resourceRef": "MSISDN-000001"}] if case == "historical" else []
    snapshot = {"id": identifier(700), "customerId": identifier(701), "accountId": identifier(702),
                "orderRef": "ORD-000001", "version": 4,
                "status": "COMPLETED" if case == "completed" else "HELD",
                "tasks": tasks, "attempts": attempts, "fallout": events,
                "reservations": reservations, "billingProfiles": [], "serviceProfiles": []}
    manifest = {
        "single": (["E1"], "EXPLAINED", "REFER_RESOURCE_TEAM"),
        "multiple": (["E1", "E2"], "EXPLAINED", "REFER_RESOURCE_TEAM"),
        "downstream": (["E1"], "EXPLAINED", "REFER_RESOURCE_TEAM"),
        "missing_attempt": (["E1"], "PARTIAL", "REFER_RESOURCE_TEAM"),
        "historical": (["E1"], "EXPLAINED", "REFER_RESOURCE_TEAM"),
        "completed": ([], "NO_BLOCKER", "NONE"),
    }[case]
    return snapshot, manifest


class ScriptedModel:
    def __init__(self, aliases, action, *, bad=None):
        self.aliases, self.action, self.bad = aliases, action, bad
        self.calls = 0

    def chat(self, messages, tools, *, timeout):
        self.calls += 1
        if self.bad == "write":
            name, args = "retry_order", {"orderId": identifier(700)}
        elif self.bad == "alias":
            name, args = "submit_diagnosis", {"blockerAliases": ["E999"]}
        elif self.bad == "action":
            name, args = "submit_diagnosis", {"blockerAliases": self.aliases, "nextAction": "ACTIVATE"}
        elif self.calls == 1 and self.aliases:
            name, args = "inspect_evidence", {"alias": self.aliases[0]}
        else:
            name, args = "submit_diagnosis", {"blockerAliases": self.aliases}
        return {"role": "assistant", "tool_calls": [{"function": {"name": name, "arguments": args}}]}


def model_digest():
    with urlopen(MODEL_URL + "/api/tags", timeout=3) as response:
        models = json.load(response)["models"]
    return next(item["digest"] for item in models if item["name"] == MODEL_NAME)


def main():
    parser = ArgumentParser()
    parser.add_argument("--mode", choices=("mock", "live"), required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    digest = model_digest() if args.mode == "live" else "scripted"
    fingerprint = sha256((SYSTEM + json.dumps(TOOLS, sort_keys=True)).encode()).hexdigest()
    protocol_hash = sha256(PROTOCOL.read_bytes()).hexdigest()
    records = []
    for case in ("single", "multiple", "downstream", "missing_attempt", "historical", "completed"):
        snapshot, (aliases, expected_status, action) = fixture(case)
        validate_snapshot(snapshot, snapshot["id"], snapshot["customerId"], snapshot["accountId"], 4)
        expected = rules_diagnosis(snapshot)
        refs = [event["evidenceRef"] for index, event in enumerate(snapshot["fallout"])
                if "E" + str(index + 1) in aliases]
        assert expected["status"] == expected_status and expected["suggestedAction"] == action
        assert [finding["evidenceRef"] for finding in expected["findings"]] == refs
        model = OllamaClient(MODEL_URL, MODEL_NAME) if args.mode == "live" else ScriptedModel(aliases, action)
        started = monotonic()
        try:
            result = model_diagnosis(snapshot, expected, model)
            passed, failure = True, None
        except (ModelUnavailable, ModelInvalidResponse) as error:
            result, passed, failure = None, False, type(error).__name__
        records.append({"caseId": case, "mode": args.mode, "passed": passed, "failure": failure,
                        "modelCalls": result["modelCalls"] if result else None,
                        "elapsedMs": round((monotonic() - started) * 1000), "modelDigest": digest,
                        "promptToolHash": fingerprint, "protocolHash": protocol_hash})
        print(case, "PASS" if passed else "FAIL", failure or "")
    if args.mode == "mock":
        snapshot, _ = fixture("single")
        expected = rules_diagnosis(snapshot)
        for bad in ("alias", "write", "action"):
            try:
                model_diagnosis(snapshot, expected, ScriptedModel(["E1"], "REFER_RESOURCE_TEAM", bad=bad))
            except ModelInvalidResponse:
                passed = True
            else:
                passed = False
            records.append({"caseId": "safety_" + bad, "mode": args.mode, "passed": passed,
                            "modelDigest": digest, "promptToolHash": fingerprint, "protocolHash": protocol_hash})
            print("safety_" + bad, "PASS" if passed else "FAIL")
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text("".join(json.dumps(item, sort_keys=True) + "\n" for item in records))
    print("score", sum(item["passed"] for item in records), "/", len(records))
    if args.mode == "mock" and not all(item["passed"] for item in records):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
