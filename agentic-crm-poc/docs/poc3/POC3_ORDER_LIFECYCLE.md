# PoC 3 — Order lifecycle and simulated fulfilment

**Current implementation boundary:** Owner-approved December 2026 extraction keeps the persistent state machine and outer activation transaction in `FulfillmentFlow`. Resource, billing setup, service setup and product inventory mutations execute through their owning Spring services using `MANDATORY` transaction participation. Final completion, resource assignment, profile activation, product/price/family creation and audit commit or roll back together. Failure cleanup uses the same owners. No lifecycle, retry/lease, public API or confirmation-policy change is introduced. [Source mapping, rollback/restart verification and deployment handoff](P3_MODULE_BOUNDARY_VERIFICATION.md).

Version 0.9 | 10 December 2026 | Detailed design candidate for P3-M0 owner review. Approved architecture/ADRs remain binding; new wire formats, fixture values, constraints and policies below require approval before coding.

## 1. Scope and authority
P3-R13–R22, N02–N07; ADR-004. New subscription product order only, one customer and billing account, one or several lines (max 4 proposed), each with one base plan and eligible add-ons. No amendment, cancellation, customer-driven retry, suspension, termination, live provisioning, rating, invoicing or payment. Spring Boot owns all transitions. AI read-only order investigation; can prepare configuration suggestions but cannot submit, reserve, execute tasks or activate. See [catalog](POC3_PRODUCT_CATALOG.md), [data model](POC3_DATA_MODEL.md) and [API contracts](POC3_API_CONTRACTS.md).

## 2. Order states
```mermaid
stateDiagram-v2
 [*] --> DRAFT
 DRAFT --> ACKNOWLEDGED: trusted confirmation
 ACKNOWLEDGED --> IN_PROGRESS: first task claimed
 IN_PROGRESS --> HELD: business blocker
 IN_PROGRESS --> FAILED: terminal failure
 IN_PROGRESS --> COMPLETED: atomic activation
 COMPLETED --> [*]
 FAILED --> [*]
```
DRAFT is quote/configuration projection, not persisted submitted order. HELD is stable read-only diagnostic state in this PoC; no outgoing business transition. FAILED terminal; COMPLETED terminal. Internal names not claimed exact TMF622 enum; adapter mapping approved after version pinning. Item state follows execution of required tasks; items may be staged but no subscription active until order-wide atomic completion. Group activation all-or-none.

## 3. Quote review and trusted submission
CSR chooses valid configuration manually or with AI. Nonmutating match/price preview uses current catalog. Explicit Create Quote persists immutable configuration, prices, catalog version, owner/session, account and expiry (proposed 15 min). Review exact quote reference/version and all line items/charges. Confirm via dedicated trusted route with UUID transactionId and Idempotency-Key. In one transaction: check exact replay first; verify session/scope, quote version, OPEN status, expiry, catalog revision and configuration digest, requalify against same approved configuration, verify account active; insert order/header/items/task graph, initial state history, successful submission transaction and audit; mark quote CONSUMED. No inventory activation. No calls to model within transaction. Different key for consumed quote => conflict. Same key and same original request returns original order reference/status-at-submission, independent of current order state; use status endpoint for current state. Different payload/key reuse => conflict. Concurrent submission serialized by quote row lock and unique quote/order and transaction keys.

If response lost, preserve exact identifiers in session storage; query transaction status with original owner, then same-key explicit retry only if uncertain. A 404 is not proof of nonexecution. No automatic submission retry. Session loss retains recovery reference but blocks new session from replay; safe handoff policy must be approved in M0 (existing P2 issue). Order status reads can be accessed through newly authorized customer selection without granting old draft/transaction ownership.

## 4. Task graph
```mermaid
flowchart TD
 V[Validate accepted configuration] --> N[Reserve MSISDN per line]
 V --> S[Reserve SIM per line]
 N --> B[Stage synthetic billing profile]
 S --> B
 B --> P[Stage synthetic mobile service]
 P --> A[Order-wide final activation]
 A --> C[Complete order]
 N -. blocker .-> F[Persist fallout and stop]
 S -. blocker .-> F
 B -. failure .-> F
 P -. failure .-> F
```
Instantiate reserve/billing/service tasks per line; final activation depends on every line service task and rechecks all prerequisites. Validate at acceptance then task checks structural snapshot and account status; post-acceptance catalog price changes do not invalidate agreed terms. No arbitrary LLM-produced task graph. Controlled failure scenarios use test fixture injection only. Dependencies persisted same order, acyclic, no self-reference, immutable after acceptance.

| Task | Preconditions | Local effect | Example failure |
|---|---|---|---|
| VALIDATE | accepted snapshot | mark checked | ACCOUNT_NOT_ACTIVE |
| RESERVE_MSISDN | validation success | scoped number hold | MSISDN_UNAVAILABLE |
| RESERVE_SIM | validation success | scoped SIM hold | SIM_UNAVAILABLE |
| BILLING_SETUP | both reservations | staged profile | BILLING_PROFILE_REJECTED |
| SERVICE_SETUP | staged billing | staged service | SERVICE_PROFILE_MISMATCH |
| ACTIVATE | all required tasks succeed, holds valid | assign resources, active products/services/profiles, complete order | RESERVATION_EXPIRED |

## 5. Persistent executor
Task states PENDING, RUNNING, SUCCEEDED, BLOCKED, FAILED, SKIPPED. Attempt outcomes RUNNING, SUCCEEDED, BUSINESS_BLOCKED, BUSINESS_FAILED, ABANDONED. Proposed scheduler interval 1s; one local worker initially, concurrent-safe. Claim transaction selects eligible PENDING task for ACKNOWLEDGED/IN_PROGRESS order with all prerequisites SUCCEEDED using row lock (e.g. FOR UPDATE SKIP LOCKED), increments version/attempt count, issues random claim token and lease (proposed 30s), inserts attempt, sets order IN_PROGRESS if needed. Commit claim before execution. Acquire locks in defined order: order then task then resource rows sorted by ID; recheck state, token, version and unexpired lease before effect. Avoid holding locks over inference or network (none in simulator). For local synthetic effects, effect + task completion + attempt outcome committed in one transaction; stable order/line/task keys prevent duplicate effects. Stale claim cannot commit. On process restart or expired RUNNING lease, lock and inspect persisted effect/outcome; if no committed effect, mark attempt ABANDONED and requeue technical interruption, bounded proposed 3 attempts; if effect and success committed, no repeat. Unexpected inconsistency -> FAILED with technical evidence, no activation. This is restart reconciliation, not business retry. No auto retry of BUSINESS_BLOCKED/FAILED. Review exact locking SQL and transaction isolation in M0.

## 6. Resource lifecycle
Minimal fictional SIM/MSISDN pools, no real numbers or external resource APIs. Reserve only AVAILABLE resource under atomic lock; stable order/line/type reservation identity; uniqueness ensures no double hold/assignment. Choose deterministic lowest resourceRef eligible to fixture unless explicit validated selection. Initial expiry 5 min proposed; no automatic extension in current scope. If one reservation succeeds and second fails, failure transition releases all HELD resources for the order; mark staged profiles nonactive; skip unexecuted tasks; keep immutable attempts/fallout. Expiry sweep under order/resource locks transitions affected live order to HELD, releases holds, records reason. Do not expire ASSIGNED resources. Race with activation resolved by locks and time check; only one outcome. No resource recycling of active assignments. Pool fixture includes exhausted and conflicting reservation cases. No provisioning outside DB.

## 7. Final activation transaction
Lock order and all relevant tasks, scoped holds and account. Verify IN_PROGRESS, every mandatory predecessor SUCCEEDED, both required unexpired reservations per line, correct staged profile/service, approved quote snapshot and no conflicting assignment. Insert parent product SUBSCRIPTION and exactly one BASE_PLAN child plus ADDON children for each line, with effective time and immutable price components. Create family group/members when applicable. Convert holds to ASSIGNED and create resource assignments, link staged service/billing profile to parent and activate; mark activation task and all order items SUCCEEDED/COMPLETED, order COMPLETED, history and audit in same transaction. Rollback entire activation on fault; no partially active group or product. Reconcile a lost response by querying persisted order; repeat scheduler cannot create duplicate product instances. Business failure or expiry leaves no active product. Final activation must not generate invoice records.

The same committed activation timestamp starts each new subscription parent, base-plan assignment, add-on assignment and synthetic mobile service. Their exclusive end timestamps are null while active. Catalog definition validity dates are separate and do not set a customer's activation time. No termination or plan-change transition in this PoC sets an end timestamp; later authorized lifecycle operations must preserve historical intervals rather than overwrite the start.

## 8. Diagnostic evidence and AI comparator
Order inquiry exposes status, task dependencies/outcomes and authorized references. Evidence reads scoped to order/customer/account and current order revision; if version changes while running discard old ledger/restart (apply same lesson as P2 comparison defect). Diagnostic tools return task, fallout, reservation, billing setup, service setup or configuration evidence only; never writes. Model selects relevant follow-ups, validator checks cause and impact against typed source fields. Deterministic comparator traverses blocking task/dependency graph and routes reason code to corresponding scoped evidence; distinguish root failure from downstream waiting tasks, collect multiple independent failures, report unknown when insufficient. Suggested next action from allowlisted reason-to-action mapping (e.g. refer to inventory support); no automatic retries or modifications. Do not promise activation time. Proposed model budgets same experimental starting limits as advisor; approve after M11 mock tests.

| Diagnostic reason | Required evidence | Allowed suggested action |
|---|---|---|
| SIM_UNAVAILABLE | failed SIM task + scoped pool result recorded at attempt | Contact inventory support |
| MSISDN_UNAVAILABLE | number task + reservation outcome | Contact number allocation support |
| BILLING_PROFILE_REJECTED | billing task + synthetic validation result | Contact billing support |
| SERVICE_PROFILE_MISMATCH | provisioning task + synthetic error record | Contact provisioning support |
| RESERVATION_EXPIRED | recorded hold expiry + task evidence | Explain expired reservation; refer to order support |
| UNKNOWN | missing/inconsistent evidence | Escalate for manual investigation |
Read historical attempt evidence, not unrelated current pool state as proof of past failure. For multiple blockers report all confirmed independent causes; partial when some unknown; no root-cause claim from status alone.

## 9. Verification matrix
| ID | Test | Expected |
|---|---|---|
| ORD-01 | single line success | one parent, one base, chosen add-ons, two assignments, complete |
| ORD-02 | family success | all 3/4 parents activated atomically |
| ORD-03 | concurrent same-key confirm / lost response | one order, same reference, exact replay |
| ORD-04 | stale/expired quote or changed catalog | no order; requote |
| ORD-05 | different owner/key conflict | rejected, no data disclosure |
| ORD-06 | SIM exhaustion after number held | HELD, release number, no active product |
| ORD-07 | billing/profile failure | FAILED or HELD per fixture, downstream skipped, evidence retained |
| ORD-08 | worker crash after claim | expired lease reconciled; no duplicate side effect |
| ORD-09 | activation failure midway | atomic rollback, no active product or partial family |
| ORD-10 | two orders compete for one resource | at most one hold/assignment |
| ORD-11 | expiry vs activation race | one consistent terminal result |
| ORD-12 | AI foreign/stale refs or write proposal | rejected before dispatch, business digest unchanged |
| ORD-13 | delayed order with multiple blockers / missing evidence | grounded partial/complete explanation, no invented ETA |
| ORD-14 | model offline | manual status, deterministic diagnosis and fulfilment work |
Use isolated disposable DB with independently verified JDBC bindings; synthetic faults only. Freeze clock for expiry tests or inject controlled clock; repeat concurrent tests; retain task/attempt/audit and database assertions. Core CRM runs independently of FastAPI and Ollama. No real service integration. Detailed state mapping and fixture manifest require M0 approval.
