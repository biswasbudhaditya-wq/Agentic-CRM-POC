# P3-M10 tasks 1–3 verification — 14 December 2026

## Scope and result

Implemented the deterministic fulfilment execution contract, additive V009 persistence, and trusted Core CRM claim transaction. No production worker, task effects, resource reservation, activation, gateway route or UI was added. V009 was applied only to disposable test databases. The live demo remains on V008_1.

## Checks executed

| Check | Result |
|---|---|
| `JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home mvn -q -DskipTests package` in `crm-backend` | Passed |
| `PGHOST=127.0.0.1 PGPORT=5432 JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home node integration-tests/run-m4.mjs --poc3-m10-claim` | Passed on verified fresh and PoC 2 upgrade disposable PostgreSQL 17.12 databases; both Core processes and databases cleaned up |
| `node integration-tests/run-m4.mjs --poc3-m8-capture` | Passed on fresh and upgrade disposable databases before the final V009 guard tightening; V009 is not part of that mode |
| OpenAPI YAML parse and `git diff --check` | Passed before the final claim revision; final diff check recorded at handoff |

The focused test confirmed owner isolation, trusted-token enforcement, one claim under concurrent VALIDATE requests, prerequisite blocking, two distinct concurrent reserve claims after test-only VALIDATE success, order revision progression, immutable attempt history, stale/wrong claim rejection, and deferred task/attempt outcome consistency. It rejected fallout evidence for a RUNNING attempt. Claims wrote no resource reservations, fallout events, staged profiles, product assignments or activation records.

## Review findings and limits

- Review found that later independent task claims initially left the order revision unchanged. The executor now increments it for every successful claim; the focused test verifies the revision reaches five after the first claim, test-only validation success, and two reserve claims.
- The `completeSuccess` method is an internal transaction boundary with no production caller. The focused test simulates its database updates in a disposable transaction; Java method invocation, task-specific effect idempotency, lease expiry/restart reconciliation, and final activation remain for tasks 4–8.
- A live claim against the demo would leave an order IN_PROGRESS because no worker completes it yet. The owner subsequently authorized and applied V009; the claim route must remain unused on live orders until later M10 work.
- Independent human review remains deferred by the owner. No Git commit or push is authorized by this task request.

## Owner-authorized live V009 migration — 14 December 2026

The owner separately requested V009. Preflight verified `agentic_crm_poc` at `127.0.0.1:5432`, PostgreSQL 17.12, the V007 task check, absent V009 objects, and the V008_1 pool: 16 AVAILABLE resources with eight 10-digit MSISDNs and eight 15-digit SIMs. Baseline counts were 56 customers, 57 accounts, zero orders/products, 199 audit events and zero resource reservations/assignments.

A verified custom-format backup was created at `/private/tmp/agentic_crm_poc_pre_v009_20261214_XXXXXX.dump` (241,972 bytes; SHA-256 `f2b87b4b2775b498a2ed2e2c3c2c3b12c4e7de5b0444f2eb3f1229a176ad254d`). `pg_restore -l` listed customer, account, order and resource table data. `V009__create_fulfillment_execution.sql` applied once with `psql --single-transaction -v ON_ERROR_STOP=1`; exit status was zero.

Postflight found all four new tables empty, seven expected non-internal guards enabled, the validated `fulfillment_tasks_pending_check` replacing `fulfillment_tasks_check2`, application INSERT on attempts, and no application INSERT on staged billing/service profiles or product inventory. Business and resource counts matched preflight. No order was claimed, no live business record was changed, and the owner's Core CRM/FastAPI/Vite processes were not restarted. A running older Core build will require the owner to restart it before the new claim route exists; the route should not be used until task effects are implemented.
