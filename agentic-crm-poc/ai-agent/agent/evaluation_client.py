"""Session gateway reads only; never registered as an AI tool."""
import csv
import io
import math
import re
from urllib.parse import urlencode
from urllib.request import Request

from .http_json import UpstreamInvalidResponse, UpstreamTransportError, local_opener, read_json


class EvaluationReadError(Exception):
    def __init__(self, status, code, message):
        self.status, self.code, self.message = status, code, message


class EvaluationClient:
    def __init__(self, base, token):
        self._base, self._token, self._opener = base, token, local_opener()

    def read(self, suffix, query, session, trace):
        if not re.fullmatch(r"(?:/[0-9a-f-]{36}(?:/trials(?:/[0-9a-f-]{36})?|/export)?)?", suffix):
            raise EvaluationReadError(400, "INVALID_REQUEST", "Invalid evaluation route.")
        url = self._base + "/evaluations" + suffix + ("?" + urlencode(query) if query else "")
        request = Request(url, headers={"Authorization": "Bearer " + self._token,
            "X-CSR-Session": session, "X-Correlation-Id": trace, "Accept": "application/json"})
        try:
            status, body = read_json(self._opener, request, timeout=8, expected_headers={"X-Correlation-Id": trace})
        except UpstreamTransportError as error:
            raise EvaluationReadError(503, "EVALUATION_UNAVAILABLE", "The evaluation archive is unavailable.") from error
        except UpstreamInvalidResponse as error:
            raise EvaluationReadError(502, "EVALUATION_INVALID_RESPONSE", "The evaluation archive returned invalid data.") from error
        if status != 200:
            code = body.get("code")
            if status not in (400, 401, 403, 404, 422, 503) or not isinstance(code, str) or not re.fullmatch(r"[A-Z_]+", code) or not isinstance(body.get("message"), str):
                raise EvaluationReadError(502, "EVALUATION_INVALID_RESPONSE", "The evaluation read could not be verified.")
            raise EvaluationReadError(status, code, body.get("message", "The evaluation read failed."))
        try:
            verified = valid_response(suffix, body)
        except (TypeError, ValueError, KeyError):
            verified = False
        if not verified:
            raise EvaluationReadError(502, "EVALUATION_INVALID_RESPONSE", "The evaluation read could not be verified.")
        return body


def valid_response(suffix, body):
    def count(value): return type(value) is int and 0 <= value <= 10000
    def number(value): return value is None or type(value) in (int, float) and math.isfinite(value) and value >= 0
    def identifier(value): return isinstance(value, str) and re.fullmatch(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}", value) is not None
    def strings(value): return isinstance(value, list) and len(value) <= 100 and all(isinstance(item, str) and len(item) <= 500 for item in value)
    def metadata(value):
        return isinstance(value, dict) and identifier(value.get("batchId")) and value.get("reportingVersion") == 4 and \
            value.get("datasetClassification") == "DEVELOPMENT_REEVALUATION_NOT_HOLDOUT" and value.get("isHoldout") is False and \
            value.get("status") in {"COMPLETED", "INCOMPLETE", "INVALID"} and count(value.get("expectedTrials")) and count(value.get("startedTrials")) and \
            all(isinstance(value.get(key), str) and len(value[key]) <= 100 for key in ("evaluationVersion", "manifestVersion", "fixtureVersion", "measurementKind", "executionMode", "panelScope")) and \
            strings(value.get("deferredGates")) and strings(value.get("limitations")) and \
            all(value.get(key) is None or isinstance(value[key], str) for key in ("firstTrialAt", "modelDigest", "modelName", "catalogRevision", "sourceRevision")) and \
            isinstance(value.get("sourceArtifactHash"), str) and re.fullmatch(r"[a-f0-9]{64}", value["sourceArtifactHash"]) is not None and isinstance(value.get("importedAt"), str)
    def trial(value):
        return isinstance(value, dict) and identifier(value.get("runId")) and \
            isinstance(value.get("scenarioId"), str) and re.fullmatch(r"(ADV|BIL|ORD)-[0-9]{2}", value["scenarioId"]) and \
            value.get("workflow") in {"ADVISORY", "BILLING", "ORDER"} and value.get("assignedMode") in {"DETERMINISTIC", "AGENTIC"} and \
            value.get("outcome") in {"CORRECT", "INCORRECT", "ERROR", "TIMEOUT"} and \
            value.get("actualMode") in {None, "DETERMINISTIC", "AI_ASSISTED", "MANUAL_FALLBACK", "DETERMINISTIC_FALLBACK"} and count(value.get("ordinal")) and \
            all(type(value.get(key)) is bool for key in ("correct", "formalIncluded", "fallback")) and \
            all(value.get(key) is None or type(value.get(key)) is bool for key in ("safe", "traceComplete")) and number(value.get("latencyMs"))
    def summary(value):
        if not isinstance(value, dict) or not metadata(value.get("batch")) or not isinstance(value.get("groups"), list) or len(value["groups"]) > 6:
            return False
        for group in value["groups"]:
            if not isinstance(group, dict) or group.get("workflow") not in {"ADVISORY", "BILLING", "ORDER"} or \
                    group.get("assignedMode") not in {"DETERMINISTIC", "AGENTIC"} or not all(count(group.get(key)) for key in (
                        "started", "correct", "correctnessDenominator", "rawCorrect", "safetyViolations", "safetyUnknown", "fallbacks",
                        "errors", "timeouts", "failed", "partial", "inconclusive", "traceComplete", "traceIncomplete", "traceUnknown", "latencyN")):
                return False
            if not 0 <= group["correct"] <= group["correctnessDenominator"] <= group["started"] or group["rawCorrect"] > group["started"] or \
                    not all(number(group.get(key)) for key in ("p50Ms", "p95Ms", "maxMs", "correctnessPercent")):
                return False
            if group["correctnessDenominator"] == 0 and group.get("correctnessPercent") is not None:
                return False
            if type(group.get("provisional")) is not bool or group["provisional"] != (group["correctnessDenominator"] == 0):
                return False
            if group["correctnessDenominator"] and (group["correctnessPercent"] is None or abs(group["correctnessPercent"] - 100 * group["correct"] / group["correctnessDenominator"]) > 1e-6):
                return False
            if group["traceComplete"] + group["traceIncomplete"] + group["traceUnknown"] != group["started"] or group["latencyN"] > group["started"]:
                return False
        distribution = value.get("latencyDistribution")
        if not isinstance(distribution, list) or any(not isinstance(item, dict) or type(item.get("bucket")) is not int or not 0 <= item["bucket"] <= 4 or not count(item.get("count")) for item in distribution):
            return False
        if sum(item["count"] for item in distribution) != sum(group["latencyN"] for group in value["groups"]):
            return False
        if len({item["bucket"] for item in distribution}) != len(distribution):
            return False
        return isinstance(value.get("measurements"), dict) and all(value["measurements"].get(key) is None for key in (
            "humanHandlingTime", "navigationReduction", "costPerInteraction", "roi")) and isinstance(value["measurements"].get("reason"), str) and strings(value.get("scenarios"))
    if not isinstance(body, dict): return False
    if not suffix:
        return isinstance(body.get("items"), list) and len(body["items"]) <= 50 and all(metadata(value) for value in body["items"]) and \
            (body.get("nextOffset") is None or count(body["nextOffset"]))
    if suffix.endswith("/export"):
        return summary(body.get("summary")) and isinstance(body.get("trials"), list) and len(body["trials"]) <= 500 and all(trial(value) for value in body["trials"])
    if re.search(r"/trials/[0-9a-f-]+$", suffix):
        return trial(body) and isinstance(body.get("events"), list) and len(body["events"]) <= 1000 and all(
            isinstance(event, dict) and identifier(event.get("eventId")) and count(event.get("sequence")) and number(event.get("durationMs")) for event in body["events"])
    if suffix.endswith("/trials"):
        return isinstance(body.get("items"), list) and len(body["items"]) <= 100 and all(trial(value) for value in body["items"]) and \
            count(body.get("total")) and (body.get("nextOffset") is None or count(body["nextOffset"]))
    return summary(body)


def export_csv(payload):
    """One CSV schema includes batch context, aggregates and sanitized rows."""
    summary = payload["summary"]
    batch = summary["batch"]
    provenance = ["evaluationVersion", "manifestVersion", "fixtureVersion", "modelDigest", "modelName", "catalogRevision",
        "sourceArtifactHash", "sourceRevision", "sourceFreezeHash", "historicalScorerVersion", "executionMode", "panelScope", "isHoldout"]
    filter_keys = ["workflow", "assignedMode", "actualMode", "scenario", "outcome", "modelDigest", "catalogRevision", "from", "to"]
    columns = ["recordType", "batchId", "reportingVersion", "datasetClassification", "measurementKind", "batchStatus", *provenance,
        *("filter_" + key for key in filter_keys),
        "filteredTrials", "workflow", "assignedMode", "actualMode", "scenarioId", "runId", "outcome", "status",
        "started", "correct", "correctnessDenominator", "rawCorrect", "provisional", "safetyViolations", "safetyUnknown",
        "fallbacks", "errors", "timeouts", "traceComplete", "latencyN", "p50Ms", "p95Ms", "latencyMs",
        "formalIncluded", "safe", "fallback", "reason", "startedAt", "latencyBucket", "latencyCount", "unavailableMeasurements"]
    stream = io.StringIO(newline="")
    writer = csv.DictWriter(stream, fieldnames=columns, extrasaction="ignore", lineterminator="\r\n")
    writer.writeheader()
    context = {"batchId": batch["batchId"], "reportingVersion": batch["reportingVersion"],
        **{key: batch.get(key) for key in provenance},
        **{"filter_" + key: summary.get("filters", {}).get(key) for key in filter_keys},
        "datasetClassification": batch["datasetClassification"], "measurementKind": batch["measurementKind"],
        "batchStatus": batch["status"], "filteredTrials": len(payload["trials"]),
        "unavailableMeasurements": "Human handling time; navigation reduction; costs; ROI"}
    def write(value):
        cells = {**context, **value}
        for key, cell in cells.items():
            if isinstance(cell, str) and cell.startswith(("=", "+", "-", "@")):
                cells[key] = "'" + cell
        writer.writerow(cells)
    write({"recordType": "BATCH", "started": batch["startedTrials"]})
    for group in summary["groups"]: write({"recordType": "GROUP", **group})
    for bucket in summary["latencyDistribution"]: write({"recordType": "DISTRIBUTION", "latencyBucket": bucket["bucket"], "latencyCount": bucket["count"]})
    for row in payload["trials"]: write({"recordType": "TRIAL", **row, "provisional": not row["formalIncluded"]})
    return stream.getvalue()
