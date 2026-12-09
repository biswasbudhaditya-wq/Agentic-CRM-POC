# PoC 3 — API and tool contract design

Version 0.9 | 10 December 2026 | Detailed design candidate for P3-M0 owner review. Approved architecture/ADRs remain binding; new wire formats, fixture values, constraints and policies below require approval before coding.

## 1. Contract strategy
P3-R01–R30, ADR-005. Preserve [PoC 1 API](../API_CONTRACTS.md), [PoC 2 API](../poc2/POC2_API_CONTRACTS.md) and existing OpenAPI. New routes below are proposed local application contracts, NOT claims of exact TMF conformance. P3-M0 pins official API versions and defines selected TMF adapters and deviations using [TMF alignment](POC3_TMF_ALIGNMENT.md). Adapters call same domain services; no duplicated business rules. Do not expose speculative `/tmf-api/.../v5` routes before approval. Core CRM :8080, FastAPI :8000, browser same-origin :3000. Core CRM independently callable without AI. All examples synthetic.

## 2. Conventions and authorization
Paths below include `/api`. UUID IDs, opaque public refs, camelCase JSON, signed fixed-two-decimal INR strings, ISO UTC timestamps, explicit dates/validity. Required fields unless marked optional or nullable; reject unknown fields, malformed values and excessive limits. Every response echoes `X-Correlation-Id`; diagnostics also use server-generated step IDs and run IDs. Page size default 20 max 50 for lists, stable sort by reference then UUID; `cursor` opaque and scope-bound, response `{items,nextCursor}`. Existing 10-result search cap unchanged. Core CRM accepts `X-CSR-Session` only from authorized service callers; browser cookie opaque HTTP-only same-site and origin checked for POST. Session context validated by gateway and business relationship checked independently by CRM. Existing tokens retain scope. Proposed separate catalog/diagnostic read credential and order trusted action credential, limited privileges; exact configuration M0. No token in browser/model/logs. Diagnostic/business read operations use SELECT-only paths; existing PoC1 authorized lookup audit unchanged. Evaluation collector separate writer.

## 3. Core CRM operations
| Method/path | Request and success DTO | Authority / TMF reference |
|---|---|---|
| GET /api/customers/{customerId}/accounts | scoped list AccountSummary | read / 666 |
| POST /api/customers/{customerId}/accounts | {type,transactionId}, Idempotency-Key; 201 AccountSummary; never changes default | trusted / 666 |
| GET /api/customers/{customerId}/workspace | Customer360 with accounts, subscriptions, order and bill summaries; paginated child collections | read / 629,666,637,622,678 |
| GET /api/catalog/offerings | filters type,role,asOf,catalogRevision optional; paged Offering | read / 620 |
| GET /api/catalog/offerings/{offeringId} | Offering | read / 620 |
| GET /api/catalog/offerings/{offeringId}/addons | eligible compatibility definitions, not customer qualification | read / 620,760 |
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
| Offering | id, offeringRef, revision, specificationRef, role, connectionType, lifecycle, validFrom, validTo nullable, characteristics, charges[]; server-derived |
| Needs | version, connectionType, budget {amount,basis,hard}, allowSharedData, lines[] as [rules](POC3_RECOMMENDATION_RULES.md); nullable/unknown explicitly modeled |
| Configuration | lines[{lineKey,parentOfferingId,baseOfferingId,addons:[{offeringId,quantity}]}], familyGroupRef optional; 1–4 lines |
| QualificationResult | eligible, violations[{code,lineKey?,field?,message}], catalogRevision, configurationDigest |
| MatchResult | status MATCHED/NO_MATCH/NEEDS_CLARIFICATION/LIMIT_REACHED, catalogRevision, needsVersion, candidates[], unmetCriteria[]; no invalid candidate in eligible list |
| Candidate | candidateRef, configuration, price, verifiedBenefits[], unmetPreferences[], rank; stable server ref bound to revision/needs digest |
| PriceBreakdown | currency, recurringPeriod MONTH/30_DAYS, recurringTotal, oneTimeTotal, firstPeriodTotal, components[{lineKey,componentKey,chargeCode,kind,netAmount,taxAmount,grossAmount,period nullable}], catalogRevision, configurationDigest |
| Quote | id, quoteRef, version, customerId, accountId, status, configuration, price, catalogRevision, expiresAt, needsVersion nullable |
| SubmissionResult | transactionId, orderId, orderRef, quoteId, quoteVersion, status ACKNOWLEDGED, submittedAt |
| Subscription | id, productRef, customerId, accountId, status, basePlan, products[], groupRef nullable, activeFrom, agreedPrices, resources[] masked |
| OrderSummary | id, orderRef, customerId, accountId, status, version, submittedAt |
| OrderDetail | OrderSummary fields plus quoteRef, immutable reviewed configuration/price, items[], completedAt nullable, status history |
| Task | taskRef, lineKey nullable, type, state, prerequisites[], resultCode nullable, evidenceRefs[], updatedAt |
| Fallout | falloutRef, taskRef, reasonCode, evidenceRefs[], occurredAt |
| Evidence | ref, type, taskRef, orderRevision, reasonCode, typed safe facts, observedAt; no raw downstream payload |
Amounts calculated by CRM, not LLM. `catalogRevision` immutable snapshot; `configurationDigest` canonical server-generated digest over scope, revision and normalized configuration; digest not authorization. Quote creation revalidates independently; submit verifies exact stored quote/version. For family group explicit primary/member roles encoded in offerings. Do not accept client-supplied totals, inventory status, task state or resource assignment.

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
| POST /api/product-advisories | {contextVersion,message? ,needs?}; exactly one input mode; new advisory run |
| POST /api/product-advisories/{runId}/answers | {version,contextVersion,message? ,needsPatch?}; exactly one; updated run |
| POST /api/product-advisories/{runId}/recommend | {version,contextVersion}; validated recommendation result or clarification |
| POST /api/product-matches | {contextVersion,needs}; deterministic result, no inference |
| POST /api/quotes | {contextVersion,configuration,catalogRevision,advisoryRunId?,advisoryVersion?}; explicit user action, requalify |
| POST /api/product-orders/confirm | {contextVersion,quoteId,quoteVersion,transactionId}, Idempotency-Key; trusted route |
| GET /api/order-transactions/{transactionId} | original owner-scoped result |
| POST /api/order-investigations | {contextVersion,message,mode:AGENTIC/DETERMINISTIC}; selected order required; returns investigation result |
| POST /api/order-investigations/{runId}/restart | {version,contextVersion}; explicit fresh evidence run |
Additional manual browse endpoints map to CRM routes above; define exact UI route names with screen design in M0. Customer/account switch clears dependent context and invalidates outstanding reads, candidates and unsubmitted quote access through current workspace; old committed orders unchanged. Existing customer candidate selection rules retained. Pending confirmation recovery references kept separately from ordinary context and cannot be replayed under a different session.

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
