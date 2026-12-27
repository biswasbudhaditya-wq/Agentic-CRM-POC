from dataclasses import dataclass, field
from math import ceil
from secrets import token_urlsafe
from threading import Lock, RLock
from time import monotonic
from typing import TYPE_CHECKING
from uuid import UUID

if TYPE_CHECKING:
    from .billing_investigation import Investigation
    from .product_advisor import AdvisoryRun
    from .order_investigation import Run as OrderInvestigationRun

SESSION_COOKIE = "crm_session"


@dataclass
class CsrSession:
    reference: str
    expires_at: float
    selected_customer_id: UUID | None = None
    active_draft_id: UUID | None = None
    active_draft_version: int | None = None
    customer_candidates: set[UUID] = field(default_factory=set)
    transaction_ids: set[UUID] = field(default_factory=set)
    lock: RLock = field(default_factory=RLock, repr=False)
    selected_customer_summary: dict | None = field(default=None, repr=False)
    selected_account_id: UUID | None = None
    selected_account_summary: dict | None = field(default=None, repr=False)
    account_candidates: dict[UUID, dict] = field(default_factory=dict, repr=False)
    selection_epoch: int = 0
    investigation: "Investigation | None" = field(default=None, repr=False)
    active_quote: dict | None = field(default=None, repr=False)
    advisory: "AdvisoryRun | None" = field(default=None, repr=False)
    advisory_quote_bindings: dict[str, tuple[str, int]] = field(default_factory=dict, repr=False)
    active_order: dict | None = field(default=None, repr=False)
    order_submission_requests: dict[str, tuple[str, int, str, str, str]] = field(default_factory=dict, repr=False)
    order_review_authorized_quote_id: str | None = field(default=None, repr=False)
    order_investigation: "OrderInvestigationRun | None" = field(default=None, repr=False)
    contextual_runs: dict = field(default_factory=dict, repr=False)

    def set_customer_selection(self, customer_id: UUID | None, detail: dict | None = None):
        """Update the workspace selection while the caller holds the session lock."""
        self.selected_customer_id = customer_id
        self.selected_account_id = None
        self.selected_account_summary = None
        self.account_candidates.clear()
        self.active_quote = None
        self.advisory = None
        self.active_order = None
        self.order_investigation = None
        self.selected_customer_summary = (
            {key: detail[key] for key in ("id", "customerRef", "fullName", "mobileMasked") if key in detail}
            if detail is not None else None
        )
        self.selection_epoch += 1

    def workspace(self) -> dict:
        """Return only server-validated selections while holding the session lock."""
        return {
            "contextVersion": self.selection_epoch,
            "customer": self.selected_customer_summary,
            "account": self.selected_account_summary,
            "subscription": None,
            "order": self.active_order,
            "quote": self.active_quote,
            "advisory": ({"runId": self.advisory.id, "version": self.advisory.version,
                          "status": self.advisory.status}
                         if self.advisory and self.advisory.context_version == self.selection_epoch else None),
            "draft": ({"id": str(self.active_draft_id), "version": self.active_draft_version}
                      if self.active_draft_id else None),
            "allowedActions": (["SEARCH_CUSTOMER"] +
                (["SELECT_CUSTOMER"] if self.customer_candidates else []) +
                (["READ_ACCOUNTS"] if self.selected_customer_id else []) +
                (["SELECT_ACCOUNT"] if self.account_candidates else [])),
        }

    def chat_context(self) -> dict:
        """Capture a comparable snapshot while the caller holds the session lock."""
        return {
            "contextVersion": self.selection_epoch,
            "selectedCustomerId": str(self.selected_customer_id) if self.selected_customer_id else None,
            "selectedAccountId": str(self.selected_account_id) if self.selected_account_id else None,
            "draftId": str(self.active_draft_id) if self.active_draft_id else None,
            "draftVersion": self.active_draft_version,
            "customerCandidates": sorted(map(str, self.customer_candidates)),
            "transactionIds": sorted(map(str, self.transaction_ids)),
        }


class SessionStore:
    def __init__(self, ttl_seconds: int):
        self._ttl_seconds = ttl_seconds
        self._sessions: dict[str, CsrSession] = {}
        self._lock = Lock()

    def get(self, reference: str | None) -> CsrSession | None:
        with self._lock:
            session = self._sessions.get(reference) if reference else None
            if session and session.expires_at <= monotonic():
                del self._sessions[session.reference]
                return None
            return session

    def open(self, reference: str | None) -> tuple[CsrSession, int]:
        with self._lock:
            now = monotonic()
            self._sessions = {key: session for key, session in self._sessions.items() if session.expires_at > now}
            session = self._sessions.get(reference) if reference else None
            if session is None:
                session = CsrSession(token_urlsafe(32), now + self._ttl_seconds)
                self._sessions[session.reference] = session
            return session, ceil(session.expires_at - now)
