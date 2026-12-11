# PoC 3 — API and tool contract design

Version 0.9 | 10 December 2026 | Detailed design candidate for P3-M0 owner review. Approved architecture/ADRs remain binding; new wire formats, fixture values, constraints and policies below require approval before coding.

## 1. Contract strategy
P3-R01–R30, ADR-005. Preserve [PoC 1 API](../API_CONTRACTS.md), [PoC 2 API](../poc2/POC2_API_CONTRACTS.md) and existing OpenAPI. New routes below are proposed local application contracts, NOT claims of exact TMF conformance. P3-M0 pins official API versions and defines selected TMF adapters and deviations using [TMF alignment](POC3_TMF_ALIGNMENT.md). Adapters call same domain services; no duplicated business rules. Do not expose speculative `/tmf-api/.../v5` routes before approval. Core CRM :8080, FastAPI :8000, browser same-origin :3000. Core CRM independently callable without AI. All examples synthetic.

## 2. Conventions and authorization
Paths below include `/api`. UUID IDs; customer and billing account public references use `CRM-` and `BA-` plus an independently allocated, zero-padded number of at least six digits. Other proposed public refs remain opaque. JSON uses camelCase, signed fixed-two-decimal INR strings, ISO UTC timestamps, explicit dates/validity. Required fields unless marked optional or nullable; reject unknown fields, malformed values and excessive limits. Every response echoes `X-Correlation-Id`; diagnostics also use server-generated step IDs and run IDs. Page size default 20 max 50 for lists, stable sort by reference then UUID; `cursor` opaque and scope-bound, response `{items,nextCursor}`. Existing 10-result search cap unchanged. Core CRM accepts `X-CSR-Session` only from authorized service callers; browser cookie opaque HTTP-only same-site and origin checked for POST. Session context validated by gateway and business relationship checked independently by CRM. Existing tokens retain scope. Proposed separate catalog/diagnostic read credential and order trusted action credential, limited privileges; exact configuration M0. No token in browser/model/logs. Diagnostic/business read operations use SELECT-only paths; existing PoC1 authorized lookup audit unchanged. Evaluation collector separate writer.

## 3. Core CRM operations
| Method/path | Request and success DTO | Authority / TMF reference |
|---|---|---|
| GET /api/customers/{customerId}/accounts | scoped AccountSummary page, `limit` 1–50 and customer-bound `cursor` | read / 666 |
| POST /api/customers/{customerId}/accounts | {type,transactionId}, Idempotency-Key; 201 AccountSummary; never changes default | trusted / 666 |
| GET /api/customers/{customerId}/workspace | Customer360 with accounts, subscriptions, order and bill summaries; paginated child collections | read / 629,666,637,622,678 |
| GET /api/catalog/offerings | filters connectionType,role,lifecycle,asOf,catalogRevision,offeringRef,limit,cursor optional; paged Offering | read / 620 |
| GET /api/catalog/offerings/{offeringId} | Offering by immutable UUID within current or requested catalogRevision | read / 620 |
| GET /api/catalog/offerings/{offeringId}/addons | compatible add-on definitions and max quantity, not customer qualification | read / 620,760 |
| POST /api/catalog/match | {customerId,accountId,needs,catalogRevision}; MatchResult | nonmutating / 679,680 |
| POST /api/catalog/validate-configuration | {customerId,accountId,configuration,catalogRevision}; QualificationResult | nonmutating / 679,760 |
| POST /api/catalog/quote-preview | same config; PriceBreakdown | nonmutating / 648 |
| POST /api/quotes | {customerId,accountId,configuration,catalogRevision,needsVersion?}; 201 Quote | explicit CSR draft action / 648 |
| GET /api/quotes/{quoteId} | Quote, owner-scoped | read / 648 |
| GET /api/customers/{customerId}/accounts/{accountId}/subscriptions | paged Subscription projection | read / 637 |
| GET /api/customers/{customerId}/accounts/{accountId}/subscriptions/{subscriptionId} | Subscription with children | read / 637 |
| POST /api/product-orders | {quoteId,quoteVersion,transactionId}, Idempotency-Key; 201 SubmissionResult | trusted only / 622 |
| GET /api/order-transactions/{transactionId} | original SubmissionResult, owner-scoped | read / local recovery |
| GET /api/customers/{customerId}/orders | optional accountId,status; paged OrderSummary | read / 622 |
| GET /api/customers/{customerId}/orders/{orderId} | OrderDetail incl accountId, version | read / 622 |
| GET /api/customers/{customerId}/orders/{orderId}/tasks | orderRevision required; scoped Task[] | diagnostic / 641-inspired |
| GET /api/customers/{customerId}/orders/{orderId}/fallout | orderRevision required; scoped Fallout[] | diagnostic / local |
| GET /api/customers/{customerId}/orders/{orderId}/evidence/{evidenceRef} | orderRevision required; typed Evidence | diagnostic / 638,639-inspired |
| GET /api/resources | type,status,cursor; minimized synthetic resource list | authorized inventory screen / 639 |
| GET /api/billing/customers/{customerId}/accounts/{accountId}/invoices | paged finalized invoice summaries | billing read / 678 |
| GET /api/billing/customers/{customerId}/accounts/{accountId}/invoices/{invoiceId} | scoped finalized invoice and signed line items | billing read / 678 |
Reservation and activation are internal domain service methods, not public mutation APIs. Resource read list not exposed to unrestricted AI. Existing P2 routes and response fields preserved; new comparison-revision protection proposed as additive contract, old clients retain behavior until approved migration. For new P3 investigations require revision on every follow-up; server computes fingerprint including invoice pair/line amounts and evidence version or snapshot, not only invoice ID. If mismatch, discard ledger and restart. No real invoice creation.

## 4. DTO definitions
| DTO | Fields / rules |
|---|---|
| AccountSummary | id, accountRef, type, status, isDefault, version |
| Customer360 | customer (existing permitted detail), accounts, subscriptions, orders, latestBills; each list bounded, no arbitrary default selection |
| Offering | id, offeringRef, revision, specificationRef, specificationRevision, specificationValidFrom/To, role, connectionType POSTPAID/PREPAID/BOTH, lifecycle, validFrom, validTo nullable, characteristics, charges[], catalogRevision; server-derived. BOTH applies only to add-ons and still requires explicit base compatibility. Each charge has chargeCode, kind, netAmount fixed-two-decimal INR, currency, period nullable, taxRateBps, validFrom and nullable validTo. |
| Needs | version, connectionType, budget {amount,basis,hard}, allowSharedData, lines[] as [rules](POC3_RECOMMENDATION_RULES.md); nullable/unknown explicitly modeled |
| Configuration | lines[{lineKey,parentOfferingId,baseOfferingId,addons:[{offeringId,quantity}]}], familyGroupRef optional; 1–4 lines |
| QualificationResult | eligible, violations[{code,lineKey?,field?,message}], catalogRevision, configurationDigest nullable when ineligible |
| MatchResult | status MATCHED/NO_MATCH/NEEDS_CLARIFICATION/LIMIT_REACHED, catalogRevision, needsVersion, candidates[], unmetCriteria[]; no invalid candidate in eligible list |
| Candidate | candidateRef, configuration, price, verifiedBenefits[], unmetPreferences[], rank; stable server ref bound to revision/needs digest |
| PriceBreakdown | currency, recurringPeriod MONTH/30_DAYS, recurringTotal, oneTimeTotal, firstPeriodTotal, components[{lineKey,componentKey,chargeCode,kind,netAmount,taxAmount,grossAmount,period nullable}], catalogRevision, configurationDigest |
| Quote | id, quoteRef, version, customerId, accountId, status, configuration, price, catalogRevision, expiresAt, needsVersion nullable |
| SubmissionResult | transactionId, orderId, orderRef, quoteId, quoteVersion, status ACKNOWLEDGED, submittedAt |
| Subscription | id, productRef, customerId, accountId, status, basePlan, products[], groupRef nullable, activeFrom, activeTo nullable, agreedPrices, resources[] masked; basePlan/products also carry their own activeFrom/activeTo assignment interval |
| OrderSummary | id, orderRef, customerId, accountId, status, version, submittedAt |
| OrderDetail | OrderSummary fields plus quoteRef, immutable reviewed configuration/price, items[], completedAt nullable, status history |
| Task | taskRef, lineKey nullable, type, state, prerequisites[], resultCode nullable, evidenceRefs[], updatedAt |
| Fallout | falloutRef, taskRef, reasonCode, evidenceRefs[], occurredAt |
| Evidence | ref, type, taskRef, orderRevision, reasonCode, typed safe facts, observedAt; no raw downstream payload |
Amounts calculated by CRM, not LLM. `catalogRevision` immutable snapshot; `configurationDigest` canonical server-generated digest over scope, revision and normalized configuration; digest not authorization. Quote creation revalidates independently; submit verifies exact stored quote/version. For family group explicit primary/member roles encoded in offerings. Do not accept client-supplied totals, inventory status, task state or resource assignment.

### M4 catalog read and qualification slice

`GET /api/catalog/offerings` returns `{catalogRevision,items,nextCursor}` ordered by `offeringRef,revision,id`. The default revision is the latest published snapshot; the first fixture is `CAT-DEMO-1`. The `connectionType` filter is POSTPAID or PREPAID; a BOTH add-on may appear in either filtered list but is never qualified without an explicit compatibility row. `role` is SUBSCRIPTION/BASE_PLAN/ADDON, and `lifecycle` is ACTIVE (default), RETIRED or ALL. `offeringRef` is an exact public-ref filter for UI deep links. `asOf` is a UTC calendar date. For default ACTIVE queries, omitted `asOf` means today's UTC date; for explicit RETIRED/ALL queries, omitted `asOf` applies no date filter. A supplied `asOf` always applies `[validFrom,validTo)` to specification, offering and price rows. RETIRED rows may be browsed but never qualify for sale, even when a historical `asOf` falls within their prior validity. A cursor is opaque and bound to all filters and the revision; changed filters or revision require a new first page. Default limit 20, maximum 50. Unknown filters, duplicate parameters, malformed dates and cursors return `400 INVALID_REQUEST`; an unknown revision or offering returns 404 without a fallback to a different revision.
Family validation requests include explicit `sharedDataAccepted` and `guaranteedLineQuotaRequired` booleans when `familyGroupRef` is present. Missing answers are invalid input; a refusal or required per-line quota is a valid but ineligible configuration. Validation reads the published family and account-type rule records, never a client-supplied rule result.

Offering detail takes the UUID `offeringId`, not the public ref. `/poc3/catalog/:ref` resolves an exact `offeringRef` through the list query in the selected catalog revision, then reads detail by its returned ID. Compatible add-ons are explicit allowlist rows for the exact base offering revision; absence denies compatibility. The `/addons` response is `{catalogRevision,baseOfferingId,items:[{offering,maxQuantity}]}` and never implies customer/account qualification. The M4 `POST /api/catalog/validate-configuration` checks current published revision, active/effective offerings, owning customer/account and type, one base per line, explicit add-on compatibility and quantity, and supported family group rules. It returns `QualificationResult` without pricing or persistence. `POST /api/catalog/match`, `quote-preview` and durable quotes are M5 operations and are not exposed by M4.

For validation, structurally malformed or unknown fields return `400 INVALID_REQUEST`; a well-formed but incompatible configuration returns HTTP 200 with `eligible=false`, a stable nonempty violations array and null configuration digest. A valid configuration returns HTTP 200 with `eligible=true`, no violations and a server-derived digest. An outdated `catalogRevision` returns `409 CATALOG_CHANGED`, not a silently upgraded result. No validation path writes catalog, product inventory, quote or order data.

M4 commercial dates are distinct from operational dates: the Offering and charge validity fields describe when an operator may sell those definitions; a later Subscription's parent/base/add-on `activeFrom` and nullable `activeTo` describe when a customer holds them. A synthetic Service's own active interval begins only at deterministic final activation. All operational intervals use UTC timestamps and exclusive ends; no end timestamp is fabricated while active. This contract does not add a service read API in M4.
Each charge includes `applicableConnectionType` (POSTPAID or PREPAID). Cross-type BOTH add-ons have separate MONTH and 30_DAYS recurring prices at the same net fixture amount; qualification and later quote calculation must select the charge matching the account type.

M1 account APIs use the existing ordinary and trusted service credentials. The trusted caller supplies an uppercase `POSTPAID` or `PREPAID` type, an owning `X-CSR-Session`, and two stable UUIDs (`transactionId` in the body and `Idempotency-Key` in the header). The new account inherits the customer's default billing address, starts `ACTIVE`, and has `isDefault=false`. Core CRM persists a request fingerprint, original response fields, correlation ID and success audit atomically. An exact same-session replay returns the original 201 result; a reused key with different input or a reused transaction ID returns 409. A lost response requires an explicit same-key retry; no automatic retry or cross-session replay is allowed. Account lists include all current account statuses; PoC 2 billing discovery continues to expose eligible active accounts only. The demo service credential model does not provide per-CSR customer entitlements; server-owned selection is an M3 boundary.

Example price preview (identifiers shortened for readability, actual UUIDs in implementation):
```json
{"currency":"INR","recurringPeriod":"MONTH","recurringTotal":"588.82","oneTimeTotal":"59.00","firstPeriodTotal":"647.82","catalogRevision":"CAT-DEMO-1","configurationDigest":"<server-digest>","components":[{"lineKey":"L1","componentKey":"BASE","chargeCode":"RENTAL","kind":"RECURRING","netAmount":"499.00","taxAmount":"89.82","grossAmount":"588.82","period":"MONTH"},{"lineKey":"L1","componentKey":"PARENT","chargeCode":"ACTIVATION","kind":"ONE_TIME","netAmount":"50.00","taxAmount":"9.00","grossAmount":"59.00","period":null}]}
```

## 5. FastAPI workspace contracts
All use existing session cookie, server-derived allowed context and origin protection. No browser service credentials. Explicit non-AI routes mirror authorized Core CRM reads and draft/confirm operations through fixed clients. Legacy `/api/chat`, `/api/drafts`, `/api/transactions`, `/api/billing-investigations` unchanged.
| Route | Request / response |
|---|---|
| GET /api/workspace | {contextVersion,customer,account,subscription,order,allowedActions} |
| POST /api/workspace/selection | {contextVersion,kind:CUSTOMER/ACCOUNT/SUBSCRIPTION/ORDER,id}; updated context; ID must be offered/current scoped selection |

P3-M3 tasks 1–2 implement these two workspace routes for current customer/account data. `GET` additionally returns `draft` and `quote`; unavailable subscription/order/quote selections are null. `contextVersion` starts at 0 per demo session and increases when customer/account selection or active draft identity/version changes. A customer selection must come from that session's latest search; an account selection must come from a listed page for its current customer. A stale version returns `409 STALE_CONTEXT`, a foreign/unoffered resource returns 404, and selecting a later-milestone subscription/order returns `409 DOMAIN_UNAVAILABLE`. New customer search clears selected customer/account and account offers. Account listing is the existing `/api/manual/customers/{id}/accounts` route. No new business write or model call occurs in workspace selection.
| POST /api/product-advisories | {contextVersion,message? ,needs?}; exactly one input mode; new advisory run |
| POST /api/product-advisories/{runId}/answers | {version,contextVersion,message? ,needsPatch?}; exactly one; updated run |
| POST /api/product-advisories/{runId}/recommend | {version,contextVersion}; validated recommendation result or clarification |
| POST /api/product-matches | {contextVersion,needs}; deterministic result, no inference |
| POST /api/quotes | {contextVersion,configuration,catalogRevision,advisoryRunId?,advisoryVersion?}; explicit user action, requalify |
| POST /api/product-orders/confirm | {contextVersion,quoteId,quoteVersion,transactionId}, Idempotency-Key; trusted route |
| GET /api/order-transactions/{transactionId} | original owner-scoped result |
| POST /api/order-investigations | {contextVersion,message,mode:AGENTIC/DETERMINISTIC}; selected order required; returns investigation result |
| POST /api/order-investigations/{runId}/restart | {version,contextVersion}; explicit fresh evidence run |
Future customer/account switching in the hybrid workspace clears dependent context and invalidates outstanding reads, candidates and unsubmitted quote access; old committed orders remain unchanged. Existing customer candidate selection rules are retained. Pending confirmation recovery references are kept separately from ordinary context and cannot be replayed under a different session.

P3-M2 implements these direct, model-free browser gateway routes under the existing demo session. They forward to Core CRM with the ordinary tool credential; writes still use the existing trusted review and confirmation routes. Browser requests carry no service token.

| Implemented route | Request / response and scope |
|---|---|
| `GET /api/manual/customers?name=...` (or `mobile`, `customerRef`) | One or more nonblank supported criteria; legacy 10-result cap, `{items,hasMore}`; replaces the session's selectable search candidates and clears customer selection |
| `GET /api/manual/customers/{id}` | Only a current search result or active-draft duplicate candidate; returns existing `CustomerDetail` and selects it in the session |
| `GET /api/manual/customers/{id}/accounts?limit=20&cursor=...` | Requires that customer selection; returns `{items,nextCursor}` from the Core CRM account list, default 20/max 50 |
| `POST /api/manual/customers/{id}/accounts` | Requires selected customer, origin, `{type:POSTPAID|PREPAID,transactionId}` and `Idempotency-Key`; trusted Core CRM call; 201 `AccountSummary`, unchanged default |
| `POST /api/manual/drafts` | `{attributes}`; creates a Core CRM registration draft and binds its ID/version to the session |
| `PATCH /api/manual/drafts/{id}` | `{version,attributes}`; requires the active session draft and exact version, returns the updated draft |

Manual draft confirmation uses the existing `POST /api/drafts/{id}/duplicate-review`, `POST /api/drafts/{id}/confirm`, `GET /api/drafts/{id}` and `GET /api/transactions/{id}` routes. All manual responses are `Cache-Control: no-store`. The current anonymous demo session is not authenticated CSR identity; external access requires a separate authentication and authorization milestone.

The browser saves account creation's selected customer ID/ref, account type, transaction ID and idempotency key in session storage before submission. On a lost or unverified result, the gateway returns `504 ACCOUNT_OUTCOME_UNKNOWN` when Core CRM might have received the write; the UI keeps the same request and offers only an explicit same-key retry for the selected customer. The M1 account ledger has no separate transaction-status GET route, so a list read cannot prove whether this particular write committed. Exact replay returns the original 201; another session cannot replay it. A changed key or body is not a recovery attempt.

Advisory response `{runId,version,contextVersion,status,reason,needs,question,candidates,recommendedCandidateRef,reasonCodes,evidence,correlationId}`. `question` nullable, candidates array, recommendation ref nullable. States and reason codes in [recommendation rules](POC3_RECOMMENDATION_RULES.md); unknown mandatory needs never treated as confirmed. Evidence maps each displayed benefit or price to candidate/charge code. Server validates reason codes before display. Order investigation response `{runId,version,contextVersion,orderRef,orderRevision,status,reason,findings,evidence,correlationId}`; status EXPLAINED/PARTIAL/INCONCLUSIVE/NO_BLOCKER; findings `{taskRef,causeCode,state:CONFIRMED/UNVERIFIED,impactCode,nextActionCode,evidenceRefs}`. No fabricated timeline, ETA or resolution.

## 6. AI tool contracts and controls
| Capability | Tool | Args (exact keys) | Operation |
|---|---|---|---|
| Advisor | list_eligible_offerings | {} | scoped catalog match using confirmed needs |
| Advisor | get_offering_details | {offeringRef} | resolve offered alias only |
| Advisor | get_compatible_products | {offeringRef} | scoped compatibility read |
| Advisor | match_customer_requirements | {} | deterministic matcher |
| Advisor | calculate_configuration_quote | {candidateRef} | nonmutating preview only |
| Advisor | compare_configurations | {candidateRefs} (2–3 distinct) | compare verified candidates |
| Order | get_order_details | {} | current scoped order |
| Order | get_order_tasks | {} | revision-bound tasks |
| Order | get_order_fallout | {} | revision-bound fallout |
| Order | get_resource_reservation | {evidenceRef} | typed reservation evidence |
| Order | get_billing_configuration_status | {evidenceRef} | typed billing setup evidence |
| Order | get_service_provisioning_status | {evidenceRef} | typed service evidence |
| Order | get_order_configuration | {} | immutable reviewed configuration |
| Order | get_order_dependencies | {taskRef} | scoped prerequisites |
Existing customer and billing registries remain distinct. Only one proposal per inference; explicit finish signal no CRM call. Server supplies all actual IDs, tokens, route scopes, revisions and needs. Tool args strict JSON object, reject extra keys/unknown aliases, multiple calls, duplicate read, forbidden tools, stale context before dispatch. Recheck after response. Budgets as in rules/lifecycle are experimental; P2 limits unchanged. Never expose durable quote, submission, task claim, resource allocation, retry or activation as model tools. Logs sanitized; return facts from typed verified fields, not raw model text. Diagnostic operations cannot mutate business DB. Deterministic comparators use same eligible tools, scope and evidence validators without inference.

## 7. Errors, concurrency and compatibility
Existing error envelope `{code,message,correlationId}`; optional safe `reason` and `transactionId` for uncertain submission. 400 INVALID_REQUEST; 401 SESSION_REQUIRED/INVALID_CREDENTIALS; 403 FORBIDDEN; 404 RESOURCE_NOT_FOUND (same for foreign/nonexistent), ORDER_TRANSACTION_NOT_FOUND; 409 CONTEXT_CHANGED, STALE_QUOTE, CATALOG_CHANGED, QUOTE_CONSUMED, IDEMPOTENCY_CONFLICT, TRANSACTION_ID_CONFLICT, ORDER_REVISION_CHANGED, RUN_IN_PROGRESS; 422 QUALIFICATION_FAILED/INVALID_SELECTION/INVALID_TOOL_CALL; 503 DEPENDENCY_UNAVAILABLE/DATABASE_UNAVAILABLE; 504 ORDER_SUBMISSION_OUTCOME_UNKNOWN. No match/partial are valid structured 200 results; no 500 for normal business conditions. For expired quote 409 STALE_QUOTE with safe reason EXPIRED. Exact same-key replay returns original 201 before new eligibility/expiry checks; current status separate. Same session transaction lookup required; 404 does not prove failure. No automatic retry of uncertain write. Quote invalidation on needs correction enforced at gateway for advisory-bound quotes; CRM requires owned exact reviewed quote and explicit confirmation; proposed explicit quote revocation or version binding if standalone caller needs same invariant, finalize M0. Never rely on UI button alone for trust.

## 8. Contract verification and pending decisions
Extend versioned OpenAPI and Markdown together; validate schema, authorized/foreign scopes, exact decimals, unknown fields, stale versions, expired quote, duplicate submit, lost response, no read writes, model offline and legacy regression. Pin TMF versions, payload mapping, selected operations, lifecycle mappings and documented deviations in M0 using official specs; no claim of certification. Proposed DTOs are design contracts pending actual repo inspection and owner approval. No new routes implemented by this document. See [lifecycle](POC3_ORDER_LIFECYCLE.md), [catalog](POC3_PRODUCT_CATALOG.md), [data model](POC3_DATA_MODEL.md).
