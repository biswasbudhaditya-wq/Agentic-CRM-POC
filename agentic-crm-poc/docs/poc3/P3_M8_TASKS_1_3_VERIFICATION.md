# P3-M8 tasks 1–3 — order acceptance baseline

**Date:** 14 December 2026. **Scope:** owner-authorized contract freeze, V007 schema and trusted Core CRM order confirmation. No FastAPI order gateway, order enquiry, browser order UI, resource reservation, task execution, activation or live demo database migration was performed. No commit or push was made.

## Implemented

- The [M8 execution plan](P3_M8_EXECUTION_PLAN.md#task-1-frozen-decisions-for-the-tasks-13-slice) records replay, quote, review authorization, graph and session-loss decisions. Exact replay checks the original owner/key/body transaction before fresh quote eligibility; the response remains the status-at-submission snapshot.
- `V007__create_product_orders.sql` adds numbered `ORD-` references, order/items, immutable capture history, transaction snapshot, needs-bound quote review authorization, PENDING tasks and same-order dependencies. Deferred cycle checks reject a malformed DAG; a seal blocks late items/tasks/dependencies. The application role cannot update tasks or insert inventory. V001–V006 were not changed.
- Trusted Core `POST /api/product-orders/confirm` accepts exact quote/version/transaction UUID and UUID `Idempotency-Key`. It checks owner, active customer/account, OPEN/unexpired quote, latest published catalog revision and recomputed configuration digest/price. One database transaction inserts order/items/fixed task graph/history/transaction/audit and consumes the quote. It returns `ACKNOWLEDGED`; no product or resource row is created. Ordinary CRM token cannot call it.
- A needs-bound quote fails with `409 QUOTE_REVIEW_REQUIRED` until a matching persisted CURRENT authorization exists. A REVOKED authorization cannot pass. Task 5 must implement trusted current-session creation and revoke-before-correction; the current M5/M7 UI quotes cannot yet be ordered. Direct unversioned trusted Core quotes can be ordered in this slice.

## Verification

`JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home mvn -q -DskipTests package` passed. With `PGHOST=127.0.0.1 PGPORT=5432` and the same Java 17 path, `node integration-tests/run-m4.mjs --poc3-m8-capture` passed against fresh and PoC 2 upgrade disposable PostgreSQL 17.12 databases; both services and databases were removed. [Full sanitized log](../../integration-tests/evidence/poc3-m8-tasks1-3-20261214.log).

The integrated check asserted: one order from concurrent exact-key submissions; unchanged original replay result; conflicts for changed payload/key or transaction ID; foreign quote 404; consumed/expired/wrong-version quote rejection; needs-bound quote fail-closed, CURRENT authorization pass and REVOKED authorization rejection; one-line and three-line task counts/dependencies; no active task or inventory row; graph seal, cycle and cross-quote-item negative probes; one audit/transaction for the first accepted order; injected history failure rolling back order, tasks and quote consumption, followed by successful explicit same-key retry. The app role had order INSERT but neither task UPDATE nor product inventory INSERT. These checks use test-only synthetic SQL on disposable databases.

M5 Core API and the six-case M7 integrated Advisor modes passed again on separate disposable databases. Core OpenAPI YAML parsed and includes the new trusted confirm path; Java package, JS syntax and `git diff --check` passed. The first local run after a shared trigger refactor exposed a PL/pgSQL branch error; the trigger was corrected and the complete fresh/upgrade panel reran successfully. The final evidence log contains the passing run.

## Remaining boundaries

Task 4 must add current order and original transaction enquiry; task 5 must bind and revoke quote review authorizations through the session-scoped gateway and handle uncertain confirmation; task 6 adds explicit UI review and status. The `Location` returned by confirmation names a task-4 route that is not yet served. No live V007 migration or end-to-end order action is available to the user. M10 must extend the V007 capture-only status/task update guards for deterministic fulfilment. Independent human review and M8 acceptance remain open.
