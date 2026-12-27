"""Sanitized request lifecycle events; no customer identifiers or raw payloads."""

import json
import logging
from time import monotonic

LOGGER = logging.getLogger("uvicorn.error.crm_interactions")


def classify(path: str) -> tuple[str, str] | None:
    if path.startswith("/api/voice/"):
        return "voice_input", "TRANSCRIPTION"
    if path.startswith("/api/contextual-assistance/"):
        return "contextual_assistance", "DETERMINISTIC"
    if path == "/api/evaluations" or path.startswith("/api/evaluations/"):
        return "evaluation_read", "MANUAL"
    if path == "/api/session":
        return "session", "SYSTEM"
    if path == "/api/chat":
        return "assistant", "AI"
    if path == "/api/workspace":
        return "workspace_read", "MANUAL"
    if path == "/api/workspace/selection":
        return "workspace_select", "MANUAL"
    if path == "/api/catalog/offerings" or path.startswith("/api/catalog/offerings/"):
        return "catalog_read", "MANUAL"
    if path == "/api/product-matches":
        return "product_match", "DETERMINISTIC"
    if path == "/api/quote-preview":
        return "quote_preview", "DETERMINISTIC"
    if path == "/api/quotes" or path.startswith("/api/quotes/"):
        return "quote_action", "MANUAL"
    if path == "/api/manual/customers":
        return "customer_search", "MANUAL"
    if path.startswith("/api/manual/customers/"):
        if path.endswith("/accounts"):
            return "account_action", "MANUAL"
        return "customer_read", "MANUAL"
    if path == "/api/manual/drafts" or path.startswith("/api/manual/drafts/"):
        return "draft_action", "MANUAL"
    if path.startswith("/api/billing-investigations"):
        return "billing_investigation", "AI"
    if path == "/api/billing-analyses":
        return "billing_analysis", "DETERMINISTIC"
    if path == "/api/billing/invoices" or path.startswith("/api/billing/invoices/"):
        return "billing_invoice_read", "MANUAL"
    if path.startswith("/api/product-advisories"):
        return "product_advisory", "UNSPECIFIED"
    if path.startswith("/api/order-investigations"):
        return "order_investigation", "UNSPECIFIED"
    if path.startswith("/api/drafts/") and path.endswith(("/confirm", "/duplicate-review")):
        return "trusted_registration", "MANUAL"
    return None


def record(path: str, method: str, trace: str, started: float, status: int | None,
           assigned_mode: str | None = None, actual_mode: str | None = None) -> None:
    classification = classify(path)
    if classification is None:
        return
    operation, mode = classification
    LOGGER.info(json.dumps({
        "operation": operation,
        "method": method,
        "eventType": "STARTED" if status is None else "COMPLETED",
        "assignedMode": assigned_mode or mode,
        "actualMode": actual_mode or mode,
        "outcome": "STARTED" if status is None else ("SUCCEEDED" if status < 400 else "FAILED"),
        "statusCode": status,
        "durationMs": None if status is None else round((monotonic() - started) * 1000, 2),
        "correlationId": trace,
    }))
