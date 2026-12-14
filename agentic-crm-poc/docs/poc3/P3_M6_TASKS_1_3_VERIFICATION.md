# P3-M6 tasks 1–3 — common inventory model and constraints

**Date:** 12 December 2026. **Branch:** `poc3-development`. **Status:** owner-authorized local implementation; M6 read APIs/UI and independent human review remain open. No live demo V006 migration, commit or push was performed.

## Delivered

- Finalized the M6 physical baseline in [the data model](POC3_DATA_MODEL.md#M6-tasks-13-physical-baseline). A subscription is one `SUBSCRIPTION` product row, with `BASE_PLAN` and `ADDON` rows linked in the same authoritative `product_inventory`. Every product has a UUID and numbered `PRD-` public reference. Commercial catalog definitions, agreed price snapshots and historical PoC 2 invoice evidence remain separate.
- `V006__create_product_inventory.sql` creates six inventory, relationship, snapshot and family metadata tables plus a public-reference sequence. Composite account/customer FKs and published catalog revision/offering FKs guard scope. Active intervals have an inclusive start and open end; terminated intervals require a later exclusive end. The application role has SELECT only, so no browser, AI or ordinary Core CRM path can activate inventory in this slice.
- Deferred database triggers require a valid parent for each child at commit, exactly one active base plan per active subscription, matching parent/child roles and dates, and explicit add-on compatibility. Catalog role and account type must match. Immutable commercial identity, relationships, characteristics and agreed prices prevent rewriting history. Active family groups require the catalog line count, one primary, same-scope subscriptions and matching family base roles. The relationship role shape disallows cycles.
- The future `originating_order_item_id` and quote-component provenance fields are nullable for controlled M6 fixtures. The M10 activation transaction must bind order provenance and satisfy task/resource completion before it receives write privileges. M6 does not add a public activation endpoint, operational subscription read API, or UI-06; those are later M6 tasks.

## Executed verification

`PGHOST=127.0.0.1 PGPORT=5432 JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home node integration-tests/run-m4.mjs --poc3-m6-schema` passed on both a fresh disposable database and a PoC 2 upgrade disposable database. The runner verified each Core CRM JDBC binding and seeded baseline, applied V004, CAT-DEMO-1, V005 and V006 to each disposable database, then stopped the service and removed each database.

`integration-tests/poc3-m6-inventory-schema.mjs` committed a valid active parent, base and compatible add-on fixture with an agreed price snapshot. It rejected orphan children, an active parent without a base, cross-owner links, a second active base, child-as-parent links, mismatched catalog role/account type, an unpublished catalog revision, invalid active dates, incompatible add-ons, price and characteristic edits, product deletion, and an incomplete or incorrect family group. A valid three-line primary/member family group passed deferred validation in a rolled-back test transaction. A quote-component fixture accepted exact source amounts and rejected altered source amounts. Existing customers and quotes were unchanged.

## Remaining scope and limits

Tasks 4–8 of M6 still need scoped Core CRM subscription reads, Customer 360/UI-06, gateway context, fuller historical-price and family scenarios, browser and legacy regression. M10 must add order-linked activation and write privilege; `PENDING` products and null quote-component IDs are not a production activation path. The V006 migration has not been applied to `agentic_crm_poc`. No independent human code review is recorded.
