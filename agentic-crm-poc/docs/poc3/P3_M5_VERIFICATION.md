# P3-M5 verification — deterministic matching and quotation

**Date:** 12 December 2026. **Branch:** `poc3-development`. **Status:** local implementation, focused verification and subsequent owner-authorized live demo V005 migration; independent human review and owner acceptance pending. No commit or push is included.

## Delivered

- `V005__create_quotes.sql` adds quote public references, session owner and customer/account foreign keys, quote items and component prices, decimal/status/expiry constraints, immutable header snapshots and restricted role grants. V001–V004 were preserved.
- Core CRM adds a strict needs parser, a bounded deterministic matcher, authoritative quote preview, and trusted, transactional draft quote creation. Matching distinguishes hard requirements, optional preferences, missing material facts and a search limit; price uses the published catalog charges and per-charge synthetic tax rounding. A quote stores an independent configuration and price snapshot and expires 15 minutes after creation.
- The FastAPI gateway adds session-scoped matching, preview, quote create/read and active quote context. It derives customer/account and catalog revision on the server. The React workspace adds `/poc3/match`, `/poc3/quotes/:id` and static `/poc3-quote-preview`, with explicit price review and save. The AI model is not used. Reloading a previously selected customer now preserves its selected account when re-reading that same customer; this was found in the live browser flow.
- [Core CRM OpenAPI](../core-crm.openapi.yaml), [API contract](POC3_API_CONTRACTS.md) and [README](../../README.md) record the implemented slice. M7 Product Advisor and M8 order submission are outside M5.

## Executed checks

The database-backed test modes used local PostgreSQL 17.12 at `127.0.0.1:5432` **only as a server for verified disposable databases**. The runner checked the actual Core CRM JDBC database, applied V004, CAT-DEMO-1 and V005 there, and removed each temporary database and service. Those test runs did not migrate or mutate the demo database; its later authorized V005 migration is recorded below. The browser mode pointed Ollama at an unused loopback port.

| Check | Observed result |
|---|---|
| `node integration-tests/run-m4.mjs --poc3-m5-api` | Passed. Covers authorization, customer/account scope, invalid and stale inputs, ADV01/02/03/05/07 fixture outcomes, ₹600 recurring versus first-period distinction, soft budget/roaming preferences, family consent/quota, exact ₹588.82 recurring and ₹647.82 first period, prepaid `30_DAYS` pricing, trusted quote write, immutable snapshot, session-owned read and no unrelated CRM writes. An independent small reference enumerated active individual postpaid bases and explicit compatible add-on subsets, priced each eligible configuration through preview, and matched the top result's total and digest. Disposable database cleaned. |
| `node integration-tests/run-m4.mjs --poc3-m5-browser` | Passed. With Ollama offline, the gateway checked context versions, session scope and quote creation. Headless Chrome selected `CRM-000001` and `BA-000001`, reloaded without losing account context, matched POST-499, reviewed the exact breakdown, saved draft `QT-000002` and checked desktop/390 px overflow. Temporary database and services cleaned. |
| `CRM_TEST_PREVIEW=1 CRM_TEST_UI_ORIGIN=http://127.0.0.1:4173 node integration-tests/poc3-m5-browser.mjs` | Passed against the final UI build. Refreshed static desktop and 390 px screenshots; temporary preview and Chrome profile were removed. |
| `npm run build` in `chatbot-ui` | Passed TypeScript and Vite production build after the final UI changes. |
| `.venv/bin/python -m unittest discover -s tests -q` in `ai-agent` | Passed, 58 tests. |
| Java 17 `mvn -o -DskipTests package` in `crm-backend` | Passed after Core M5 changes. |
| Ruby YAML parse of `docs/core-crm.openapi.yaml` | Passed, 24 path entries. |
| `node integration-tests/run-m4.mjs --poc3-m4-api`, `--poc3-m3-workspace`, `--poc2-m3` | Passed M4 catalog qualification, M3 selection/version isolation, 117 standalone billing checks, and PoC 1 customer read/confirmation smoke on verified disposable databases. |

Browser evidence: [static desktop](../../integration-tests/evidence/poc3-m5-quote-preview-desktop.png), [static 390 px](../../integration-tests/evidence/poc3-m5-quote-preview-390px.png), [live desktop](../../integration-tests/evidence/poc3-m5-quote-live-desktop.png), [live 390 px](../../integration-tests/evidence/poc3-m5-quote-live-390px.png). The live 390 px image was visually inspected; the price component table is horizontally scrollable with an explicit mobile hint.

## Traceability and limits

| Requirement/scenario | M5 disposition |
|---|---|
| P3-R06/R07/R11/R12/R14/R15; P3-T12–T15, T18–T20 | Implemented applicable match, compatibility, exact price and quote persistence checks in the focused API/gateway/browser scripts. |
| P3-T21–T25, T32 | Deterministic fixture outcomes, correction, no-match, budget basis, family and model-offline UI paths checked. Full M7 advisory/model behavior remains later. |
| Catalog change | Stale revision returns `409 CATALOG_CHANGED`; no silent repricing. |
| Search bound | `LIMIT_REACHED` is implemented conservatively and returns no candidates; a fixture that actually exhausts 5,000 configurations was not executed. |
| Prepaid | A disposable account was temporarily set to PREPAID; matching selected `PRE-499`, recurring period `30_DAYS`, and preview returned ₹588.82 recurring and ₹647.82 first period. The account type was restored before the final no-write comparison. |
| Quote expiry | GET projects expired status based on the timestamp; a time-advanced HTTP expiry check was not run. Quote submission and consuming status belong to M8. |

At initial local verification, independent human review, owner acceptance and a live demo V005 deployment remained open; the subsequent migration is recorded below. The seven historical PoC 2 findings remain deferred under the owner's end-phase decision. The anonymous local demo session is not a production login mechanism.

## Authorized live demo V005 migration — 12 December 2026

The owner separately authorized applying V005 after the local M5 implementation. Preflight verified `agentic_crm_poc` at `127.0.0.1:5432`, PostgreSQL 17.12, database owner `budhadityabiswas`, the `agentic_crm_app` role, published `CAT-DEMO-1`, and absence of all V005 objects. Baseline counts were 56 customers, 57 billing accounts, 136 audit events, one published catalog revision, 21 offerings, 24 prices, nine eligibility rules and 25 compatibility rules.

A custom-format backup was created at `/private/tmp/agentic_crm_poc_pre_v005_20261212T155149Z.dump` (116 KB). `pg_restore -l` successfully listed customer, account, catalog revision and offering table data in the archive. The migration was then applied once with `psql -X -w -h 127.0.0.1 -p 5432 -d agentic_crm_poc -v ON_ERROR_STOP=1 --single-transaction -q -f database/migrations/V005__create_quotes.sql`; it exited successfully.

Postflight confirmed `quotes`, `quote_items`, `quote_price_components`, `quote_public_ref_seq` and the `quote_guard_snapshot()` function. The `quotes_guard_update` trigger is enabled. `agentic_crm_app` has quote SELECT/INSERT and sequence USAGE, but no quote DELETE privilege. All three quote tables have zero rows. Customer, account, audit and catalog counts are unchanged from preflight. No demo business record was created or modified by this migration. Core CRM and the agent still need to run rebuilt M5 code before live matching and quotation can be verified; no service restart or live API write was performed in this migration step. Independent human review and owner acceptance remain pending.
