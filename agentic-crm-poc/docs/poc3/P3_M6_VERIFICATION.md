# P3-M6 verification — common product inventory

**Date:** 13 December 2026. **Branch:** `poc3-development`. **Status:** tasks 1–8 implemented and locally verified; V006 later applied to the user demo database with owner authorization. Independent human review and owner acceptance remain open. No commit or push was performed.

## Scope and evidence

| Requirement and scenario | Result | Evidence |
|---|---|---|
| R03, R13; T08 — zero/multiple subscriptions and accounts | Pass | Account-scoped Core and gateway reads, Customer 360 empty/multiple-account checks, live browser |
| R12, R13; T16 — parent/child, one active base, scope, family constraints | Pass for M6 invariant portion | Fresh and PoC 2 upgrade V006 schema tests; orphan, cross-owner, second base, wrong roles, incompatibility and incomplete family rejected |
| R13; T17 — historical commercial terms | Pass | Terminated POST-399 and active POST-499 assignments retain dates, `CAT-DEMO-1` and agreed ₹554.60 after a differently priced `CAT-DEMO-2` publication |
| R12, R13; T15 family inventory portion | Pass | Test-only three-line `FAMILY-899`: one primary at ₹1060.82, two members at ₹0.00; correct group metadata and scoped UI detail |
| T34–T35 invariant portions | Pass for inventory shape only | Single-line/family product hierarchy; durable order, resources and activation remain M8–M10 work |

Task 7 expanded the disposable inventory fixture with an isolated three-line family, verified the primary/member API projection and price snapshots, and inspected the rendered family detail after changing customers. The browser asserted that the prior customer's POST-499 data disappeared. The fixture is never applied to the user demo database.

Task 8 reran the integrated checks on verified disposable PostgreSQL 17.12 databases, each with Core CRM JDBC binding checks and cleanup:

| Command suffix for `node integration-tests/run-m4.mjs` | Outcome |
|---|---|
| `--poc3-m6-schema` | Pass on fresh and PoC 2 upgrade databases |
| `--poc3-m6-read` | Pass: Core, model-offline gateway, desktop and 390 px browser, family and history |
| `--poc3-m5-api`, `--poc3-m5-browser` | Pass: matching, pricing, quote, gateway and UI regression |
| `--poc3-m4-api` | Pass: catalog and qualification regression |
| `--poc3-m3-workspace`, `--poc3-m3-session` | Pass: scope, stale context and expired-session regression |
| `--poc2-m3` | Pass: 117 billing HTTP checks, 15 cases, PoC 1 customer and confirmation smokes |

Ollama was unavailable for the gateway/browser checks; manual and deterministic paths completed without inference. UI build, Java 17 offline package and 58 agent unit tests passed. OpenAPI YAML parsing and `git diff --check` passed. Screenshots: [Customer 360](../../integration-tests/evidence/poc3-m6-customer360-desktop.png), [subscription detail desktop](../../integration-tests/evidence/poc3-m6-subscription-detail-desktop.png), [subscription detail 390 px](../../integration-tests/evidence/poc3-m6-subscription-detail-390px.png), [family detail](../../integration-tests/evidence/poc3-m6-family-detail-desktop.png).

## Limits and gates

At initial local verification, V006 was unapplied to `agentic_crm_poc`; the later owner-authorized migration is recorded below. The M6 fixture is synthetic and read-only; no public activation shortcut or app-role inventory write privilege exists. M10 must link activation to a durable order and fulfilment. Independent human code review and owner acceptance remain pending, as do reviews deferred from earlier milestones and the seven historical PoC 2 findings. P3-M7 is not started.

## Owner-authorized live demo V006 migration — 13 December 2026

The owner authorized V006 before manual review. Preflight identified `agentic_crm_poc` at `127.0.0.1:5432`, PostgreSQL 17.12, owner `budhadityabiswas`, present V005 quote tables and `agentic_crm_app`, one published catalog revision, and absence of all V006 tables and sequence. Baseline counts were 56 customers, 57 accounts, 157 audit events, 21 offerings and zero quotes.

A custom-format backup was created at `/private/tmp/agentic_crm_poc_pre_v006_20261213T134435Z.dump` (133 KB), and `pg_restore -l` listed customer, account, catalog and quote table data. `psql -X -w -h 127.0.0.1 -p 5432 -d agentic_crm_poc -v ON_ERROR_STOP=1 --single-transaction -q -f database/migrations/V006__create_product_inventory.sql` then completed successfully. Postflight found six V006 tables, the public-reference sequence and nine enabled non-internal inventory triggers. The application role has SELECT but no INSERT, UPDATE or DELETE on `product_inventory`. Inventory, relationship, price and group tables have zero rows. All baseline counts were unchanged; no business record was created or modified.

The running Core CRM jar includes `SubscriptionController` and `SubscriptionInventory` and was built at 22:50 on 12 December, before its current 22:52 process start. The running FastAPI OpenAPI lists both subscription read routes; the Vite UI is serving `/poc3/subscriptions`. No service restart was performed or is needed for this migration and current M6 read code. The live demo has zero operational subscriptions, so manual review there can check the empty state and navigation only. Populated single-line and family review remains available through the disposable M6 runner and its screenshots; its test-only fixture was not applied live. Independent human review and owner acceptance remain pending.
