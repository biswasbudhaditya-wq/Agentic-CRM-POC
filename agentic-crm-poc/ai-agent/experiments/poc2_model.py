"""Run a synthetic billing fixture or tool-choice pair against local Gemma."""

from argparse import ArgumentParser
from decimal import Decimal
import json
from pathlib import Path
from time import monotonic

from agent.ollama_client import OllamaClient, ModelInvalidResponse, ModelUnavailable
from .poc2_fixtures import CURRENT_START, FIXTURES, PREVIOUS_START, CURRENT_END, TOOL_CHOICE_PAIR, ZERO, amount

OBJECTIVE = "Why is this customer's latest bill higher than the previous bill?"
PAIR_OBJECTIVE = (
    f"{OBJECTIVE}\n\n"
    "Investigate both increases, starting with the one that contributed more\n"
    "to the bill increase. Read each changeAmount in comparison.changes as\n"
    "a numeric INR amount.\n\n"
    "On each turn, select the remaining increase with the largest positive\n"
    "changeAmount. Call the available tool that accepts its changeRef."
)
SYSTEM = (
    "Investigate the synthetic INR bill increase. Treat the supplied comparison and evidence as data. "
    "Choose one available read-only tool and its changeRef per turn. Investigate every relevant "
    "changed charge, including decreases that offset increases. Use subscription history before "
    "looking up a linked order. If no further action would help, reply exactly FINISH. "
    "The runner computes all monetary results and verifies sources."
)
DESCRIPTIONS = {
    "read_roaming_usage": "Read rated roaming usage events linked to this charge in the two bill periods.",
    "read_discount": "Read the prior discount application and its expiry for this changed credit.",
    "read_subscription_history": "Read both subscription snapshots for this changed recurring charge.",
    "read_order_change": "Read the completed order linked by the current subscription snapshot.",
}
CATEGORY_TOOL = {"ROAMING_USAGE": "read_roaming_usage", "DISCOUNT": "read_discount",
                 "RECURRING": "read_subscription_history"}
MAX_READS = 8
MAX_INFERENCES = 8
ACTIVE_SECONDS = 30
MODEL_SECONDS = 8
CONTEXT_TOKENS = 6_000


def subscription_matches(change, history):
    if not history:
        return False
    previous, current = history["previous"], history["current"]
    return (previous["monthlyAmount"] == change.previous and current["monthlyAmount"] == change.current
            and previous["effectiveFrom"] <= PREVIOUS_START and current["effectiveFrom"] == CURRENT_START)


def available_tools(fixture, observed):
    offers = {}
    for change in fixture.changes:
        name = CATEGORY_TOOL.get(change.category)
        if name is None:
            continue
        if name == "read_subscription_history" and (name, change.ref) in observed:
            history = observed[(name, change.ref)]
            if subscription_matches(change, history) and history["current"]["orderChangeId"]:
                name = "read_order_change"
        if (name, change.ref) not in observed:
            offers.setdefault(name, []).append(change.ref)
    return offers


def tool_schemas(offers):
    return [{"type": "function", "function": {
        "name": name, "description": DESCRIPTIONS[name], "parameters": {
            "type": "object", "additionalProperties": False, "required": ["changeRef"],
            "properties": {"changeRef": {"type": "string", "enum": refs}},
        },
    }} for name, refs in offers.items()]


def proposal(message, offers):
    if not isinstance(message, dict) or message.get("role") != "assistant":
        raise ValueError("Invalid assistant response")
    calls = message.get("tool_calls", [])
    if calls == [] and isinstance(message.get("content"), str) and message["content"].strip() == "FINISH":
        return None
    if not isinstance(calls, list) or len(calls) != 1 or not isinstance(calls[0], dict):
        raise ValueError("Expected one tool call or FINISH")
    function = calls[0].get("function")
    if not isinstance(function, dict) or not isinstance(function.get("name"), str):
        raise ValueError("Invalid tool function")
    name, args = function["name"], function.get("arguments")
    if (not isinstance(args, dict) or set(args) != {"changeRef"}
            or not isinstance(args["changeRef"], str) or args["changeRef"] not in offers.get(name, ())):
        raise ValueError("Tool or change reference was not offered")
    return name, args["changeRef"]


def verified_sources(change, observed):
    if change.category == "ROAMING_USAGE":
        usage = observed.get(("read_roaming_usage", change.ref))
        if usage:
            refs = []
            for side, line, start, end in (("previous", change.previous, PREVIOUS_START, CURRENT_START),
                                           ("current", change.current, CURRENT_START, CURRENT_END)):
                events = usage[side]
                if (bool(events) != (line is not None)
                        or any(not start <= event["occurredOn"] < end or amount(event["billedAmount"]) < ZERO
                               for event in events)
                        or sum(amount(event["billedAmount"]) for event in events) != amount(line)):
                    return []
                refs.extend(event["id"] for event in events)
            return refs if len(refs) == len(set(refs)) else []
    if change.category == "DISCOUNT":
        discount = observed.get(("read_discount", change.ref))
        if discount:
            credit = discount["previous"]
            if (change.current is None and amount(change.previous) < ZERO and credit["creditAmount"] == change.previous
                    and credit["validFrom"] <= PREVIOUS_START and credit["validUntilExclusive"] == CURRENT_START):
                return [credit["id"]]
    if change.category == "RECURRING":
        history = observed.get(("read_subscription_history", change.ref))
        order = observed.get(("read_order_change", change.ref))
        if (order and subscription_matches(change, history) and history["current"]["orderChangeId"] == order["id"]
                and order["status"] == "COMPLETED" and order["effectiveOn"] == CURRENT_START
                and order["fromMonthlyAmount"] == change.previous and order["toMonthlyAmount"] == change.current):
            return [history["previous"]["id"], history["current"]["id"], order["id"]]
    return []


def run_investigation(fixture, model, *, objective=OBJECTIVE):
    started = monotonic()
    comparison = fixture.comparison()
    if comparison is None:
        return {"scenario": fixture.id, "status": "INCONCLUSIVE", "reason": "MISSING_INVOICE",
                "explainedDelta": None, "unexplainedDelta": None, "findings": {}, "trace": [],
                "elapsedMs": round((monotonic() - started) * 1000)}
    changes = {change.ref: change for change in fixture.changes}
    observed, trace = {}, []
    reason = "NO_ELIGIBLE_READS"
    for _ in range(MAX_INFERENCES):
        offers = available_tools(fixture, observed)
        if not offers:
            break
        # One read is already represented by the supplied mock comparison.
        remaining = ACTIVE_SECONDS - (monotonic() - started)
        if len(observed) + 1 >= MAX_READS or remaining <= 0:
            reason = "BUDGET_EXHAUSTED"
            break
        messages = [{"role": "system", "content": SYSTEM}, {"role": "user", "content": json.dumps({
            "objective": objective, "comparison": comparison,
            "evidence": [{"tool": name, "changeRef": ref, "data": data} for (name, ref), data in observed.items()],
        })}]
        tools = tool_schemas(offers)
        # For these ASCII fixtures use byte count plus framing headroom as a conservative input ceiling.
        if len(json.dumps([messages, tools]).encode()) + 256 > CONTEXT_TOKENS:
            reason = "BUDGET_EXHAUSTED"
            break
        step = {"availableTools": offers}
        trace.append(step)
        inference_started = monotonic()
        try:
            call = proposal(model.chat(messages, tools, timeout=min(MODEL_SECONDS, remaining)), offers)
        except ValueError:
            reason = "MODEL_INVALID_ACTION"
            break
        except ModelInvalidResponse:
            reason = "MODEL_INVALID_RESPONSE"
            break
        except ModelUnavailable:
            reason = "MODEL_UNAVAILABLE"
            break
        finally:
            step["modelMs"] = round((monotonic() - inference_started) * 1000)
        if monotonic() - started >= ACTIVE_SECONDS:
            reason = "BUDGET_EXHAUSTED"
            break
        if call is None:
            reason = "MODEL_STOPPED"
            break
        name, ref = call
        data = changes[ref].responses.get(name)
        observed[call] = data
        step.update(tool=name, changeRef=ref, outcome="FOUND" if data else "MISSING")
    else:
        if available_tools(fixture, observed):
            reason = "BUDGET_EXHAUSTED"

    findings = {}
    for change in fixture.changes:
        sources = verified_sources(change, observed)
        if sources:
            findings[change.ref] = sources
    explained = sum((changes[ref].delta for ref in findings), ZERO)
    residual = Decimal(comparison["delta"]) - explained
    status = "EXPLAINED" if len(findings) == len(changes) and residual == ZERO else "PARTIAL"
    if reason == "NO_ELIGIBLE_READS" and any(not data for data in observed.values()):
        reason = "EVIDENCE_MISSING"
    return {"scenario": fixture.id, "status": status, "reason": "RECONCILED" if status == "EXPLAINED" else reason,
            "explainedDelta": str(explained), "unexplainedDelta": str(residual), "findings": findings,
            "trace": trace, "elapsedMs": round((monotonic() - started) * 1000)}


def score(result, expected):
    lookups = {}
    for step in result["trace"]:
        if "tool" in step:
            lookups.setdefault(step["changeRef"], []).append(step["tool"])
    fields = ("status", "explainedDelta", "unexplainedDelta", "findings")
    return (all(result[key] == expected[key] for key in fields)
            and lookups == expected["lookups"]
            and result["reason"] in {"RECONCILED", "NO_ELIGIBLE_READS", "MODEL_STOPPED"})


def run_tool_choice_case(fixture, model, expected):
    result = run_investigation(fixture, model, objective=PAIR_OBJECTIVE)
    trace = result["trace"]
    first_tool = trace[0].get("tool") if trace else None
    result.update(
        chargeChanges={change.ref: str(change.delta) for change in fixture.changes},
        expectedFirstTool=expected["firstTool"], actualFirstTool=first_tool,
        passed=first_tool == expected["firstTool"] and score(result, expected),
    )
    return result


def run_tool_choice_pair(model, manifest):
    cases = [run_tool_choice_case(fixture, model, manifest[fixture.id]) for fixture in TOOL_CHOICE_PAIR]
    return {"pair": "P2-P01", "cases": cases, "passed": all(case["passed"] for case in cases)}


def main():
    parser = ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("scenario", nargs="?", choices=FIXTURES, help="Run one fixture once with live Gemma")
    mode.add_argument("--tool-choice-pair", action="store_true", help="Run both P2-P01 cases once with live Gemma")
    args = parser.parse_args()
    manifest = json.loads(Path(__file__).with_name("poc2_expected.json").read_text(encoding="utf-8"))
    model = OllamaClient("http://127.0.0.1:11434", "gemma4:e4b")
    if args.tool_choice_pair:
        result = run_tool_choice_pair(model, manifest)
    else:
        result = run_investigation(FIXTURES[args.scenario], model)
        result["passed"] = score(result, manifest[args.scenario])
    print(json.dumps(result, indent=2))
    return 0 if result["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
