# P3-M8 task 8 — handoff and author-side review

**Date:** 14 December 2026. **Branch:** `poc3-development`. Tasks 1–8 are implemented and author-verified. The owner has accepted M8 and separately authorized commit and push. Independent human code review remains deferred to the end phase. The separately authorized V007 migration was applied to the local demo after a backup; no live demo order was created.

## Delivered and evidence

- [Execution plan](P3_M8_EXECUTION_PLAN.md) and [tasks 1–3](P3_M8_TASKS_1_3_VERIFICATION.md), [tasks 4–6](P3_M8_TASKS_4_6_VERIFICATION.md) and [integrated task 7](P3_M8_TASK_7_VERIFICATION.md) reports provide the contract, disposable migration/capture, gateway, browser, legacy regression and cleanup evidence.
- [API contracts](POC3_API_CONTRACTS.md), [Core OpenAPI](../core-crm.openapi.yaml), [UI design](POC3_UI_DESIGN.md), [README](../../README.md), [MEMORY](../../MEMORY.md) and [AGENTS](../../AGENTS.md) reflect M8 behavior and remaining gates.
- Accepted order capture is deterministic in Core CRM. A successful M8 order is ACKNOWLEDGED with sealed PENDING tasks. M8 does not reserve SIM/MSISDN, execute tasks, create product inventory or activate service. The browser can review a quote, submit deliberately, recover an uncertain result in the same session, and inspect order status.

## Author-side review findings

| ID | Severity | Component and impact | Proposed resolution / disposition |
|---|---|---|---|
| M8-R01 | Medium | [`OrderWorkspace.tsx`](../../chatbot-ui/src/OrderWorkspace.tsx) lines 113–117 and 137–138 quote line review and captured item display show offering UUIDs rather than customer-facing plan/add-on references or names. The exact configuration is preserved, but a CSR must cross-reference the catalog to understand it. | Add immutable offering refs/names to the Core quote/order projection or resolve from the pinned catalog revision, then display them alongside exact IDs. Requires owner disposition for M8 acceptance; do not silently change the accepted snapshot model. |
| M8-R02 | Low | [`ProductOrderService.java`](../../crm-backend/src/main/java/com/agenticcrm/core/ProductOrderService.java) lines 116–128 pages by textual `ORD-` reference. The six-digit minimum format sorts lexically only until `ORD-999999`; a seventh digit would reorder pagination. | Use a numeric sequence cursor or `(submitted_at,id)` keyset before that range is reachable. No current demo impact. |
| M8-R03 | Low | [`OrderWorkspace.tsx`](../../chatbot-ui/src/OrderWorkspace.tsx) lines 122–131 renders “No product orders” while its first list request is still loading. A slow request can briefly show a false empty state. | Add an explicit initial loading state for the list. No order data or write integrity impact. |

No Critical or High author-side finding remains. The expired OPEN quote button gap found during task 7 was corrected and verified; the two M5/M7 quote-view regression assertions were updated and rerun. The owner accepted M8 with M8-R01–R03 documented for later review; no remediation was requested in this acceptance. Independent human review may add findings. The owner previously deferred historical PoC 2 findings and M7 manual revisit until the end phase; they are not relabeled as passed.

## Owner-authorized local demo V007 migration

Preflight verified database `agentic_crm_poc` on `127.0.0.1:5432`, PostgreSQL 17.12, owner `budhadityabiswas`, V006 `product_inventory` and V005 `quotes` present, V007 `product_orders` and `order_public_ref_seq` absent, and `agentic_crm_app` present. Baseline row counts were 56 customers, 57 billing accounts, 0 quotes, 0 product inventory, 185 audit events and 21 offerings.

A custom-format backup was created at `/private/tmp/agentic_crm_poc_pre_v007_20261214T064242Z.dump` (182,140 bytes, SHA-256 `ddb5ea28d7cb238df35a3442e59259ea80810f7831853ea500c1d84d724c46a9`). `pg_restore -l` listed customer, account, catalog, quote and product inventory table data. V007 was applied once with `psql -X -w -h 127.0.0.1 -p 5432 -d agentic_crm_poc -v ON_ERROR_STOP=1 --single-transaction -q -f database/migrations/V007__create_product_orders.sql`; it exited successfully.

Postflight found all seven V007 tables and `order_public_ref_seq`, six enabled non-internal guards on the reviewed order tables, and unchanged baseline row counts. There are zero product orders and zero fulfilment tasks. The application role may INSERT orders but cannot UPDATE fulfilment tasks or INSERT product inventory. No disposable M8 test database remains. The backup should be retained through manual review.

The old Core CRM process accepted connections but its `/api/health` timed out twice; its PostgreSQL connections were idle and direct database queries completed. The old FastAPI process responded but its OpenAPI document lacked the M8 confirmation route. Both outdated processes were stopped and restarted with the rebuilt code and existing local environment files. The first detached background launch did not persist, so both now run as managed long-lived local command sessions. Post-restart Core CRM `/api/health` and FastAPI `/api/health` returned 200. An unauthenticated Core order detail and FastAPI order list each returned expected 401, confirming route registration without exposing records. FastAPI OpenAPI lists confirmation, orders and original transaction endpoints. The Vite UI returned 200 for `/poc3/orders`, and a new session and workspace read through its proxy both returned 200. No live order or quote was created. These managed service sessions must remain running for manual review.

## Remaining gates

Independent human code review and later follow-up on M8-R01–R03 remain. The owner accepted M8 and authorized commit/push; no formal M9 work is started by this handoff. Later M9/M10 milestones own resource reservation and deterministic fulfilment. An acknowledged order must not be presented as an active subscription.
