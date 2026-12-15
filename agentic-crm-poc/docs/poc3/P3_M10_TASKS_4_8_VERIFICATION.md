# P3-M10 tasks 4–8 — implementation verification

14–15 December 2026. Author-side implementation and separately owner-authorized live V009_1 migration; independent human review and owner acceptance remain open.

## Delivered

- Additive `V009_1__enable_fulfillment_effects.sql` follows the owner-applied V009. It grants effect and activation writes, permits bounded expired third-attempt failure, binds active product/staged profile writes to a live claimed task, and rejects new holds for a HELD order. The proposed V010 evaluation slot is unchanged.
- A local Core CRM worker polls once per second only when `CRM_FULFILLMENT_ENABLED=true` and V009_1 grants are present. It reconciles expired claims and executes one eligible task per order per poll. Each effect and its attempt/task outcome share a database transaction. No gateway or model task-execution route was added.
- Validation, one-type-at-a-time synthetic reservation, staged billing/service profiles, order-wide atomic activation, historical product prices, family membership, resource assignment, business fallout, held-resource release and terminal status/history/audit are implemented. A failed activation transaction leaves no partial active inventory. Business failure is not retried.
- Order detail now includes `attempts[]` and `fallout[]`. The workspace shows task outcomes, attempt reasons, fallout evidence references, status history and a scoped refresh action. The existing Core read works against pre-V009 disposable schemas with empty arrays.

## Checks

| Verification | Result |
|---|---|
| Java 17 `mvn -q -DskipTests package` and React `npm run build` | Passed |
| `node integration-tests/run-m4.mjs --poc3-m10-fulfillment` | Passed on six verified disposable PostgreSQL 17.12 databases: family, partial shortage, activation fault/recovery, technical limit, single-line pool, and PoC 2 upgrade pool. All temporary Core processes and databases were removed. |
| Single-line activation | One active subscription parent and base plan, two assignments, active staged profiles, six successful tasks/attempts, and completed order/history |
| Three-line family activation | Six active products, six assignments, one active group with three members and one shared activation timestamp |
| Pool exhaustion and partial hold | Eight orders completed from the eight-pair pool; ninth HELD with fallout and no product. Separately, a missing SIM released a prior number hold and left no active product. |
| Injected activation failure and lease recovery | Forced assignment-insert failure rolled back all products/assignments. After a disposable fixture shortened the failed claim lease, the attempt became ABANDONED and one new claim completed the order without duplicate effects. |
| Three technical lease failures | Third abandoned attempt ended the activation task and order as FAILED, released both held resources, and left zero products. |
| Reservation expiry | Focused disposable `CRM_M10_ONLY=expiry` run passed: a hold shortened after a failed activation was rejected on retry, both holds became EXPIRED, and no product activated. |
| `--poc3-m8-capture` and `--poc3-m10-claim` | Fresh and upgrade disposable paths passed after the changes |
| `--poc3-m8-browser` | Passed Core/gateway/browser order review, lost-response recovery, order enquiry, expiry guard and desktop/390 px layout regression; synthetic screenshots saved under `integration-tests/evidence/`. |

The integrated test used the runner's independently verified JDBC binding and a local Core instance with the worker enabled. It did not apply V009_1 to the live demo or call any live claim route. The owner-controlled Core, gateway and Vite processes were untouched.

## Review and remaining gates

- During review, V010 naming conflicted with the reserved evaluation migration. The effect migration was renamed V009_1 before publication. V006 deferred tree checks needed row-lock privileges, so V009_1 grants the narrow product/group update columns; V006 guards still reject unsupported lifecycle changes. A HELD order was also prevented from making a new reservation through both Core policy and a database guard; a focused disposable test passed.
- A production restart kill was simulated with an activation transaction fault plus expired-lease reconciliation on disposable data. A real process kill/restart and a timed concurrent expiry-versus-activation race were not independently exercised in this pass. They remain verification cases before owner acceptance.
- The changed live M10 completed/held screen has not been manually inspected. The browser regression covers M8 order capture and workspace compatibility, not the complete M10 presentation.
- The owner separately authorized and applied live V009_1 on 15 December 2026, as recorded below. `CRM_FULFILLMENT_ENABLED=true` and a Core restart remain separate activation steps; neither was done in this migration turn. No commit or push was requested.

## Owner-authorized live V009_1 migration — 15 December 2026

Preflight verified `agentic_crm_poc` at `127.0.0.1:5432` on PostgreSQL 17.12, all four V009 tables, the validated V009 pending-task constraint, absent V009_1 functions/grants, and 56 customers, 57 billing accounts, zero orders/products, 199 audit rows, 16 resources, zero reservations/assignments/attempts.

A custom-format backup was created at `/private/tmp/agentic_crm_poc_pre_v009_1_20261215_D9ywNk.dump` (274,418 bytes; SHA-256 `041bdc1975e3ab47325faec74b31d929ed296775b69d60773a10ddc78770e8a2`). `pg_restore -l` listed customer, account, order, resource and attempt table data. The migration applied once with `psql --single-transaction -v ON_ERROR_STOP=1`; exit status was zero.

Postflight found the product provenance and held-order reservation functions, four enabled V009_1 guards, intended app-role INSERT/sequence grants, zero rows in the new fulfilment/profile tables, and unchanged business/resource counts. No live order was claimed or activated. The owner-controlled Core CRM, gateway and Vite processes were not restarted; no worker configuration was changed.

## M10 follow-up tasks 1–3 — 15 December 2026

The owner authorized worker activation and verification after V009_1. Core CRM was rebuilt and restarted on `127.0.0.1:8080` with `CRM_FULFILLMENT_ENABLED=true`; `/api/health` returned `200 {"status":"UP"}`. The gateway and Vite remained available on ports 8000 and 3000. Core now runs in an assistant-managed command session rather than the owner's former terminal session; restarting it from the terminal requires the same worker flag.

One synthetic order was submitted through the `/poc3` browser flow for `CRM-000001` / `BA-000001`: quote `QT-000001`, order `ORD-000001` (`080c5f51-ff8b-4d12-b36d-46f627faa805`). It reached `COMPLETED`; the UI displayed six `SUCCEEDED` tasks and the `ACKNOWLEDGED → IN_PROGRESS → COMPLETED` history. A read-only database check found six successful tasks, two active product inventory rows, two resource assignments, and zero fallout events. The desktop and 390-pixel browser captures are in `integration-tests/evidence/poc3-m10-live-completed-{desktop,mobile}.png`. Browser inspection found a stale acknowledgement notice on the completed screen; `OrderWorkspace.tsx` now suppresses it for terminal order status. The UI build passed and the existing completed order was reopened in Chrome to inspect the updated screen without creating another order.

`JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home node integration-tests/run-m4.mjs --poc3-m10-restart-race` passed on a new disposable PostgreSQL 17.12 database. The first case injected an activation transaction failure, sent `SIGKILL` to the actual Core JVM with a durable `RUNNING` claim, expired its test lease, started a new JVM against the same database, and observed one abandoned attempt followed by `COMPLETED`, six successful tasks, two products and two assignments. The second case delayed activation's assignment inserts while an expiry HTTP request ran concurrently. The expiry call took 2,906 ms and expired both holds; lease recovery moved the order to `HELD` with zero products, zero assignments and zero held reservations. The disposable Core processes and database were removed. This case verifies the expiry-winning outcome; the activation-winning outcome is covered by the completed live order and the other disposable success cases, though not by this exact timed race setup.

Independent human code review and owner acceptance remain separate gates. No commit or push was requested in this follow-up.
