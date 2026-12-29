# Agentic Telecom CRM PoC API Contracts

## Owner-approved registration discard — 29 December 2026

Core `POST /api/drafts/{id}/discard` is a **trusted explicit action**, excluded from LLM tool registries. Body is exactly `{version}`. Core locks the session-owned draft, rejects committed/stale/foreign requests, sets CANCELLED with version+1, clears stored duplicate approval and atomically records DRAFT_DISCARD/CANCELLED audit. Repeating the same cancelled version or its immediately previous version returns the same result without a second audit. Cancelled drafts cannot be edited/confirmed; customer/account/creation-transaction rows are untouched. Existing CANCELLED schema state is reused, so no migration is required.

The same browser-facing path requires the demo session and origin, rejects active assistance or a different active draft, validates Core's cancellation response, clears its exact active binding and invalidates associated contextual registration references. It returns `{draft,workspace}` with authoritative cleared-draft workspace and updated context version. Existing customer/account selections remain. Browser confirmation is mandatory; uncertain registration confirmation blocks discard and retains original recovery identifiers. A lost discard response retains the form and exact discard target for explicit replay, without claiming success. Unsaved local forms clear without a server write; after reload, any saved active draft is read and cancelled rather than merely hidden. [Verification](poc3/P3_REGISTRATION_DISCARD_VERIFICATION.md).

**Version 0.1** · **Status: Proposed baseline**

## 1. Interfaces and conventions

| Interface | Default local base URL | Callers |
| --- | --- | --- |
| Core CRM (Spring Boot) | `http://localhost:8080/api` | FastAPI agent and authorized integration clients |
| Agent service (FastAPI) | `http://localhost:8000/api` | CSR chatbot; use the UI development proxy for same-origin browser requests |

The Core CRM routes preserve the [architecture](ARCHITECTURE.md) baseline. The browser routes, duplicate-review action, session headers, limits, and timeout recovery details below are proposed wire contracts. They implement the [requirements](REQUIREMENTS.md) and [business rules](BUSINESS_RULES.md) using the [data model](DATA_MODEL.md).

- Requests with a body and application responses use JSON. Field names are camelCase. IDs, transaction references, and idempotency keys are UUID strings in this baseline. Timestamps use ISO 8601 UTC strings. Draft versions are positive integers.
- Each response includes `X-Correlation-Id`. The Agent service accepts a valid UUID header or generates one and forwards it to Core CRM. Retries may use a new correlation ID. It is separate from the transaction ID and idempotency key.
- Agent routes establish a demo CSR session with an opaque, HTTP-only, same-site cookie. Browser requests that change state must come from the configured UI origin. The agent derives the session from the cookie and forwards it to Core CRM as `X-CSR-Session` with an internal service credential in `Authorization: Bearer …`. Core CRM accepts that session header only from an authenticated, authorized service caller. The browser never receives service credentials.
- Separate the ordinary tool credential from the trusted action credential. Core CRM grants duplicate review and final commit only to the trusted action caller. It scopes draft, review, and transaction operations to the owning CSR session. Standalone integration clients use the applicable service credential and a test session.
- Reject unknown body fields and unsupported search parameters. Distinguish malformed JSON, wrong types, and invalid IDs from correctly formed requests that fail field or business validation. Apply the [business rules](BUSINESS_RULES.md) to normalization and visibility.

## 2. Core CRM endpoints

The versioned [Core CRM OpenAPI file](core-crm.openapi.yaml) defines the implemented HTTP interface for import into API clients. This document adds business rules, examples, and recovery guidance. Update both when changing the Core CRM contract.

| Method and path | Request | Success |
| --- | --- | --- |
| `GET /customers` | Query `name`, `mobile`, and/or `customerRef` | `200` · `CustomerSearch` |
| `GET /customers/{id}` | Customer UUID | `200` · `CustomerDetail` |
| `POST /customers/validate` | `{attributes}`, allowing an empty attributes object | `200` · `Draft`, including incomplete or blocked drafts |
| `GET /drafts/{id}` | Draft UUID | `200` · `Draft` |
| `PATCH /drafts/{id}` | `{version, attributes}` with at least one supplied attribute | `200` · latest `Draft` |
| `POST /drafts/{id}/duplicate-review` | `{version, decision, candidateIds}` and the trusted action credential | `200` · latest `Draft` |
| `POST /customers` | `{draftId, version, transactionId}`, `Idempotency-Key` header, and the trusted action credential | `201` · `CreationResult` |
| `GET /transactions/{id}` | Transaction UUID; authorized owning session | `200` · stored `CreationResult` |
| `GET /health` | No request body | `200` · `{status: "UP"}` when Core CRM can reach PostgreSQL |

Paths in endpoint tables are relative to each service's `/api` base path.

### 2.1 Search and customer details · BR-01–BR-04

Search requires at least one nonblank criterion. Every supplied criterion must be valid and every criterion must match. Name search is a case-insensitive literal substring. Mobile search accepts exactly ten ASCII digits (`[0-9]{10}`), preserved as a string including leading zeroes, and matches that exact value. Reject spaces, country prefixes, punctuation, Unicode digits and any shorter/longer value; do not normalize a supplied search mobile. Customer references match exactly after trimming and uppercasing. Results are ordered by normalized name, then customer reference. Apply the 10-result cap and report whether more records matched. This owner-approved SNAG-001 correction changes search validation only; registration keeps its existing 7–15 digit normalization. Core returns 422 `VALIDATION_FAILED` with a `mobile` / `INVALID_MOBILE` field error for an invalid supplied search mobile.

`CustomerSearch` example for `GET /api/customers?name=Rahul%20Das`:

```json
{
  "items": [
    {
      "id": "1ddbee76-6261-4bb9-bba1-d03ef0624e60",
      "customerRef": "CRM-000042",
      "fullName": "Rahul Das",
      "mobileMasked": "******0142"
    }
  ],
  "hasMore": false
}
```

Each item is a `CustomerSummary`. No match returns `{"items":[],"hasMore":false}`. With multiple matches, the chatbot asks the CSR to choose a result. If `hasMore` is true, the chatbot also offers to refine the query. `CustomerDetail` adds `status` and nullable `email` to the summary. Both views exclude full mobile numbers and identity references.

Core CRM audits authorized lookups with valid inputs. Search records `CUSTOMER_SEARCH` with `FOUND` or `NO_MATCH`. Detail records `CUSTOMER_DETAIL` with `FOUND` or `NOT_FOUND`. Each event includes the CSR session reference, correlation ID, and timestamp. Search terms, customer IDs, and returned customer details are excluded from these events.

### 2.2 Create, edit, and read a registration draft · BR-05, BR-06, BR-08–BR-11

Draft requests accept these input fields under `attributes`. Limits apply to incoming strings before normalization. Over-limit strings return `400 INVALID_REQUEST`. Missing fields and bounded strings that fail business validation appear in the returned draft.

| Field | Max input characters | Validation to become `READY` |
| --- | --- | --- |
| `fullName` | 120 | Required; trimmed and internal whitespace collapsed |
| `mobile` | 32 | Required; approved formatting characters and 7–15 canonical digits |
| `identityRef` | 40 | Required; trimmed and uppercase `DEMO-` plus 1–24 ASCII letters or digits |
| `email` | 254 | Optional; if present, valid single email address |

Search `name` and `mobile` use the same input limits. Search `customerRef` is limited to 64 characters. On PATCH, omitted fields stay unchanged and explicit `null` clears a field. The current `version` is required. Stale edits return `409 STALE_DRAFT`. An attribute change advances the version, triggers revalidation, and invalidates previous approval. A read returns the current state, including expiry when the deadline has passed.

Example request to `POST /api/customers/validate`:

```json
{
  "attributes": {
    "fullName": "Meera Rao",
    "mobile": "202 555 0184"
  }
}
```

Example `Draft` response:

```json
{
  "draftId": "3a0f4d12-5ea0-4da0-b8bb-72a49f5331bb",
  "version": 1,
  "state": "INCOMPLETE",
  "attributes": {
    "fullName": "Meera Rao",
    "mobile": "2025550184",
    "identityRef": null,
    "email": null,
    "address": null
  },
  "validation": {
    "missingFields": ["identityRef", "address.line1", "address.city", "address.countryCode"],
    "fieldErrors": [],
    "duplicateStatus": "NONE",
    "matches": []
  },
  "expiresAt": "2026-11-28T04:48:00Z"
}
```

- `state` is one of `INCOMPLETE`, `READY`, `BLOCKED`, `COMMITTED`, `EXPIRED`, and `CANCELLED`. Cancellation has no endpoint in this baseline.
- `attributes` has all four contact/identity keys plus `address`. Unset values are null. A `READY` draft returns the exact canonical values for the owner to review. Validation errors use `{field, code, message}`.
- `duplicateStatus` is one of `NONE`, `HARD_DUPLICATE`, `REVIEW_REQUIRED`, and `RESOLVED`. Each `matches` item has `{customer, matchedBy}`. The customer is a `CustomerSummary`. The `matchedBy` array can contain `IDENTITY_REF`, `MOBILE`, or `FULL_NAME`.

### 2.3 Record a possible-duplicate decision · BR-06, BR-07

`POST /api/drafts/{id}/duplicate-review` accepts only `decision: "DISTINCT_CUSTOMER"` with the current `version` and a nonempty array of distinct `candidateIds` containing the entire current candidate set. This is an explicit CSR action. If the CSR recognizes an existing customer, the UI selects that record and leaves the draft uncommitted.

Core CRM rechecks the draft, rejects an identity-reference match, and rejects a stale version or changed candidate set. On success it records the decision against the current draft version and candidate set. The result is `READY` only if the remaining checks pass. A later edit or changed match set invalidates the decision and any prior confirmation.

### 2.4 Confirm and recover a creation · BR-12–BR-16

The trusted caller allocates two UUIDs before the first confirmation request. `transactionId` is the status lookup reference. `Idempotency-Key` identifies all submissions of this particular confirmation. Pass the same values on retry. The body accepts identifiers and the reviewed version only.

```http
POST /api/customers
Idempotency-Key: 53d2f92b-7f33-4b4a-9a42-2a264332c45e
Content-Type: application/json
```

```json
{
  "draftId": "3a0f4d12-5ea0-4da0-b8bb-72a49f5331bb",
  "version": 2,
  "transactionId": "4afbeba3-cd87-4abe-a4ba-40b1939381d4"
}
```

After authorization, Core CRM checks for a successful replay before applying eligibility checks to a new commit. A replay must match the original key, owning session, draft ID, version, and transaction ID. An exact replay returns the original `201` and result. Conflicting key reuse returns `409 IDEMPOTENCY_CONFLICT`. A different key for an already committed draft returns `409 DRAFT_ALREADY_COMMITTED`. A transaction ID already used for another confirmation returns `409 TRANSACTION_ID_CONFLICT`.

For a new commit, Core CRM checks the current version, state, expiry, and duplicate findings. It commits the customer, draft state, transaction, and success audit together. The confirmation response includes `Location: /api/customers/{customerId}` for the created record.

`CreationResult` example:

```json
{
  "transactionId": "4afbeba3-cd87-4abe-a4ba-40b1939381d4",
  "draftId": "3a0f4d12-5ea0-4da0-b8bb-72a49f5331bb",
  "draftVersion": 2,
  "status": "SUCCEEDED",
  "customerId": "31fdc59f-96d0-4a31-8bd1-a3bbf2a00c71",
  "customerRef": "CRM-000051",
  "billingAccountId": "5583f595-28e4-4f54-81a7-baa30813fabf",
  "billingAccountRef": "BA-000051",
  "completedAt": "2026-11-28T04:21:00Z"
}
```

If the response is lost or times out, the caller checks `GET /api/transactions/{transactionId}`. A successful lookup returns the stored result. `404 TRANSACTION_NOT_FOUND` means there is no visible successful transaction yet. The original request could still be running. Keep the outcome unverified and retry the same confirmation with the original identifiers and version. This synchronous baseline stores successful transactions and has no durable pending status. A definitive rejection can be shown to the CSR so they can reload the draft and review any changes.

## 3. Chatbot-facing Agent API

| Method and path | Request | Success |
| --- | --- | --- |
| `POST /session` | Empty body; reuse the valid demo session or create one if absent or expired | `200` · `{status: "ACTIVE"}` and session cookie |
| `POST /chat` | `{message}`, a nonblank string up to 4,000 characters | `200` · `ChatResponse` |
| `GET /customers/{id}` | CSR-selected customer UUID from the current session search or active registration draft’s current duplicate findings | `200` · `CustomerDetail` |
| `GET /drafts/{id}` | Draft UUID for the current session | `200` · `Draft` |
| `POST /drafts/{id}/duplicate-review` | Explicit review action; same body as the CRM action | `200` · `Draft` |
| `POST /drafts/{id}/confirm` | Explicit Confirm action; `{version, transactionId}` and `Idempotency-Key` | `201` · `CreationResult` |
| `GET /transactions/{id}` | Transaction UUID for the current session | `200` · `CreationResult` |
| `GET /health` | No request body | `200` · `{status: "UP"}` when the agent can serve requests |

`ChatResponse` contains a `message` string and `result`. Use `result: null` for conversational replies or `{type, data}` for structured results. Supported `type` values are `CUSTOMER_SEARCH`, `CUSTOMER_DETAIL`, `REGISTRATION_DRAFT`, and `CREATION_STATUS`. Their `data` uses the corresponding Core CRM shapes. Customer cards and confirmation outcomes use the structured data. For model context, pass only the fields needed for the current turn.

The agent executes at most one CRM tool per chat turn. Unsupported tools, invalid arguments, multiple calls, and references outside the session context return `422 INVALID_TOOL_CALL`. A successful search updates the session's candidate list. The CSR selects a candidate through `GET /api/customers/{id}` before the model can request that customer's details. For a duplicate candidate outside the search results, the agent checks the active session-owned draft's current matches before reading the customer. Selecting an existing customer leaves the draft uncommitted. A chat reply without a tool call contains a generic assistant message and a null result.

Each model turn receives the current CSR message and the session's permitted record references. Earlier raw customer details are excluded. If the session's record references or draft version change while the model is processing, the agent discards its proposal and returns `409 CHAT_CONTEXT_CHANGED`. The client can retry the chat message against the current session state.

The browser creates one key and one transaction ID when the CSR clicks Confirm and saves those identifiers, the draft ID, and the reviewed version in session storage before sending. Reuse the saved values while the result is unverified. Clear them once Core CRM reports success or a definitive rejection. The browser uses the Agent API to check status. It preserves confirmation identifiers across a page refresh within the same session, while agent restart and new-session recovery remain open. The confirmation and duplicate-review handlers bypass Ollama.

If Core CRM may have received the confirmation and the agent cannot verify the result, the agent returns `504 CONFIRMATION_OUTCOME_UNKNOWN` with `transactionId` and the correlation ID. Show the CSR that confirmation is unverified. Offer **Check status** using the owning session and saved transaction ID. If lookup returns `404 TRANSACTION_NOT_FOUND`, keep the outcome unverified and offer **Retry confirmation** with the saved draft ID, version, transaction ID, and idempotency key. The agent never automatically resubmits confirmation. Preserve those values on a browser network error or session loss. A structured business rejection from Core CRM remains visible to the caller.

## 4. Agent tool allowlist

| Model tool | Arguments | Core CRM operation |
| --- | --- | --- |
| `search_customer` | `{name?, mobile?, customerRef?}`; at least one required | `GET /customers` |
| `get_customer_details` | `{customerId}`; selected record in the current session | `GET /customers/{id}` |
| `prepare_customer_creation` | `{attributes}`; only supported registration fields | `POST /customers/validate` |
| `update_customer_draft` | `{draftId, version, attributes}`; active draft in the current session | `PATCH /drafts/{id}` |
| `get_draft_status` | `{draftId}`; active draft in the current session | `GET /drafts/{id}` |
| `check_creation_status` | `{transactionId}`; a transaction reference bound to the current session | `GET /transactions/{id}` |

The agent validates arguments and session context before making a CRM request. The tool registry contains neither the final commit nor the duplicate-review action. Model output and chat messages cannot trigger those actions or supply credentials. Tool failures must not create synthetic CRM results.

## 5. Errors and acceptance

### Address and billing account extension

Add `address` to draft `attributes` for creation, PATCH, and responses. Its value is null or an object with `line1`, `line2`, `city`, `region`, `postalCode`, and `countryCode`. Require line1, city, and countryCode for readiness. Proposed input limits are 120 characters per address line, 80 for city and region, 20 for postalCode, and 2 for countryCode. CountryCode must be two ASCII letters and is uppercased. Optional values can be null.

PATCH replaces the entire supplied address object. Omitting address preserves it, and null clears it. Report missing address fields using paths such as `address.line1`. Include the normalized address in the review card. A change requires a new draft version and confirmation.

CustomerDetail additionally returns `address` and `defaultBillingAccount: {id, accountRef, status}`. Search summaries keep their existing fields. CreationResult additionally returns `billingAccountId` and `billingAccountRef`. Both commit responses and transaction lookups return these fields, including on replay. The earlier examples illustrate the base fields; these additions are required for successful registrations under the revised scope.

The commit body retains its existing identifiers and version. CRM creates the default account from the reviewed draft in the same transaction as the customer. No separate model tool or account-creation request is needed. A registration cannot report success if address or account creation fails.

All error responses have `code`, `message`, and `correlationId`. Include `fieldErrors` for field-level errors. Human-readable messages are safe to display. Callers use the stable codes for decisions.

```json
{
  "code": "VALIDATION_FAILED",
  "message": "At least one valid search criterion is required.",
  "correlationId": "54837a15-63c7-4f81-9521-d4b2226f591b",
  "fieldErrors": [
    {
      "field": "name",
      "code": "SEARCH_CRITERION_REQUIRED",
      "message": "Provide a name, mobile number, or customer reference."
    }
  ]
}
```

| HTTP status | Codes and expected behavior |
| --- | --- |
| `400` | `INVALID_REQUEST` for malformed JSON, schema errors, or missing required headers. |
| `401` | `SESSION_REQUIRED` or `INVALID_CREDENTIALS` when authentication is absent or invalid. |
| `403` | `FORBIDDEN` when the caller lacks action permission or the browser origin is disallowed. |
| `404` | `CUSTOMER_NOT_FOUND`, `DRAFT_NOT_FOUND`, or `TRANSACTION_NOT_FOUND`. Unowned drafts and transactions use the same response as unknown IDs. |
| `409` | `STALE_DRAFT`, `DRAFT_NOT_READY`, `DRAFT_EXPIRED`, `DRAFT_CANCELLED`, `DRAFT_ALREADY_COMMITTED`, `DUPLICATE_IDENTITY`, `DUPLICATE_REVIEW_REQUIRED`, `IDEMPOTENCY_CONFLICT`, or `TRANSACTION_ID_CONFLICT`. A stale version or changed candidates requires a fresh draft read and review. |
| `422` | `VALIDATION_FAILED` for a correctly formed request that fails validation outside normal draft processing. A draft with field issues returns its structured `200` draft state. |
| `500` | `INTERNAL_ERROR` when Core CRM encounters an unexpected internal database error. Responses omit SQL and database error details. |
| `502` | `CRM_INVALID_RESPONSE` or `MODEL_INVALID_RESPONSE` when the agent receives an invalid upstream response outside confirmation. |
| `503` | `CRM_UNAVAILABLE`, `MODEL_UNAVAILABLE`, or `DATABASE_UNAVAILABLE` when the relevant dependency cannot serve the request. |
| `504` | `CONFIRMATION_OUTCOME_UNKNOWN` when a commit may have reached CRM and the trusted handler has no definitive result. Follow the recovery procedure in Section 2.4. A browser network failure during confirmation follows the same procedure. |

Contract verification belongs in [TEST_SCENARIOS.md](TEST_SCENARIOS.md). Cover database-backed search results, incomplete and duplicate-blocked drafts, trusted-action authorization, cross-session isolation, stale approval, and exactly one successful creation after simultaneous confirmation or a lost response.
