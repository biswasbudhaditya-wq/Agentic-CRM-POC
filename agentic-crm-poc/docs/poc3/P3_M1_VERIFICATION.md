# P3-M1 verification and review — 10 December 2026

## Scope and baseline

The owner authorized P3-M1 tasks 1–7. This local change extends billing accounts, preserves the legacy default, adds customer-scoped list and trusted create APIs, tests real multiple-account billing discovery, and updates the API contract. Branch: `poc3-development`; pre-change HEAD: `78700072b416ae6c34f7cb4d7aab1f4a44f6b6b8`. No application commit, push, demo database migration, new dependency, or P3-M2 work was performed.

## Implementation evidence

| Area | Evidence |
|---|---|
| Migration and default | `database/migrations/V003__extend_billing_accounts.sql`; `ConfirmationService.java`, `CustomerQueries.java` |
| Account read/write | `AccountController.java`, `AccountService.java`; `docs/core-crm.openapi.yaml`, `docs/poc3/POC3_API_CONTRACTS.md` |
| Disposable verification | `integration-tests/run-m4.mjs --poc3-m1`; `integration-tests/poc3-m1-accounts.mjs` |

V003 preserves V001/V002, backfills all legacy accounts as POSTPAID defaults, removes single-account uniqueness, limits each customer to one default, and adds a server-owned account creation ledger. Create uses the trusted action credential, owning CSR session, UUID transaction ID and idempotency key. Exact same-session replay returns the original result; key or transaction reuse with different details conflicts. The account, ledger and linked success audit commit together. New accounts are nondefault and reuse the same-customer default billing address. The old customer detail still projects its default account.

## Verification executed

All database write tests used the integrated runner, which verified each Core CRM and billing JDBC connection against a disposable PostgreSQL 17.12 database. Tests never targeted the user demo database. JDK 17 and the existing local dependencies were used.

| Command or check | Observed result |
|---|---|
| `mvn -o -q -DskipTests package` with JDK 17 | Passed. |
| `node --check integration-tests/poc3-m1-accounts.mjs`; `git diff --check` | Passed. |
| Ruby YAML parse and local `$ref` resolution for `docs/core-crm.openapi.yaml` | Passed; 324 local references resolved. |
| `node integration-tests/run-m4.mjs --poc3-m1` | Passed. Customer read and confirmation regressions; account auth, validation, pagination, ownership, exact/concurrent/lost-response replay, conflicts, default preservation, billing discovery, reader privileges, address ownership, audit link, forced rollback and retry. |
| `node integration-tests/run-m4.mjs --poc2-m2` | Passed. Fifteen fixtures, 12 database constraint probes, 13-table billing reader restrictions, legacy customer and confirmation checks. |
| `node integration-tests/run-m4.mjs --poc2-m3` | Passed. 117 standalone billing HTTP checks, 15 fixtures, read-only repeatable-read and unchanged PoC 1/billing snapshots, billing outage and legacy checks. |
| `node integration-tests/run-m4.mjs` | Passed. Legacy M4 API/database suites, live Gemma chat, sessions, trusted actions, response recovery and Vite workflow; two linked registrations persisted only in disposable databases. |
| Fresh disposable V001–V003 install then seed | Passed. Fifty billing accounts, fifty defaults, zero account creation transactions. |

The focused M1 test also showed account creation did not produce a subscription; the existing P2 billing account discovery returned all three accounts in its test case. Every runner cleaned its disposable database and temporary login. A separate temporary PostgreSQL cluster was used solely to host these tests and removed after verification.

## Separate diff review

Reviewed the new controller/service, V003 migration, existing registration and customer detail changes, OpenAPI and contract updates, test runner and new tests against P3-M1 contracts and the five approved architecture decisions. Reviewed transaction rollback, same-session replay, lock ordering, account/customer/address scope, restricted billing reader, legacy default selection and unchanged historical billing snapshots. No new Critical, High, Medium or Low defect was found in this pass.

The demo credential/session model still permits a trusted caller to choose any known customer ID; server-owned workspace context and stronger selection binding belong to P3-M3. This is the existing prototype trust boundary, documented in `AGENTS.md`, rather than a newly introduced authorization guarantee. M1 records correlation IDs and successful account-list/create audit; comprehensive started/failed interaction telemetry and business evaluation remain scheduled for later milestones. These are explicit scope limits, not passed later-milestone gates.

The seven outstanding PoC 2 findings remain deferred to end-phase review by owner decision; the Gemma first-lookup priority gate remains failed. Formal independent human code review and any owner acceptance or publication decision remain separate. No commit or push was made.
