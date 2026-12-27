from datetime import date
from decimal import Decimal
from ipaddress import ip_address
from typing import Annotated, Literal
from urllib.parse import urlencode, urlsplit
from urllib.request import Request
from uuid import UUID

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, StringConstraints, ValidationError, model_validator

from .http_json import UpstreamInvalidResponse, UpstreamTransportError, local_opener, read_json

STEP_HEADER = "X-Investigation-Step-Id"
CRM_TIMEOUT = 3
COMPARISON_REASONS = frozenset({
    "MISSING_INVOICE", "NONCONSECUTIVE_PERIODS", "UNSUPPORTED_CURRENCY", "INCONSISTENT_TOTALS", "EVIDENCE_LIMIT",
})
_INVOICE_REASONS = frozenset({"UNSUPPORTED_CURRENCY", "INCONSISTENT_TOTALS"})
_REASONS = {"BILLING_COMPARISON_UNAVAILABLE": COMPARISON_REASONS, "BILLING_INVOICE_UNAVAILABLE": _INVOICE_REASONS}
_ERRORS = {
    400: {"INVALID_REQUEST"},
    401: {"INVALID_CREDENTIALS", "SESSION_REQUIRED"},
    404: {"BILLING_SCOPE_NOT_FOUND", "BILLING_EVIDENCE_UNAVAILABLE"},
    409: {"BILLING_COMPARISON_CHANGED"},
    422: {"BILLING_COMPARISON_UNAVAILABLE", "BILLING_INVOICE_UNAVAILABLE", "BILLING_EVIDENCE_LIMIT"},
    500: {"INTERNAL_ERROR"},
    503: {"DATABASE_UNAVAILABLE"},
}


class BillingUnavailable(Exception):
    pass


class InvalidBillingResponse(Exception):
    pass


class BillingRejected(Exception):
    def __init__(self, code, reason=None):
        self.code = code
        self.reason = reason


def _id(value):
    value = str(value)
    if str(UUID(value)) != value:
        raise ValueError("Expected a canonical CRM UUID.")
    return value


def _date(value):
    if date.fromisoformat(value).isoformat() != value:
        raise ValueError("Expected an ISO date.")
    return value


RecordId = Annotated[str, AfterValidator(_id)]
Date = Annotated[str, AfterValidator(_date)]
Amount = Annotated[str, StringConstraints(pattern=r"^-?(0|[1-9][0-9]{0,15})\.[0-9]{2}$")]
MaskedMobile = Annotated[str, StringConstraints(pattern=r"^\*{3,11}[0-9]{4}$")]


class BillingPayload(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class CustomerSummary(BillingPayload):
    id: RecordId
    customerRef: str
    fullName: str
    mobileMasked: MaskedMobile


class CustomerSearch(BillingPayload):
    items: list[CustomerSummary] = Field(max_length=10)
    hasMore: bool

    @model_validator(mode="after")
    def validate_items(self):
        if len({item.id for item in self.items}) != len(self.items) or (self.hasMore and len(self.items) != 10):
            raise ValueError("Invalid billing search result.")
        return self


class AccountSummary(BillingPayload):
    id: RecordId
    accountRef: str
    status: Literal["ACTIVE"]


class Accounts(BillingPayload):
    items: list[AccountSummary]

    @model_validator(mode="after")
    def validate_items(self):
        if len({item.id for item in self.items}) != len(self.items):
            raise ValueError("Duplicate billing accounts.")
        return self


class Invoice(BillingPayload):
    id: RecordId
    invoiceRef: str
    periodStart: Date
    periodEndExclusive: Date
    totalAmount: Amount

    @model_validator(mode="after")
    def validate_month(self):
        start, end = date.fromisoformat(self.periodStart), date.fromisoformat(self.periodEndExclusive)
        if start.day != 1 or end.day != 1 or (end.year - start.year) * 12 + end.month - start.month != 1:
            raise ValueError("Expected a full monthly billing period.")
        return self


class LatestInvoice(BillingPayload):
    currency: Literal["INR"]
    invoice: Invoice | None


class FinalizedInvoice(Invoice):
    customerId: RecordId
    accountId: RecordId
    status: Literal["FINALIZED"]
    currency: Literal["INR"]


class InvoicePage(BillingPayload):
    items: list[FinalizedInvoice] = Field(max_length=50)
    nextCursor: Date | None

    @model_validator(mode="after")
    def validate_page(self):
        periods = [item.periodStart for item in self.items]
        if len(set(periods)) != len(periods) or periods != sorted(periods, reverse=True) \
                or (self.nextCursor is not None and (not self.items or self.nextCursor != periods[-1])):
            raise ValueError("Invalid finalized invoice page.")
        return self


class InvoiceLine(BillingPayload):
    id: RecordId
    componentId: RecordId
    category: Literal["ROAMING_USAGE", "DISCOUNT", "RECURRING", "OTHER"]
    label: str
    amount: Amount


class InvoiceDetail(FinalizedInvoice):
    lines: list[InvoiceLine]

    @model_validator(mode="after")
    def validate_lines(self):
        if len({line.id for line in self.lines}) != len(self.lines) or \
                sum((Decimal(line.amount) for line in self.lines), Decimal(0)) != Decimal(self.totalAmount):
            raise ValueError("Invoice lines do not reconcile.")
        return self


class Change(BillingPayload):
    componentId: RecordId
    category: Literal["ROAMING_USAGE", "DISCOUNT", "RECURRING", "OTHER"]
    label: str
    previousLineId: RecordId | None
    currentLineId: RecordId | None
    previousAmount: Amount
    currentAmount: Amount
    changeAmount: Amount

    @model_validator(mode="after")
    def validate_amounts(self):
        before, after, delta = map(Decimal, (self.previousAmount, self.currentAmount, self.changeAmount))
        if (not delta or after - before != delta or (self.previousLineId is None and before)
                or (self.currentLineId is None and after)):
            raise ValueError("Invalid billing change amounts.")
        return self


class Comparison(BillingPayload):
    revision: str | None = Field(default=None, exclude=True)
    currency: Literal["INR"]
    previous: Invoice
    current: Invoice
    delta: Amount
    changes: list[Change] = Field(max_length=25)

    @model_validator(mode="after")
    def validate_comparison(self):
        line_ids = [line for change in self.changes for line in (change.previousLineId, change.currentLineId) if line]
        components = [change.componentId for change in self.changes]
        order = [(change.category, change.componentId) for change in self.changes]
        delta = Decimal(self.delta)
        if (self.previous.id == self.current.id or self.previous.periodEndExclusive != self.current.periodStart
                or len(line_ids) != len(set(line_ids)) or len(components) != len(set(components)) or order != sorted(order)
                or Decimal(self.current.totalAmount) - Decimal(self.previous.totalAmount) != delta
                or sum((Decimal(change.changeAmount) for change in self.changes), Decimal(0)) != delta):
            raise ValueError("Invalid billing comparison.")
        return self


class ComparisonSnapshot(BillingPayload):
    comparison: Comparison
    revision: Annotated[str, StringConstraints(pattern=r"^(0|[1-9][0-9]{0,18})$")]


class UsageEvent(BillingPayload):
    id: RecordId
    invoiceLineId: RecordId
    occurredOn: Date
    usageType: Literal["ROAMING"]
    billedAmount: Amount


class Usage(BillingPayload):
    current: list[UsageEvent] = Field(max_length=20)
    previous: list[UsageEvent] = Field(max_length=20)


class DiscountApplication(BillingPayload):
    id: RecordId
    invoiceLineId: RecordId
    creditAmount: Amount
    validFrom: Date
    validUntilExclusive: Date


class Discount(BillingPayload):
    previous: DiscountApplication


class SubscriptionSnapshot(BillingPayload):
    id: RecordId
    invoiceId: RecordId
    planRef: str
    monthlyAmount: Amount
    effectiveFrom: Date
    orderChangeId: RecordId | None


class Subscriptions(BillingPayload):
    current: SubscriptionSnapshot
    previous: SubscriptionSnapshot


class Order(BillingPayload):
    id: RecordId
    status: Literal["COMPLETED", "PENDING"]
    completedOn: Date | None
    effectiveOn: Date
    fromMonthlyAmount: Amount
    toMonthlyAmount: Amount


def _account(customer, account):
    return f"/billing/customers/{_id(customer)}/accounts/{_id(account)}"


def _change(customer, account, invoice, component):
    return f"{_account(customer, account)}/invoices/{_id(invoice)}/changes/{_id(component)}"


class BillingCrmClient:
    def __init__(self, base_url, token):
        if token:
            host = urlsplit(base_url).hostname
            try:
                loopback = host == "localhost" or ip_address(host).is_loopback
            except ValueError:
                loopback = False
            if not loopback:
                raise ValueError("CORE_CRM_BASE_URL must use a loopback address when billing is enabled.")
        self._base_url = base_url
        self._token = token
        self._opener = local_opener()

    def search(self, criteria, **context):
        return self._read("/billing/customers?" + urlencode(criteria), CustomerSearch, **context)

    def accounts(self, customer, **context):
        return self._read(f"/billing/customers/{_id(customer)}/accounts", Accounts, **context)

    def comparison(self, customer, account, **context):
        snapshot = self._read(_account(customer, account) + "/comparison-snapshot", ComparisonSnapshot, **context)
        snapshot.comparison.revision = snapshot.revision
        return snapshot.comparison

    def latest_invoice(self, customer, account, **context):
        return self._read(_account(customer, account) + "/invoices/latest", LatestInvoice, **context)

    def invoice_page(self, customer, account, limit=20, cursor=None, **context):
        query = {"limit": str(limit)}
        if cursor is not None:
            query["cursor"] = cursor
        result = self._read(_account(customer, account) + "/invoices?" + urlencode(query), InvoicePage, **context)
        if len(result.items) > limit or any(item.customerId != str(customer) or item.accountId != str(account)
                                            for item in result.items):
            raise InvalidBillingResponse
        return result

    def invoice_detail(self, customer, account, invoice, **context):
        result = self._read(_account(customer, account) + "/invoices/" + _id(invoice), InvoiceDetail, **context)
        if result.id != str(invoice) or result.customerId != str(customer) or result.accountId != str(account):
            raise InvalidBillingResponse
        return result

    def usage(self, customer, account, invoice, component, **context):
        return self._read(_change(customer, account, invoice, component) + "/usage", Usage, **context)

    def discount(self, customer, account, invoice, component, **context):
        return self._read(_change(customer, account, invoice, component) + "/discount", Discount, **context)

    def subscriptions(self, customer, account, invoice, component, **context):
        return self._read(_change(customer, account, invoice, component) + "/subscriptions", Subscriptions, **context)

    def order(self, customer, account, invoice, component, order, **context):
        result = self._read(_change(customer, account, invoice, component) + f"/orders/{_id(order)}", Order, **context)
        if result.id != str(order):
            raise InvalidBillingResponse
        return result

    def _read(self, path, schema, *, session, trace, step, timeout=CRM_TIMEOUT, revision=None):
        if not self._token:
            raise BillingUnavailable
        if timeout <= 0:
            raise BillingUnavailable
        trace_headers = {"X-Correlation-Id": trace, STEP_HEADER: step}
        request = Request(self._base_url + path, method="GET", headers={
            "Accept": "application/json", "Authorization": f"Bearer {self._token}",
            "X-CSR-Session": session, **trace_headers,
            **({"X-Billing-Revision": revision} if revision is not None else {}),
        })
        try:
            status, payload = read_json(self._opener, request, min(timeout, CRM_TIMEOUT), expected_headers=trace_headers)
            if status == 200:
                return schema.model_validate(payload)
            code = payload.get("code")
            if (not isinstance(code, str) or code not in _ERRORS.get(status, ())
                    or payload.get("correlationId") != trace or not isinstance(payload.get("message"), str)):
                raise InvalidBillingResponse
            reason = payload.get("reason")
            reasons = _REASONS.get(code)
            if reasons is not None and (not isinstance(reason, str) or reason not in reasons):
                raise InvalidBillingResponse
            if status in (401, 500, 503):
                raise BillingUnavailable
            raise BillingRejected(code, reason if reasons is not None else None)
        except UpstreamTransportError as error:
            raise BillingUnavailable from error
        except (UpstreamInvalidResponse, ValidationError) as error:
            raise InvalidBillingResponse from error
