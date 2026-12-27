"""Selected-account billing analysis with the PoC 2 evidence ledger and no inference."""

from decimal import Decimal
from time import monotonic
from uuid import uuid4

from .billing_crm import BillingRejected, BillingUnavailable, InvalidBillingResponse
from .billing_evidence import CRM_METHODS, ORDER, EvidenceInvalid, EvidenceLedger

MAX_READS = 8
MAX_ACTIVE_SECONDS = 30
SOURCE_TYPES = {
    "ROAMING_USAGE": ["USAGE_EVENT"], "DISCOUNT": ["DISCOUNT_APPLICATION"],
    "RECURRING": ["SUBSCRIPTION_SNAPSHOT", "ORDER_CHANGE"], "OTHER": [],
}
OBJECTIVES = {"FULL_COMPARISON", "CATEGORY", "EVIDENCE_GAPS", "HYPOTHETICAL_EXCLUSION"}


class BillingRuleError(Exception):
    def __init__(self, status, code, message):
        self.status, self.code, self.message = status, code, message


def _money(value):
    return format(value, ".2f")


def _priority(ledger, category=None):
    def score(ref):
        change = ledger.changes[ref]
        amount = Decimal(change.changeAmount)
        return (category is not None and change.category == category, amount > 0, abs(amount))
    return sorted(ledger.changes, key=score, reverse=True)


class BillingRules:
    def __init__(self, crm):
        self._crm = crm

    def analyze(self, session, context_version, objective, category, trace):
        if objective not in OBJECTIVES or (objective in {"CATEGORY", "HYPOTHETICAL_EXCLUSION"}) != (category is not None):
            raise BillingRuleError(400, "INVALID_REQUEST", "Supply a supported objective and its category.")
        if category is not None and category not in SOURCE_TYPES:
            raise BillingRuleError(400, "INVALID_REQUEST", "Supply a supported billing category.")
        with session.lock:
            if session.expires_at <= monotonic():
                raise BillingRuleError(401, "SESSION_REQUIRED", "Open a valid CSR session first.")
            if session.selection_epoch != context_version:
                raise BillingRuleError(409, "STALE_CONTEXT", "The selected billing account changed.")
            if session.selected_customer_id is None or session.selected_account_id is None:
                raise BillingRuleError(409, "CONTEXT_REQUIRED", "Select a customer and billing account first.")
            customer, account, reference = session.selected_customer_id, session.selected_account_id, session.reference
        started = monotonic()
        reads = 0

        def current():
            with session.lock:
                if session.expires_at <= monotonic() or session.selection_epoch != context_version \
                        or session.selected_customer_id != customer or session.selected_account_id != account:
                    raise BillingRuleError(409, "STALE_CONTEXT", "The selected billing account changed.")
            if monotonic() - started >= MAX_ACTIVE_SECONDS:
                raise TimeoutError

        def read(method, *args, revision=None):
            nonlocal reads
            current()
            if reads >= MAX_READS:
                raise TimeoutError
            reads += 1
            result = getattr(self._crm, method)(*args, session=reference, trace=trace,
                                                step=str(uuid4()), timeout=3, **({"revision": revision} if revision is not None else {}))
            current()
            return result

        def response(status, reason, comparison=None, ledger=None, hypothetical=None):
            findings, evidence = ledger.render() if ledger else ([], [])
            explained, residual = ledger.amounts() if ledger else (None, None)
            focus = [] if ledger is None else [ref for ref, change in ledger.changes.items()
                                               if category is None or change.category == category]
            focus_delta = None if ledger is None else _money(sum(
                (Decimal(ledger.changes[ref].changeAmount) for ref in focus), Decimal("0.00")))
            gaps = [] if ledger is None else [{
                "changeRef": ref, "category": ledger.changes[ref].category,
                "amount": ledger.changes[ref].changeAmount,
                "requiredSources": SOURCE_TYPES[ledger.changes[ref].category],
                "outcome": next((outcome for (tool, offered), outcome in reversed(list(ledger.attempts.items())) if offered == ref),
                                "NO_SUPPORTED_READ" if ledger.changes[ref].category == "OTHER" else "NOT_READ"),
            } for ref in ledger.changes if ref not in ledger.confirmed]
            return {"objective": objective, "category": category, "mode": "DETERMINISTIC",
                    "status": status, "reason": reason, "customerId": str(customer), "accountId": str(account),
                    "comparison": comparison.model_dump(mode="json") if comparison else None,
                    "explainedDelta": _money(explained) if explained is not None else None,
                    "unexplainedDelta": _money(residual) if residual is not None else None,
                    "findings": findings, "evidence": evidence, "gaps": gaps, "focusChangeRefs": focus,
                    "focusDelta": focus_delta, "priorityChangeRefs": _priority(ledger, category) if ledger else [],
                    "hypothetical": hypothetical, "crmReads": reads, "modelCalls": 0,
                    "correlationId": trace}

        try:
            comparison = read("comparison", customer, account)
        except BillingRejected as error:
            return response("INCONCLUSIVE", error.reason or error.code)
        except BillingUnavailable:
            return response("INCONCLUSIVE", "DEPENDENCY_UNAVAILABLE")
        except InvalidBillingResponse:
            return response("INCONCLUSIVE", "DEPENDENCY_INVALID_RESPONSE")
        except TimeoutError:
            return response("INCONCLUSIVE", "BUDGET_EXHAUSTED")

        aliases = {f"c{index}": change for index, change in enumerate(comparison.changes, 1)}
        ledger = EvidenceLedger(comparison, aliases)
        invoice_detail = None
        if objective == "HYPOTHETICAL_EXCLUSION":
            try:
                invoice_detail = read("invoice_detail", customer, account, comparison.current.id)
                if invoice_detail.totalAmount != comparison.current.totalAmount:
                    return response("INCONCLUSIVE", "HYPOTHETICAL_SOURCE_CHANGED")
            except (BillingRejected, BillingUnavailable, InvalidBillingResponse, TimeoutError):
                return response("INCONCLUSIVE", "HYPOTHETICAL_SOURCE_UNAVAILABLE")
        stop_reason = None
        for ref in _priority(ledger, category):
            offers = ledger.offers()
            tool = next((name for name, refs in offers.items() if ref in refs), None)
            while tool is not None:
                if reads >= MAX_READS - (2 if invoice_detail is not None else 1):
                    stop_reason = "BUDGET_EXHAUSTED"
                    break
                change = ledger.changes[ref]
                args = (customer, account, comparison.current.id, change.componentId)
                if tool == ORDER:
                    args += (ledger.linked[ref].current.orderChangeId,)
                ledger.attempts[(tool, ref)] = "ATTEMPTED"
                try:
                    evidence = read(CRM_METHODS[tool], *args, revision=comparison.revision)
                    outcome = ledger.accept(tool, ref, evidence)
                except EvidenceInvalid:
                    outcome = "EVIDENCE_INVALID"
                except BillingRejected as error:
                    if error.code in {"BILLING_COMPARISON_CHANGED", "BILLING_COMPARISON_UNAVAILABLE", "BILLING_SCOPE_NOT_FOUND"}:
                        return response("INCONCLUSIVE", "COMPARISON_CHANGED")
                    outcome = ("EVIDENCE_LIMIT" if error.code == "BILLING_EVIDENCE_LIMIT" else
                               "EVIDENCE_MISSING" if error.code == "BILLING_EVIDENCE_UNAVAILABLE" else "EVIDENCE_INVALID")
                except BillingUnavailable:
                    outcome = "FOLLOW_UP_UNAVAILABLE"
                except InvalidBillingResponse:
                    outcome = "EVIDENCE_INVALID"
                except TimeoutError:
                    outcome = "BUDGET_EXHAUSTED"
                ledger.attempts[(tool, ref)] = outcome
                if outcome in {"FOLLOW_UP_UNAVAILABLE", "BUDGET_EXHAUSTED"}:
                    stop_reason = outcome
                    break
                tool = next((name for name, refs in ledger.offers().items() if ref in refs), None)
            if stop_reason:
                break

        try:
            current()
            # A changed invoice with the same ID must not publish mixed follow-up evidence.
            if read("comparison", customer, account) != comparison:
                return response("INCONCLUSIVE", "COMPARISON_CHANGED")
            if invoice_detail is not None and read("invoice_detail", customer, account, comparison.current.id) != invoice_detail:
                return response("INCONCLUSIVE", "HYPOTHETICAL_SOURCE_CHANGED")
        except BillingRejected:
            return response("INCONCLUSIVE", "COMPARISON_CHANGED")
        except (BillingUnavailable, InvalidBillingResponse, TimeoutError):
            return response("INCONCLUSIVE", "COMPARISON_RECHECK_UNAVAILABLE")

        status, reason = ledger.result(stop_reason)
        if Decimal(comparison.delta) <= 0:
            status, reason = "NO_INCREASE", "NO_DISCREPANCY" if Decimal(comparison.delta) == 0 else "BILL_DECREASED"
        hypothetical = None
        if objective == "HYPOTHETICAL_EXCLUSION":
            excluded = sum((Decimal(line.amount) for line in invoice_detail.lines
                            if line.category == category), Decimal("0.00"))
            current_total = Decimal(comparison.current.totalAmount)
            hypothetical = {"kind": "RECORDED_CURRENT_CATEGORY_EXCLUSION", "category": category,
                            "excludedCurrentAmount": _money(excluded),
                            "hypotheticalCurrentTotal": _money(current_total - excluded),
                            "hypotheticalDelta": _money(current_total - excluded - Decimal(comparison.previous.totalAmount)),
                            "label": "Arithmetic exclusion of recorded current-period lines; not an actual invoice, rating, or future charge."}
        return response(status, reason, comparison, ledger, hypothetical)
