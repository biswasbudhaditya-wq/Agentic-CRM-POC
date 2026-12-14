# P3-M9 — Synthetic resource inventory

## Contract and milestone boundary

R18 and UI-15 use a fictional pool of eight SIM and eight MSISDN references. The owner later replaced the original `DEMO-*` values with stable, random-looking 15-digit SIM and 10-digit MSISDN sequences; they are demonstration data and never provisionable resources. V008 creates the pool, reservation history and assignment constraints after V007; V008_1 converts the original live fixture and enforces lengths. Seeding is repeatable and does not reset a reserved or assigned row. Live demo schema/data migration requires separate owner authorization and a pre-migration backup.

Reservations belong to one existing order, its customer/account and a subscription line. Core locks the order, then chooses the lowest available public reference by type. It reserves MSISDN before SIM; a missing second resource ends every HELD reservation for the order in the same transaction. A repeated call for the same live line/type returns its existing hold. The initial hold is five minutes, with no automatic extension. Expiry of any hold ends all HELD reservations for that order. ASSIGNED reservations do not expire. Database partial unique indexes prevent two live claims on one resource and two live claims of one type on one order line; a deferred consistency trigger checks pool status against claims.

The trusted Core routes under `/api/internal/orders/{orderId}` are reserved for deterministic fulfilment integration. They require the separate trusted action credential and the originating CSR session. No FastAPI route or model tool exposes them. M10 must call them from its persisted task executor and own order status/history, task attempt, assignment insert, product/service activation and expiry scheduling in one controlled transaction path. M9 alone does not run orders or activate a subscription.

`GET /api/resources?type=ALL|SIM|MSISDN&status=ALL|AVAILABLE|RESERVED|ASSIGNED&cursor=...&limit=1..50` is read-only. Responses contain the public resource reference, type, full fictional numeric identifier and status, never the owner. FastAPI requires a demo CSR session and forwards this enquiry with its ordinary Core credential. UI-15 lives at `/poc3/resources` and has no allocation controls.

## Tasks and evidence

| Task | Implementation | Evidence |
| --- | --- | --- |
| 1. Contract/baseline | V007 dependency, order/customer/account/line binding and five-minute policy documented above | V008 disposable upgrade checks |
| 2. V008 | Three resource tables, scoped foreign keys, live uniqueness and state guards | `--poc3-m9-resources` |
| 3. Fixture | Eight fictional SIM and eight fictional number rows, repeatable seed | Seed applied twice, count remains 16 |
| 4. Atomic reservation | Trusted Core service, stable lowest reference, same-line replay | Two concurrent orders, one live claim per resource |
| 5. Expiry/release | Order-wide release on expiry and partial failure; no expired assignment | Expiry, replay, exhaustion and negative SQL cases |
| 6. Enquiry | Core and session-bound FastAPI read path | API and gateway tests |
| 7. UI-15 | `/poc3/resources`, filter, pagination, full fictional digits/reference/status | Desktop and 390 px browser screenshots |
| 8. Verification/handoff | Disposable PostgreSQL/Core/FastAPI/browser runner, author review | [M9 verification and handoff](P3_M9_VERIFICATION.md) |

The initial author verification applied V008 only to the runner's verified disposable database, which was removed after each run. The owner subsequently authorized and completed the live demo V008 migration on 14 December 2026; see the [migration record](P3_M9_VERIFICATION.md#owner-authorized-live-demo-v008-migration--14-december-2026).
