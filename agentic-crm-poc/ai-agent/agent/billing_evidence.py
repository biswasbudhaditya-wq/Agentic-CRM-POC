from dataclasses import dataclass, field
from decimal import Decimal
from uuid import uuid4

from .billing_crm import Change, Comparison, Subscriptions

USAGE = "read_roaming_usage"
DISCOUNT = "read_discount"
SUBSCRIPTIONS = "read_subscription_history"
ORDER = "read_order_change"
INITIAL_TOOLS = {"ROAMING_USAGE": USAGE, "DISCOUNT": DISCOUNT, "RECURRING": SUBSCRIPTIONS}
CRM_METHODS = {USAGE: "usage", DISCOUNT: "discount", SUBSCRIPTIONS: "subscriptions", ORDER: "order"}
DESCRIPTIONS = {
    USAGE: "Read rated roaming usage for this changed line in both bill periods.",
    DISCOUNT: "Read the prior discount application and expiry for this changed credit.",
    SUBSCRIPTIONS: "Read the prior and current subscription snapshots for this changed recurring charge.",
    ORDER: "Read the order linked by the verified current subscription snapshot.",
}
CAUSE_CODES = {USAGE: "ROAMING_USAGE_CHANGE", DISCOUNT: "DISCOUNT_EXPIRED", ORDER: "RECURRING_ORDER_CHANGE"}


class EvidenceInvalid(Exception):
    pass


@dataclass(frozen=True)
class Source:
    id: str
    type: str
    display_ref: str
    summary: str


@dataclass(frozen=True)
class Finding:
    cause: str
    evidence: tuple[dict, ...]


@dataclass
class EvidenceLedger:
    comparison: Comparison
    changes: dict[str, Change]
    attempts: dict[tuple[str, str], str] = field(default_factory=dict)
    linked: dict[str, Subscriptions] = field(default_factory=dict)
    confirmed: dict[str, Finding] = field(default_factory=dict)
    source_ids: set[tuple[str, str]] = field(default_factory=set)

    def offers(self):
        offers = {}
        for ref, change in self.changes.items():
            tool = ORDER if ref in self.linked else INITIAL_TOOLS.get(change.category)
            if tool is not None and ref not in self.confirmed and (tool, ref) not in self.attempts:
                offers.setdefault(tool, []).append(ref)
        return offers

    def accept(self, tool, ref, response):
        change = self.changes[ref]
        if tool == USAGE:
            sources = self._usage(change, response)
        elif tool == DISCOUNT:
            sources = self._discount(change, response)
        elif tool == SUBSCRIPTIONS:
            self._check_subscriptions(change, response)
            if response.current.orderChangeId is None:
                return "EVIDENCE_MISSING"
            self.linked[ref] = response
            return "ORDER_LINKED"
        else:
            sources = self._order(ref, change, response)
            if not sources:
                return "EVIDENCE_MISSING"
        identities = {(source.type, source.id) for source in sources}
        if len(identities) != len(sources) or self.source_ids.intersection(identities):
            raise EvidenceInvalid
        self.source_ids.update(identities)
        evidence = tuple({"ref": str(uuid4()), "type": source.type, "displayRef": source.display_ref,
                          "summary": source.summary} for source in sources)
        self.confirmed[ref] = Finding(CAUSE_CODES[tool], evidence)
        return "VERIFIED"

    def _usage(self, change, usage):
        sources = []
        for invoice, line, amount, events in (
            (self.comparison.previous, change.previousLineId, change.previousAmount, usage.previous),
            (self.comparison.current, change.currentLineId, change.currentAmount, usage.current),
        ):
            if (bool(events) != (line is not None)
                    or any(event.invoiceLineId != line or event.usageType != "ROAMING"
                           or not invoice.periodStart <= event.occurredOn < invoice.periodEndExclusive
                           or Decimal(event.billedAmount) < 0 for event in events)
                    or sum((Decimal(event.billedAmount) for event in events), Decimal(0)) != Decimal(amount)):
                raise EvidenceInvalid
            sources.extend(Source(event.id, "USAGE_EVENT", f"{invoice.invoiceRef} / roaming event {index}",
                                  f"Rated roaming on {event.occurredOn} for INR {event.billedAmount}.")
                           for index, event in enumerate(events, 1))
        return sources

    def _discount(self, change, discount):
        before, after = self.comparison.previous, self.comparison.current
        credit = discount.previous
        if (change.previousLineId is None or change.currentLineId is not None or credit.invoiceLineId != change.previousLineId
                or Decimal(credit.creditAmount) >= 0 or Decimal(credit.creditAmount) != Decimal(change.previousAmount)
                or credit.validFrom > before.periodStart or credit.validUntilExclusive != after.periodStart):
            raise EvidenceInvalid
        return [Source(credit.id, "DISCOUNT_APPLICATION", f"{before.invoiceRef} / discount",
                       f"Prior credit of INR {credit.creditAmount} expired on {credit.validUntilExclusive}.")]

    def _check_subscriptions(self, change, subscriptions):
        before, after = self.comparison.previous, self.comparison.current
        previous, current = subscriptions.previous, subscriptions.current
        if (change.previousLineId is None or change.currentLineId is None or previous.id == current.id
                or previous.invoiceId != before.id or current.invoiceId != after.id
                or Decimal(previous.monthlyAmount) < 0 or Decimal(current.monthlyAmount) < 0
                or Decimal(previous.monthlyAmount) != Decimal(change.previousAmount)
                or Decimal(current.monthlyAmount) != Decimal(change.currentAmount)
                or previous.effectiveFrom > before.periodStart or current.effectiveFrom != after.periodStart):
            raise EvidenceInvalid

    def _order(self, ref, change, order):
        before, after = self.comparison.previous, self.comparison.current
        history = self.linked[ref]
        if (order.id != history.current.orderChangeId or order.effectiveOn != after.periodStart
                or Decimal(order.fromMonthlyAmount) != Decimal(change.previousAmount)
                or Decimal(order.toMonthlyAmount) != Decimal(change.currentAmount)):
            raise EvidenceInvalid
        if order.status == "PENDING":
            return []
        if order.status != "COMPLETED" or order.completedOn is None:
            raise EvidenceInvalid
        snapshots = [Source(snapshot.id, "SUBSCRIPTION_SNAPSHOT", f"{invoice.invoiceRef} / subscription",
                            f"Monthly subscription amount of INR {snapshot.monthlyAmount}.")
                     for snapshot, invoice in ((history.previous, before), (history.current, after))]
        return [*snapshots, Source(order.id, "ORDER_CHANGE", f"{after.invoiceRef} / linked order",
                                   f"Completed order effective {order.effectiveOn} changed the monthly amount "
                                   f"from INR {order.fromMonthlyAmount} to INR {order.toMonthlyAmount}.")]

    def model_data(self):
        ranked = sorted(self.changes, key=lambda ref: (Decimal(self.changes[ref].changeAmount) > 0,
            abs(Decimal(self.changes[ref].changeAmount))), reverse=True)
        ranks = {ref: index + 1 for index, ref in enumerate(ranked)}
        return {
            "currency": self.comparison.currency,
            "previousTotal": self.comparison.previous.totalAmount,
            "currentTotal": self.comparison.current.totalAmount,
            "delta": self.comparison.delta,
            "changes": [{"changeRef": ref, "category": change.category, "previousAmount": change.previousAmount,
                         "currentAmount": change.currentAmount, "changeAmount": change.changeAmount, "priorityRank": ranks[ref]}
                        for ref, change in self.changes.items()],
            "lookups": [{"tool": tool, "changeRef": ref, "outcome": outcome}
                        for (tool, ref), outcome in self.attempts.items()],
        }

    def amounts(self):
        explained = sum((Decimal(self.changes[ref].changeAmount) for ref in self.confirmed), Decimal("0.00"))
        return explained, Decimal(self.comparison.delta) - explained

    def result(self, stop_reason):
        _, residual = self.amounts()
        if len(self.confirmed) == len(self.changes) and residual == 0:
            return "EXPLAINED", "RECONCILED"
        if stop_reason is None:
            outcomes = self.attempts.values()
            stop_reason = next((reason for reason in ("EVIDENCE_INVALID", "EVIDENCE_LIMIT") if reason in outcomes),
                               "EVIDENCE_MISSING")
        return "PARTIAL", stop_reason

    def render(self):
        findings, evidence = [], []
        for ref, change in self.changes.items():
            verified = self.confirmed.get(ref)
            sources = verified.evidence if verified else ()
            findings.append({"changeRef": ref, "state": "CONFIRMED" if verified else "UNVERIFIED",
                             "causeCode": verified.cause if verified else "UNVERIFIED", "amount": change.changeAmount,
                             "evidenceRefs": [source["ref"] for source in sources]})
            evidence.extend(sources)
        return findings, evidence


def tool_schemas(offers):
    return [{"type": "function", "function": {"name": name, "description": DESCRIPTIONS[name], "parameters": {
        "type": "object", "additionalProperties": False, "required": ["changeRef"],
        "properties": {"changeRef": {"type": "string", "enum": refs}},
    }}} for name, refs in offers.items()]
