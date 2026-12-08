"""Synthetic, in-memory billing records for the P2-M1 experiment."""

from dataclasses import dataclass, field
from decimal import Decimal

PREVIOUS_START = "2026-09-01"
CURRENT_START = "2026-10-01"
CURRENT_END = "2026-11-01"
PREVIOUS_TOTAL = Decimal("600.00")
CURRENT_TOTAL = Decimal("720.00")
ZERO = Decimal("0.00")


@dataclass(frozen=True)
class Change:
    ref: str
    category: str
    previous: str | None
    current: str | None
    responses: dict = field(default_factory=dict)

    @property
    def delta(self):
        return amount(self.current) - amount(self.previous)

    def comparison_item(self):
        return {"changeRef": self.ref, "category": self.category,
                "previousAmount": str(amount(self.previous)), "currentAmount": str(amount(self.current)),
                "changeAmount": str(self.delta)}


def amount(value):
    return ZERO if value is None else Decimal(value)


@dataclass(frozen=True)
class Fixture:
    id: str
    unchanged: str
    changes: tuple[Change, ...]
    comparison_available: bool = True

    def comparison(self):
        if not self.comparison_available:
            return None
        base = amount(self.unchanged)
        previous = base + sum(amount(change.previous) for change in self.changes)
        current = base + sum(amount(change.current) for change in self.changes)
        if (previous, current) != (PREVIOUS_TOTAL, CURRENT_TOTAL):
            raise ValueError(f"{self.id} invoice lines do not match the comparison totals")
        if len({change.ref for change in self.changes}) != len(self.changes):
            raise ValueError(f"{self.id} has duplicate change references")
        return {"customerRef": "MOCK-CUSTOMER", "accountRef": "MOCK-ACCOUNT", "currency": "INR",
                "previous": {"periodStart": PREVIOUS_START, "periodEndExclusive": CURRENT_START,
                             "totalAmount": str(previous)},
                "current": {"periodStart": CURRENT_START, "periodEndExclusive": CURRENT_END,
                            "totalAmount": str(current)},
                "delta": str(current - previous),
                "changes": [change.comparison_item() for change in self.changes]}


def roaming(total):
    # Two events per line make the usage check exercise a sum.
    first = amount(total) / 2
    return Change("roaming", "ROAMING_USAGE", None, total, {"read_roaming_usage": {
        "previous": [],
        "current": [{"id": "usage-1", "occurredOn": "2026-10-10", "billedAmount": f"{first:.2f}"},
                    {"id": "usage-2", "occurredOn": "2026-10-11",
                     "billedAmount": f"{amount(total) - first:.2f}"}],
    }})


def discount(credit):
    return Change("discount", "DISCOUNT", credit, None, {"read_discount": {"previous": {
        "id": "credit-1", "creditAmount": credit, "validFrom": PREVIOUS_START,
        "validUntilExclusive": CURRENT_START,
    }}})


def recurring(previous, current, *, linked=True):
    responses = {"read_subscription_history": {
        "previous": {"id": "subscription-previous", "monthlyAmount": previous,
                     "effectiveFrom": PREVIOUS_START, "orderChangeId": None},
        "current": {"id": "subscription-current", "monthlyAmount": current,
                    "effectiveFrom": CURRENT_START, "orderChangeId": "order-1" if linked else None},
    }}
    if linked:
        responses["read_order_change"] = {"id": "order-1", "status": "COMPLETED",
                                          "effectiveOn": CURRENT_START,
                                          "fromMonthlyAmount": previous, "toMonthlyAmount": current}
    return Change("plan", "RECURRING", previous, current, responses)


FIXTURES = {fixture.id: fixture for fixture in (
    Fixture("P2-T01", "600.00", (roaming("120.00"),)),
    Fixture("P2-T02", "720.00", (discount("-120.00"),)),
    Fixture("P2-T03", "100.00", (recurring("500.00", "620.00"),)),
    Fixture("P2-T04", "640.00", (roaming("80.00"), discount("-40.00"))),
    Fixture("P2-T05", "50.00", (roaming("150.00"), recurring("550.00", "500.00"),
                               Change("other", "OTHER", None, "20.00"))),
    Fixture("P2-T06", "100.00", (recurring("500.00", "620.00", linked=False),)),
)}

# Keep the component and tool order constant across the two cases.
TOOL_CHOICE_PAIR = (
    Fixture("P2-P01A", "630.00", (roaming("90.00"), discount("-30.00"))),
    Fixture("P2-P01B", "690.00", (roaming("30.00"), discount("-90.00"))),
)
