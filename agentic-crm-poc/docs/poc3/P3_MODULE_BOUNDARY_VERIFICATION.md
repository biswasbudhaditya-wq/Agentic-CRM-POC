# Module-boundary corrections — implementation and verification

**28 December 2026 · Owner-authorized implementation · Author verification PASS.** Independent review and owner acceptance remain pending. Baseline commit `3ba3103e9dde07c6950302560ff3bea231ab277b` on `poc3-development`; pre-existing SNAG-001/002 working changes and unrelated workspace files were preserved. This delivery creates no commit, tag or push and does not start M15.

## Finding dispositions

| Finding | Severity | Result |
|---|---|---|
| ARCH-B01 — Reporting SQL/calculations in REST controller | Medium | Corrected: authentication/routing in controller, orchestration/calculation in service, criteria validation in a SQL-free record, SQL in repository. Restricted read connection and transaction retained. |
| ARCH-B02 — Fulfilment cross-domain mutations | Medium | Corrected: resource, synthetic billing/service and product inventory writes use owner services. Coordinator transaction/order/task ownership retained; task operations reject independent invocation. |
| Historical architecture presented as current | Documentation | PoC1 document preserved with a prominent current-architecture link; PoC3 architecture/lifecycle/contracts updated with implemented ownership. |

These dispositions cover the two reviewed boundaries, not every possible architectural issue. Author diff/transaction review identified no new Critical or High finding in this scope. This is not an independent human review or release acceptance.

## Implemented source boundaries

| Component | Responsibility |
|---|---|
| [EvaluationController](../../crm-backend/src/main/java/com/agenticcrm/core/EvaluationController.java) | Existing routes, token/session boundary, correlation/cache headers and HTTP response handling; no SQL/JDBC. |
| [EvaluationFilter](../../crm-backend/src/main/java/com/agenticcrm/core/EvaluationFilter.java) | Validated immutable parameter map, date/version/enum/pagination bounds; no SQL column mappings or predicates. |
| [EvaluationService](../../crm-backend/src/main/java/com/agenticcrm/core/EvaluationService.java) | Reporting orchestration, denominator/percentage/provisional fields, result assembly, filtered detail and export limit; each complete response uses one existing evaluation read snapshot. |
| [EvaluationRepository](../../crm-backend/src/main/java/com/agenticcrm/core/EvaluationRepository.java) | Fixed/allowlisted parameterized queries for metadata, aggregates, distributions, rows, count and details. |
| [EvaluationDatabase](../../crm-backend/src/main/java/com/agenticcrm/core/EvaluationDatabase.java) | Unchanged separate restricted connection, permission checks, read-only repeatable-read transaction and deadline; no fallback to business connection. |
| [FulfillmentFlow](../../crm-backend/src/main/java/com/agenticcrm/core/FulfillmentFlow.java) | Outer transaction, locked order/task scope, accepted-snapshot checks, deterministic dispatch, leases/reconciliation, failure decisions and order/task/history/audit writes. |
| [ResourceInventory](../../crm-backend/src/main/java/com/agenticcrm/core/ResourceInventory.java) | Existing read/manual reservation behavior plus internal per-task reservation, hold checks/locks, assignment and failure cleanup. Per-task reservation remains separate from the existing two-resource operation because their behavior differs. |
| [SyntheticBillingSetup](../../crm-backend/src/main/java/com/agenticcrm/core/SyntheticBillingSetup.java) | Synthetic billing profile stage/readiness/activation/failure. |
| [SyntheticServiceSetup](../../crm-backend/src/main/java/com/agenticcrm/core/SyntheticServiceSetup.java) | Service stage/readiness/activation/failure; consult billing readiness through the billing owner. |
| [ProductInventoryActivation](../../crm-backend/src/main/java/com/agenticcrm/core/ProductInventoryActivation.java) | Products, parent-child relationships, agreed quote-price snapshots, family group/members; existing subscription read projection uses this same inventory. |
| [FulfillmentOrder](../../crm-backend/src/main/java/com/agenticcrm/core/FulfillmentOrder.java) | Internal immutable scope read under the order row lock; no browser/model endpoint accepts it. |

No new dependencies, framework, deployment, database migration, credentials, model, external interface or configuration were introduced. No database/business-record changes were made outside runner-created disposable fixtures. Existing public API/error/confirmation contracts are retained; the previously approved search-only SNAG-001 behavior remains effective.

## Transaction and compatibility review

- Evaluation authorization still occurs before service work; dependency unavailability, validation and repository exceptions retain their established mapping. All reads needed for one report remain inside the same restricted snapshot; provisional quality, unavailable human metrics and reporting-policy denominators are unchanged.
- `FulfillmentFlow.execute`/`reconcile` retain the outer Spring transaction and order/task lock order. All15new public internal domain operations use `MANDATORY`, verified through real Spring transaction interception without opening a database connection.
- Hold locks retain stable resource order. Product/price/family creation occurs before per-line resource assignment → billing activation → service activation; resource finalization and order/task completion follow inside that same transaction. No `REQUIRES_NEW`, asynchronous commit or new retry was introduced. Cleanup after HELD/FAILED also delegates within that transaction.
- A baseline/source comparison retained all35fulfilment DML statements with zero missing or unexpected statements. Readiness now checks billing and service through their owners rather than one cross-domain join; the order lock and enclosing transaction remain. No throughput improvement is claimed.

## Executed verification

Environment: existing macOS/Java17/Maven offline cache, Node24, agent virtual environment and PostgreSQL17.12. No installs. The existing runner created separate databases/services/read logins, checked actual JDBC pool bindings via `pg_stat_activity`, and asserted cleanup. No owner server was stopped/restarted. Browser checks used isolated headless profiles and synthetic fixtures; real CSR usability and independent acceptance were not measured.

| Check | Observed result |
|---|---|
| Java17 `mvn -o -q -f crm-backend/pom.xml package` | PASS; rebuilt executable jar |
| `python3 integration-tests/check_module_boundaries.py` | PASS:15Spring-proxied task operations reject independent invocation before SQL |
| `python3 integration-tests/check_mobile_search_core.py` | PASS:77Core search/error/unchanged-registration assertions |
| Agent `.venv/bin/python -m unittest discover -s tests` | PASS:359tests |
| `node --experimental-strip-types --test integration-tests/*.test.mjs` | PASS:36checks |
| `run-m4.mjs --poc3-m14-analytics` | PASS before extraction, after analytics extraction and on final build:429API assertions each, populated/empty desktop/390px browser, permissions and no business mutations |
| `run-m4.mjs --poc3-m10-fulfillment` | PASS all8groups:family,partial shortage,early fault,new late fault,technical limit,expiry,pool competition,upgrade |
| `run-m4.mjs --poc3-m10-claim` | PASS fresh/upgrade claim/dependency/concurrency/stale-token checks |
| `run-m4.mjs --poc3-m10-restart-race` | PASS actual JVM SIGKILL/restart/lease recovery and timed expiry/activation serialization |
| `run-m4.mjs --poc3-m1` | PASS customer reads/confirmation recovery/authorization/concurrent replay/rollback and multiple-account creation/scope/audit |
| `run-m4.mjs --poc3-m11-diagnostic` | PASS scoped snapshot/rules/offline fallback/stale revision/restart and responsive browser |
| `run-m4.mjs --poc3-m12-invoices` | PASS invoice/rules/evidence/scope and responsive browser |
| `run-m4.mjs --poc3-subscription-journey` | PASS entry/quote/order/progress/recovery/inventory:two completed subscriptions,one held order,no duplicate orders or customer/account/invoice mutation |
| Author source/DML review and `git diff --check` | PASS within reviewed scope |

**Initial regression failure retained:** The first M1 run expected formatted mobile search `+(202) 555-0102` to succeed. That expectation was obsolete under the already owner-approved SNAG-001 contract, not caused by these boundary changes. `customer-read-smoke.mjs` now uses canonical `2025550102` for successful lookup and explicitly rejects formatted,9/11digit and Unicode values. Registration normalization remains unchanged. The rerun passes, including unchanged lookup-audit counts. The failed log is preserved alongside the successful rerun.

**New late rollback scenario:** A disposable trigger rejects the final `product_orders` transition to COMPLETED, after domain effects and task updates. Assertions verify no products/assignments/ASSIGNED resources/ACTIVE billing or services, original STAGED profiles, no activation-task success and an IN_PROGRESS order. Dropping the test trigger and expiring the owned claim allows bounded recovery to complete once with two products and two assignments. Existing family/early-fault/expiry/attempt-limit and real restart/race checks remain passing.

## Frozen evidence and repeatability

[Manifest and source/jar/artifact hashes](../../integration-tests/evidence/module-boundaries-2026-12-28/manifest.json). The directory contains13logs, including original failure and rerun, and21fresh browser artifacts. Existing historical tracked screenshot bytes were restored after archiving the new results. See [fulfilment log](../../integration-tests/evidence/module-boundaries-2026-12-28/m10-fulfillment.log), [final analytics](../../integration-tests/evidence/module-boundaries-2026-12-28/poc3-m14-analytics-final.log), [restart/race](../../integration-tests/evidence/module-boundaries-2026-12-28/poc3-m10-restart-race-final.log) and [subscription journey](../../integration-tests/evidence/module-boundaries-2026-12-28/poc3-subscription-journey-rerun.log).

Run Node integration modes from the project root with `JAVA_HOME` pointing to existing Java17 and loopback PostgreSQL (`PGHOST=127.0.0.1`, `PGPORT=5432`). The existing `run-m4.mjs` remains the approved disposable write-test entry point. No standalone write test should be aimed at demo data. Use `CRM_M10_ONLY=latefault` with the fulfilment mode for the focused new rollback scenario. Source and frozen hash checks make later changes distinguishable from this run.

## Owner handoff

The two corrections are implemented and author-verified. Restart the rebuilt **Core CRM** when ready, retaining your existing fulfilment/connection settings. This extraction needs no migration or AI-agent restart. Any still-pending SNAG-001/002 agent/UI deployment remains governed by its separate handoff. No live restart, commit/push, formal owner acceptance, independent review or M15 action was performed. Existing failed AI/voice/human gates and unrelated snags remain recorded.
