# P3-M4 catalog contract baseline

**Recorded:** 11 December 2026. **Status:** Tasks 1–5 are implemented: V004, CAT-DEMO-1, standalone Core CRM catalog reads and structural qualification. The four catalog routes are marked implemented in OpenAPI; no catalog UI screen is running yet. The owner authorized starting M4 and asked how product, rate-plan and service effective intervals are represented.

## Scope and dates

`CAT-DEMO-1` is the first immutable published synthetic catalog revision. A specification, offering and each charge price have separate commercial `validFrom` (inclusive) and `validTo` (exclusive, nullable) dates. Active fixture rows begin 2026-12-01 and have no end. `POST-OLD` is RETIRED and has a historical end of 2026-12-01; its exact historical start will be fixed in the seed manifest. A new price, eligibility rule or lifecycle change creates a new offering/catalog revision instead of editing the published record. The catalog revision binds exact specification, offering, price and rule revisions; a cursor cannot cross revisions.

The customer's subscription parent, assigned BASE_PLAN and purchased ADDON instances are operational products. Each has its own `activeFrom` and nullable `activeTo` UTC timestamp. Their relationship also has an effective interval. The synthetic MOBILE service has its own `activeFrom`/`activeTo`. Final order activation sets all start timestamps in one transaction. An active instance has a null end; no plan-change/termination operation exists in this PoC, so M4 does not manufacture an end date. Commercial validity and customer activation are different clocks. Price and configuration snapshots agreed in a future quote/order remain historical after catalog expiry.

## M4 API contract

Core CRM owns three read operations and one nonmutating qualification primitive under `/api/catalog`. They were implemented in Tasks 4–5.

| Operation | Inputs | Output / rule |
|---|---|---|
| `GET /offerings` | `connectionType`, `role`, `lifecycle`, `asOf`, `catalogRevision`, `offeringRef`, `limit`, `cursor` | `{catalogRevision,items,nextCursor}`, stable `offeringRef,revision,id` order. Default ACTIVE/current UTC date; RETIRED/ALL without `asOf` has no date filter. |
| `GET /offerings/{offeringId}` | UUID, optional `catalogRevision` | Exact immutable Offering in that revision; no fallback to another revision. |
| `GET /offerings/{offeringId}/addons` | BASE_PLAN UUID, optional revision | Exact allowlisted add-ons and maximum quantity. This does not assert customer eligibility. |
| `POST /validate-configuration` | customer/account UUIDs, current revision, 1–4 lines with parent/base/add-on UUIDs and optional family group | HTTP 200 eligible/ineligible result, stable violation codes and server digest only for eligible configuration; no quote, price calculation or write. |

The Offering DTO includes its own UUID/ref/revision, specification ref/revision and specification validity, role, connection type, lifecycle, offering validity, typed characteristics, charge definitions with price validity, and catalog revision. Net prices are fixed two-decimal INR strings; recurring period is MONTH or 30_DAYS, one-time period is null. A public UI route `/poc3/catalog/:ref` resolves `offeringRef` in the selected revision through the list filter, then fetches the returned UUID detail.
Cross-type DATA10, DATA25 and OTT-P add-ons carry `connectionType=BOTH`; this only permits their appearance in either account-type catalog view. Explicit base/add-on compatibility remains mandatory. This resolves the single-type draft model without allowing an implicit add-on combination.
The Task 3 fixture requires per-offering characteristics for different plan allowances and `applicableConnectionType` on prices: BOTH add-ons carry a MONTH postpaid charge and a 30_DAYS prepaid charge. POST-OLD uses historical PLAN-POST specification revision 1 (2026-11-01 through 2026-12-01); current plans use revision 2.

Malformed/unknown filters, dates, IDs, cursors or request fields return `400 INVALID_REQUEST`; unknown revision/offering or foreign customer/account returns 404; stale qualification revision returns `409 CATALOG_CHANGED`; missing service credentials return 401/403; unavailable database returns 503. A well-formed but ineligible configuration returns HTTP 200 with `eligible=false`, a nonempty violations array and null digest. No read or validation operation creates inventory, quote, order or service state. Existing Core CRM service credential policy applies at M4; no token is exposed to browser or model.

## Milestone boundary and acceptance checks

M4 freezes catalog identity, periods, compatibility and basic structural qualification. M5 adds deterministic needs matching, ranked results, gross tax/fee calculation and persisted quotes. M6 adds operational product inventory; M8–M10 add orders, service staging and deterministic activation. UI-08/09 browse definitions and historical/retired states only; they do not imply an active customer service or offer purchase.

V004 and seed acceptance must demonstrate: idempotent CAT-DEMO-1 publication; date ordering and no overlapping active offering revisions; immutable published prices; current POST-OLD exclusion; historical POST-OLD read; explicit missing-compatibility denial; account-type and family line-count rejection; standalone reads with agent/model offline; structured invalid-input errors; unchanged legacy APIs. The later inventory/service migrations must independently test simultaneous activation starts and null active ends.

## Task 1 verification and remaining implementation

At the Task 1 contract check, OpenAPI YAML parsed with 20 paths and 50 schemas, all 377 local `$ref` targets resolved, and `git diff --check` passed. V004 migration and database constraint checks followed in [Task 2 verification](P3_M4_TASK2_VERIFICATION.md). No Core CRM catalog endpoint, gateway proxy or browser catalog screen was run. Assigned product and synthetic service timestamps remain operational records for M6 and M9–M10.

Source contracts: [catalog](POC3_PRODUCT_CATALOG.md), [data model](POC3_DATA_MODEL.md), [API](POC3_API_CONTRACTS.md), [UI](POC3_UI_DESIGN.md), [order lifecycle](POC3_ORDER_LIFECYCLE.md), and [Core CRM OpenAPI](../core-crm.openapi.yaml).
