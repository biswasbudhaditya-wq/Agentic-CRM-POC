# PoC 2 API contracts — Billing investigation

**Version 0.1 · Proposed for owner review · 30 November 2026**

## 1. Common conventions

The routes below are full paths relative to each service origin. Requests and responses use camelCase JSON. Public run IDs and business record IDs are UUIDs. Dates use `YYYY-MM-DD` with exclusive period ends. Amounts are signed fixed-two-decimal strings in INR, with `0.00` for zero. Services include `X-Correlation-Id`. The agent forwards it and a distinct `X-Investigation-Step-Id` on every billing read, and Core CRM echoes both. A standalone Core CRM caller may supply both IDs or let CRM generate them. The [Core CRM OpenAPI](../core-crm.openapi.yaml) documents the billing reads. [PoC 1 contracts](../API_CONTRACTS.md)

## 2. Core CRM read interface

All routes require server-side `Authorization: Bearer …` with `CRM_BILLING_READ_TOKEN` and an `X-CSR-Session` supplied by the trusted caller. The route scope includes customer, account, invoice, and evidence relationships as applicable. An ID that exists outside the requested scope produces the same response as an unknown ID. Responses exclude full mobile numbers, identity references, addresses, and unrelated account data.

| Method and path | `200` response |
| --- | --- |
| `GET /api/billing/customers?name=…&mobile=…&customerRef=…` | `{items: CustomerSummary[], hasMore}` using PoC 1 matching, masking, ordering, and 10-result cap. Include at least one supported criterion. Reject decoded NUL and control characters before SQL. |
| `GET /api/billing/customers/{customerId}/accounts` | `{items: AccountSummary[]}` for eligible active accounts. Each summary has `id`, `accountRef`, `status`. The existing schema produces at most one item. An eligible account can lack invoice history. An empty array means no eligible account. |
| `GET /api/billing/customers/{customerId}/accounts/{accountId}/invoices/latest` | `{currency: "INR", invoice}`. The invoice is the latest finalized monthly invoice by period start, with the invoice summary fields below. The invoice is null when the account has zero finalized invoices. |
| `GET /api/billing/customers/{customerId}/accounts/{accountId}/comparison` | `Comparison` described below. |
| `GET /api/billing/customers/{customerId}/accounts/{accountId}/invoices/{currentInvoiceId}/changes/{componentId}/usage` | `{current, previous}` with an array of `{id, invoiceLineId, occurredOn, usageType, billedAmount}` per side. An absent invoice line returns an empty array. Validate coverage for every present line. |
| `GET /api/billing/customers/{customerId}/accounts/{accountId}/invoices/{currentInvoiceId}/changes/{componentId}/discount` | `{previous}` with `{id, invoiceLineId, creditAmount, validFrom, validUntilExclusive}` for the linked prior credit. |
| `GET /api/billing/customers/{customerId}/accounts/{accountId}/invoices/{currentInvoiceId}/changes/{componentId}/subscriptions` | `{current, previous}` with `{id, invoiceId, planRef, monthlyAmount, effectiveFrom, orderChangeId}` per side. `orderChangeId` can be null. |
| `GET /api/billing/customers/{customerId}/accounts/{accountId}/invoices/{currentInvoiceId}/changes/{componentId}/orders/{orderChangeId}` | `{id, status, completedOn, effectiveOn, fromMonthlyAmount, toMonthlyAmount}` for the linked order. `completedOn` can be null for a pending order. Only a completed order can confirm a change. |

`Comparison` is `{currency, previous, current, delta, changes}`. Each invoice summary is `{id, invoiceRef, periodStart, periodEndExclusive, totalAmount}`. Each change is `{componentId, category, label, previousLineId, currentLineId, previousAmount, currentAmount, changeAmount}`. Return changes in category then component ID order. The IDs of absent lines are null. The latest finalized pair is recalculated and checked on each follow-up. Return `409 BILLING_COMPARISON_CHANGED` for a known in-scope invoice that is no longer the current comparison. The agent discards the ledger and asks the CSR to restart rather than mix snapshots.

Return `422 BILLING_COMPARISON_UNAVAILABLE` for an unusable pair. Set `reason` to `MISSING_INVOICE`, `NONCONSECUTIVE_PERIODS`, `UNSUPPORTED_CURRENCY`, `INCONSISTENT_TOTALS`, or `EVIDENCE_LIMIT`. A usable comparison has at most 25 changed components. For a follow-up, return `404 BILLING_EVIDENCE_UNAVAILABLE` if the required in-scope evidence is absent or does not match the invoice and applicable periods. Return `422 BILLING_EVIDENCE_LIMIT` when a line has more than 20 usage records. An over-limit read returns the error without any truncated records. A linked pending order can be returned with its status and a null `completedOn`. The [data model](POC2_DATA_MODEL.md#3-comparison-and-confirmation) defines reconciliation and the rules for confirming causes.

For latest bill lookup, skip drafts and verify the selected invoice's total against its line amounts. An unusable invoice returns `422 BILLING_INVOICE_UNAVAILABLE` with `INCONSISTENT_TOTALS` or `UNSUPPORTED_CURRENCY`.

## 3. Agent interface to the workspace

Both POST routes require the existing same-origin protection and CSR session cookie. They can execute bounded business reads and hold in-memory state. Each HTTP request runs until a selection or terminal result. The browser allows at least 35 seconds for a response and ignores results from a superseded run. A transport failure has a retry-by-restart UI, with no automatic replay.

| Method and path | Request | `200` response |
| --- | --- | --- |
| `POST /api/billing-investigations` | `{message, useSelectedCustomer?}` with nonblank `message` of at most 4,000 characters. Default `useSelectedCustomer` to `false`. When `true`, a current valid workspace selection is required. | Run result or candidate choices. |
| `POST /api/billing-investigations/{runId}/selection` | `{version, kind, id}`, where `kind` is `CUSTOMER` or `ACCOUNT` and `id` matches a current offered choice. | Next run result or account choices. |

Every `200` response has `{runId, version, status, reason, customer, account, choices, comparison, findings, evidence, correlationId}`. `customer` and `account` are scoped summaries or null. `choices` is null or `{kind, items, hasMore}`, with only the relevant summaries and `hasMore: false` for accounts. `comparison` is null or `{currency, previous, current, delta, changes, explainedDelta, unexplainedDelta}`. The CSR invoice summaries omit internal IDs and each change is `{changeRef, category, label, previousAmount, currentAmount, changeAmount}`. `findings` and `evidence` are arrays, empty when unavailable. A finding is `{changeRef, state, causeCode, amount, evidenceRefs}`. `state` is `CONFIRMED` or `UNVERIFIED`. Cause codes are controlled (`ROAMING_USAGE_CHANGE`, `DISCOUNT_EXPIRED`, `RECURRING_ORDER_CHANGE`, `UNVERIFIED`). Evidence items are `{ref, type, displayRef, summary}`, assembled from approved fields by the server. Evidence references must resolve in the same result. No model-proposed amount, business ID, or source summary is copied directly into the response.

| Status | Meaning and example reasons |
| --- | --- |
| `NEEDS_CUSTOMER` | Choices available (`CUSTOMER_SELECTION_REQUIRED`), no match (`NO_CUSTOMER_MATCH`), or search criteria needed (`SEARCH_CRITERIA_REQUIRED`). For refinement or an empty set, start again with a clearer objective. |
| `NEEDS_ACCOUNT` | More than one authorized account offered (`ACCOUNT_SELECTION_REQUIRED`). |
| `LATEST_BILL` | Latest finalized invoice found (`LATEST_INVOICE_FOUND`). Includes `latestInvoice` with `currency`, `invoiceRef`, `periodStart`, `periodEndExclusive`, and `totalAmount`. Comparison is null and findings and evidence are empty. |
| `NO_INCREASE` | Valid delta is zero (`NO_DISCREPANCY`) or negative (`BILL_DECREASED`). Return the comparison, no confirmed findings, and null `explainedDelta` and `unexplainedDelta` because causal reconciliation was not attempted. |
| `EXPLAINED` | All changed components verified and the residual equals `0.00` (`RECONCILED`). |
| `PARTIAL` | Positive delta and unresolved components with a valid comparison. Reasons include `EVIDENCE_MISSING`, `EVIDENCE_INVALID`, `FOLLOW_UP_UNAVAILABLE`, `BUDGET_EXHAUSTED`, `MODEL_INVALID_ACTION`, and `MODEL_STOPPED`. An unresolved component can coexist with a zero residual. |
| `INCONCLUSIVE` | No usable invoice or comparison. Reasons include `NO_FINALIZED_INVOICE`, `NO_ELIGIBLE_ACCOUNT`, invoice or comparison-unavailable reason codes, `COMPARISON_CHANGED`, `DEPENDENCY_UNAVAILABLE`, `DEPENDENCY_INVALID_RESPONSE`, `MODEL_INVALID_ACTION`, and `BUDGET_EXHAUSTED`. |

Questions such as “What is my latest bill amount?” select latest bill lookup before customer resolution. Comparison and bill-change wording select the investigation flow. Both use the same customer and account selections. Once an account is selected, latest bill lookup makes one scoped invoice read and completes. The `latestInvoice` field is present only for `LATEST_BILL`.

The agent returns `409 INVESTIGATION_CONTEXT_CHANGED` when `useSelectedCustomer` is true and the workspace has no current selection. For a valid positive comparison, each changed charge is `CONFIRMED` when its sources pass validation or `UNVERIFIED` when evidence remains unresolved. An unavailable dependency during follow-up returns `PARTIAL` with `FOLLOW_UP_UNAVAILABLE` and retains verified findings. A changed comparison returns `INCONCLUSIVE` with `COMPARISON_CHANGED`, a null comparison, and empty findings and evidence.

Use `{code, message, correlationId}` for HTTP errors. Use `400 INVALID_REQUEST` for malformed or unexpected fields, `401 SESSION_REQUIRED` or `INVALID_CREDENTIALS` for missing or invalid authentication, `403 FORBIDDEN` for disallowed origins or actions, `404 INVESTIGATION_NOT_FOUND` for unknown or unowned runs, `404 BILLING_SCOPE_NOT_FOUND` for unknown or out-of-scope CRM records, and `409 INVESTIGATION_CONTEXT_CHANGED` for stale versions or selection epochs. `409 INVESTIGATION_IN_PROGRESS` rejects overlapping active requests. Reject a selection outside the current offer with `422 INVALID_SELECTION`. Core CRM uses the established `503 DATABASE_UNAVAILABLE` and `500 INTERNAL_ERROR` conventions. A downstream failure after a run starts maps to a safe structured run status above. The PoC 1 `504 CONFIRMATION_OUTCOME_UNKNOWN` remains exclusive to trusted confirmation.

## 4. Model tool contract

During customer resolution, expose only `search_billing_customers` with optional `name`, `mobile`, and `customerRef`, at least one required for a call. Permit one search attempt per run. Acquire the invoice comparison outside inference. During follow-up, expose only the permitted subset of `read_roaming_usage`, `read_discount`, `read_subscription_history`, and `read_order_change`. Each takes exactly `{changeRef}`. Reject extra keys, unknown tools, unsupported references, and multiple proposals before calls. A finish signal makes no CRM call. Offer the order tool for a change only after valid subscription evidence returned an eligible linked order. Resolve all CRM IDs from the validated ledger. [Architecture](POC2_ARCHITECTURE.md) · [Test scenarios](POC2_TEST_SCENARIOS.md)
