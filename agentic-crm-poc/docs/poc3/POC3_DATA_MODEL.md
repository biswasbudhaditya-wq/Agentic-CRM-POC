# PoC 3 — Data model and migration design

Version 0.9 | 10 December 2026 | Detailed design candidate for P3-M0 owner review. Approved architecture/ADRs remain binding; new wire formats, fixture values, constraints and policies below require approval before coding.

## 1. Basis and ownership
Read [requirements](POC3_REQUIREMENTS.md), [architecture](POC3_ARCHITECTURE.md), [ADRs](POC3_ARCHITECTURE_DECISIONS.md) and [TMF mapping](POC3_TMF_ALIGNMENT.md). Covers P3-R02–R07, R12–R20, R23, R26–R29 and INV-01–12. Spring Boot owns business persistence via JDBC; FastAPI owns ephemeral CSR/advisory context, never business SQL. Evaluation uses an isolated schema and restricted writer. All IDs below UUID unless stated; names are proposed, not inspected source schema. Preserve V001/V002 and P2 historical evidence as-is.

## 2. Logical ER model
```mermaid
erDiagram
 CUSTOMER ||--o{ BILLING_ACCOUNT : owns
 CUSTOMER ||--o{ PRODUCT_INVENTORY : owns
 BILLING_ACCOUNT ||--o{ PRODUCT_INVENTORY : funds
 PRODUCT_SPECIFICATION ||--o{ PRODUCT_OFFERING : defines
 PRODUCT_OFFERING ||--o{ OFFERING_PRICE : prices
 PRODUCT_OFFERING ||--o{ PRODUCT_INVENTORY : purchased_as
 PRODUCT_INVENTORY ||--o{ PRODUCT_RELATIONSHIP : parent
 PRODUCT_INVENTORY ||--o{ PRODUCT_RELATIONSHIP : child
 CUSTOMER ||--o{ QUOTE : requests
 QUOTE ||--|{ QUOTE_ITEM : contains
 QUOTE_ITEM ||--o{ QUOTE_PRICE_COMPONENT : prices
 QUOTE ||--o| PRODUCT_ORDER : submitted_as
 PRODUCT_ORDER ||--|{ PRODUCT_ORDER_ITEM : contains
 PRODUCT_ORDER ||--|{ FULFILLMENT_TASK : decomposes
 FULFILLMENT_TASK ||--o{ FULFILLMENT_ATTEMPT : executes
 FULFILLMENT_TASK ||--o{ ORDER_FALLOUT_EVENT : records
 PRODUCT_ORDER ||--o{ RESOURCE_RESERVATION : reserves
 RESOURCE_INVENTORY ||--o{ RESOURCE_RESERVATION : held_as
 PRODUCT_INVENTORY ||--o{ RESOURCE_ASSIGNMENT : uses
 PRODUCT_INVENTORY ||--o{ SERVICE_INVENTORY : realizes
 BILLING_ACCOUNT ||--o{ BILLING_INVOICE : historical
```
The product parent is the subscription; child roles are BASE_PLAN and ADDON. Customer/account references on children enforce scope, not independent ownership. No separate authoritative subscription table. Diagram omits selected secondary FKs and temporal constraints.

## 3. Shared conventions
UUID internal identifiers, immutable human-readable unique refs, `timestamptz` UTC for events, `date` for commercial effective periods, half-open intervals [from,to), `numeric(14,2)` INR amounts; decimal strings in JSON. `version bigint` positive and incremented on mutable aggregates. Required fields NOT NULL unless noted. All records synthetic. Use parameterized queries, restrictive FKs, no cascade deletion of orders/history. Store enumerations as constrained text; no arbitrary executable rules. Audit events exclude raw prompts, full identity, tokens and payloads. Record actor/session ref, correlation ID, event code, result, timestamp and scoped internal linkage where authorized; operational logs exclude business identifiers as in P2.

## 4. Existing customer/account extension (M1)
Inspect actual V001 DDL before changing constraints. Keep customer creation and default account atomic. Add `is_default boolean`, account type (`POSTPAID`,`PREPAID`) and version only if missing. Backfill existing account as default; classify historical account using verified fixture assumptions (proposed POSTPAID). Do not invent real subscriber records. Enforce at most one default via partial unique index on customer_id where is_default; exactly one default for registered customers through transactional service and migration assertions. Default cannot be deleted or reassigned in scope. Existing customer may have no active subscription. New account creation is explicit CSR action with owner scope and idempotency; additional accounts are nondefault. No default-switching or closure in scope. Use unique `(id,customer_id)` on accounts; scoped composite FK wherever account and customer co-occur. Legacy customer detail and registration response continue to project the default account; P2 account list returns all eligible active accounts and requires choice when more than one. No arbitrary LIMIT 1. Preserve primary-address same-owner constraints and existing P2 reader grants.

V003 also adds `account_creation_transactions`: global `transaction_id` key; unique `(owner_ref,idempotency_key)`; immutable request fingerprint and original AccountSummary fields; scoped `(billing_account_id,customer_id)` foreign key; correlation ID and timestamp. Successful `ACCOUNT_CREATE` audit rows have a unique foreign key to this transaction. The Core CRM application role has SELECT/INSERT only. The PoC 2 billing reader has no access to this table. An additional account explicitly sets `is_default=false`; the V003 default of true preserves legacy seed/registration behavior on fresh installs. No account update or default-switching privilege is introduced.

## 5. Catalog (M4)
| Table | Principal fields and constraints |
|---|---|
| product_specifications | id, spec_ref, revision, name, role SUBSCRIPTION/BASE_PLAN/ADDON, characteristics jsonb validated by typed service, valid_from/to, unique(ref,revision) |
| product_offerings | id, offering_ref, revision, specification_id, lifecycle, typed characteristics jsonb, valid_from/to, market INR_DEMO, connection_type PREPAID/POSTPAID/BOTH, bundle_kind nullable; unique(ref,revision); active versions cannot overlap. BOTH is allowed only for ADDON definitions and never bypasses explicit compatibility. |
| product_offering_prices | id, offering_id, charge_code, kind RECURRING/ONE_TIME, applicable_connection_type POSTPAID/PREPAID, amount, currency INR, period nullable MONTH/30_DAYS, tax_rate_bps, valid_from/to, unique(offering_id,charge_code,applicable_connection_type) |
| product_eligibility_rules | id, offering_id, rule_code, typed parameters, rule_version; allowlisted predicates only |
| product_compatibility_rules | id, base_offering_id, addon_offering_id, max_quantity, rule_version, unique(base,addon); absence means not compatible |
| catalog_revisions | revision, manifest_digest, published_at; immutable published snapshot mapping exact offering revisions |
| catalog_revision_offerings | catalog_revision, offering_id, PK pair |
Family bundles use validated group rules as specified in [catalog](POC3_PRODUCT_CATALOG.md), not customer-level purchased products. Freeze published fixture rows; catalog revision increments on any commercial change, including prices/rules. Retire instead of delete. No catalog authoring GUI required; operator migration/seed only.

Catalog specification, offering and price validity use `date` intervals `[valid_from,valid_to)`; a null end is open-ended. An offering can be sold only when its published revision, specification and each required price are valid on the sale date and its lifecycle is ACTIVE. A retired offering remains readable by explicit historical/retired query but cannot qualify. These dates describe commercial availability, not when a customer started using a product. Published rows are immutable; a future change creates new row revisions and a new catalog revision.

## 6. Operational inventory (M6)
| Table | Principal fields and constraints |
|---|---|
| product_inventory | id, product_ref unique, role SUBSCRIPTION/BASE_PLAN/ADDON, customer_id, billing_account_id, offering_id, originating_order_item_id nullable only for approved fixtures, status PENDING/ACTIVE/TERMINATED, active_from/to nullable until active, version; scoped account FK, unique(id,customer_id,billing_account_id), unique(originating_order_item_id,role) only if each item creates one instance (otherwise use stable item/component key) |
| product_relationships | parent_id, child_id, customer_id, billing_account_id, relation BASE_PLAN/ADDON, effective_from/to, PK(parent_id,child_id), unique(child_id); composite scope FKs to both inventory rows |
| product_characteristics | product_id, characteristic_code, typed_value jsonb, PK(product_id,code); validated against specification |
| product_prices | product_id, charge_code, quote_price_component_id, amount, currency, kind, period, tax_rate_bps, PK(product_id,charge_code); immutable agreed snapshot |
| subscription_groups | id, customer_id, billing_account_id, source_quote_id, group_offering_id, shared_allowance_gb, status, version; optional family grouping metadata, not a purchasable product |
| subscription_group_members | group_id, subscription_id unique, member_role PRIMARY/MEMBER, composite scope FKs; exactly one primary via service and partial uniqueness |
Parent role SUBSCRIPTION may have only BASE_PLAN or ADDON children; child cannot be a parent, cannot have another parent, and cannot be its own parent. These role restrictions eliminate cycles without arbitrary graph traversal. Enforce with service plus DB constraint trigger or composite role FKs; at commit every purchased child must have exactly one parent. For active parents exactly one active BASE_PLAN, no overlapping effective base plan periods; enforce by aggregate locking and deferred invariant checks (or exclusion constraint after dependency approval). Preserve historical child rows; no plan-change operation in this PoC. Active children must share active parent and same account/customer. Pending products may be staged at submission or created only at final activation; proposed latter to reduce partial state. Pending subscription view derived from order, not duplicate authoritative inventory. Family group created atomically with its member subscriptions. See [lifecycle](POC3_ORDER_LIFECYCLE.md).

Operational parent subscription, base-plan assignment and add-on instances use `timestamptz` intervals `[active_from,active_to)`. Activation sets the start atomically; end remains null while active and is set only by an authorized future termination/change operation. Relationship effective intervals must stay within both related instance intervals. This PoC does not implement plan change or termination, so no end timestamp is fabricated. Historical quote/order price snapshots retain the agreed revision even if catalog validity later ends.

### M6 tasks 1–3 physical baseline

`V006__create_product_inventory.sql` implements one `product_inventory` table for all three roles. Each row has an immutable UUID and numbered `PRD-` reference, customer/account composite scope, exact catalog revision and offering, lifecycle status, effective timestamps and version. Active products require a published revision. The account type must match the offering type (or a BOTH add-on). `originating_order_item_id` remains nullable for M6 fixture creation and has a uniqueness guard; the order FK and trusted writer are deferred until the order/fulfilment migrations. No separate subscription table is created.

`product_relationships` is a single-parent link from a SUBSCRIPTION to a BASE_PLAN or ADDON with composite scope foreign keys. Deferred triggers require every child to have exactly one matching-role parent at commit and exactly one active base for every active parent. They reject child-as-parent links, active children under nonactive parents, assignment dates outside parent dates, a second active base, and active add-ons without an explicit compatibility rule for the active base. The role shape rules out cycles. Parent row locks in deferred validation serialize concurrent additions to one subscription. Relationships and agreed `product_prices`/`product_characteristics` are immutable in the present no-change PoC lifecycle. Active intervals have a start and open end; terminated intervals require an exclusive end after the start. There is no termination or plan-change operation in M6.

`product_prices` stores fixed-two-decimal agreed net, tax and gross values, period and tax rate rather than reading current catalog charges for an existing product. When a quote component ID is supplied, a trigger requires the same customer/account, offering, role and component amounts; null is permitted only for controlled M6 test fixtures at this milestone. `subscription_groups` and `subscription_group_members` store family metadata, not a second purchased product. Composite FKs keep members in the same scope. An active group needs the catalog's exact family line count, one primary and matching primary/member base roles. The application role has SELECT only on all six V006 tables; no public activation/write API exists in M6 tasks 1–3. M10 must add the trusted activation path, order provenance FK, and final order/task/resource checks before granting writes.

## 7. Quote persistence (M5) and order persistence (M8)
| Table | Principal fields and constraints |
|---|---|
| quotes | id, quote_ref unique, owner_ref (CSR session), customer_id, account_id, catalog_revision, needs_version nullable, configuration_digest, configuration JSONB, price JSONB, version, status OPEN/CONSUMED/EXPIRED, recurring_period, created_at, expires_at, recurring_total, one_time_total, first_period_total, currency; account/customer composite FK and immutable commercial snapshot trigger |
| quote_items | id, quote_id, line_key, component_key, role, offering_id, quantity, unique(quote_id,line_key,component_key); family group is recorded in the quote configuration snapshot |
| quote_price_components | id, quote_item_id, charge_code, kind, net_amount, tax_amount, gross_amount, period; unique(item,charge_code) |
| product_orders | id, order_ref unique, quote_id unique, customer_id, billing_account_id, owner_session, status, version, submitted_at, completed_at nullable, configuration_digest |
| product_order_items | id, order_id, quote_item_id, line_key, component_key, action ADD, status, unique(order_id,quote_item_id) |
| order_status_history | id, order_id, sequence, old_status nullable, new_status, occurred_at, reason_code, unique(order_id,sequence) |
| order_submission_transactions | transaction_id PK, owner_session, idempotency_key, request_digest, order_id unique, result snapshot, created_at; unique(owner_session,idempotency_key) |
| quote_order_authorizations (V007) | quote_id PK, owner_ref, needs_version, optional advisory_run_id/version, CURRENT/REVOKED, created_at/revoked_at; only matching current authorization permits a needs-bound quote to submit |
Quote items include parent and child definitions; family member lines identified independently. One accepted quote creates at most one order; exact replay returns original response even after expiry. Scope and quote ownership checked at commit. Prices immutable after review; new quote on correction. Draft order is an owned quote/configuration projection prior to submission, not a second persisted product order unless separately approved. No payment or actual billing events.

### M8 tasks 1–3 physical baseline

`V007__create_product_orders.sql` adds the order header/items, status history, original submission transaction, review authorization and initial task/dependency tables. Order references use `ORD-` plus a numbered sequence. A successful Core confirmation is one transaction: exact replay first, locked quote validation and current price recomputation, order/item/graph/history/audit insertion, graph seal and quote consumption. The initial graph is persisted PENDING and cannot be appended after sealing; no resource reservation or product activation is granted. Needs-bound M5/M7 quotes are fail-closed until task 5 supplies and revokes a matching trusted review authorization. V007 remains unapplied to the live demo database.

## 8. Initial task graph (M8), synthetic inventory (M9) and fulfilment (M10)
| Table | Principal fields and constraints |
|---|---|
| fulfillment_tasks | id, order_id, line_key nullable for order-wide task, task_key, task_type, state, version, claim_token nullable, lease_until nullable, attempt_count, result_code nullable, unique(order_id,task_key) |
| fulfillment_task_dependencies | order_id, task_id, prerequisite_id, PK(task_id,prerequisite_id); same-order composite FKs, no self reference; graph validated acyclic at creation |
| fulfillment_attempts | id, task_id, attempt_no, claim_token unique, started_at, ended_at nullable, outcome, unique(task_id,attempt_no) |
| order_fallout_events | id, order_id, task_id, attempt_id, reason_code, evidence_ref, occurred_at; unique(attempt_id,reason_code) |
| resource_inventory | id, resource_ref unique, type SIM/MSISDN, synthetic_identifier unique per type, status AVAILABLE/RESERVED/ASSIGNED, version |
| resource_reservations | id, resource_id, order_id, line_key, resource_type, state HELD/ASSIGNED/RELEASED/EXPIRED, expires_at, version; unique live reservation per resource and live reservation per order/line/type |
| resource_assignments | id, resource_id, subscription_id, assigned_at, released_at nullable; unique active resource and active subscription/type (type carried with validated FK) |
| service_inventory | id, order_id, line_key, subscription_id nullable until final activation, type MOBILE, state STAGED/ACTIVE/FAILED, profile_ref, active_from/to nullable while staged, unique(order_id,line_key) |
| synthetic_billing_profiles | id, order_id, line_key, account_id, status STAGED/ACTIVE/FAILED, profile_ref, unique(order_id,line_key) |
All synthetic effects idempotent using order/line/task identity. Task effect and completion recorded in one transaction where possible. Final activation links staged service and billing profiles, converts reservations to assignments, creates parent and child product instances and completes order atomically. For blocked orders release reservations and mark staged profiles nonactive per lifecycle. No real network resources or charges.
The synthetic service starts at the same committed activation boundary as its subscription and has a null end while ACTIVE. STAGED or FAILED services have no active interval. A future deactivation would set an exclusive end timestamp; no such transition is in this PoC.

## 9. Evaluation persistence and privacy
Proposed isolated schema `poc3_eval`: evaluation_runs(run_id, scenario_id, mode, fixture_revision, model_digest nullable, prompt_hash nullable, tool_hash nullable, source_revision, seed, started_at, ended_at, outcome); interaction_metrics(run_id, event_id, event_type, duration_ms, sequence); execution_metrics(run_id, step_id, correlation_id, operation, outcome, duration_ms, input_tokens/output_tokens nullable); evaluation_results(run_id, metric_code, value, denominator, scored_at); evaluation_feedback(run_id, disposition, reason_code). Unique event/step IDs; no raw transcript or customer details. Needs and advisory candidate state session memory, cleared on expiry/context change. Only synthetic fixture identifiers in controlled test evidence. Separate credentials; diagnostic read-only role cannot write evaluation tables; independent collector does so. Exclude evaluation schema from business snapshot comparisons, not legacy audit or business tables.

## 10. Migration and verification
| Proposed version | Work | Gate |
|---|---|---|
| V003 | Account cardinality/default backfill | Pre/post count, default uniqueness, legacy registration and P2 account reads |
| V003_1 | Customer/account public reference numbering and correction | Independent sequences, old-to-new mapping, replay snapshot consistency, existing UUIDs retained |
| V004 | Catalog + rules | Immutable version, fixture repeatability, valid date ranges |
| V005 | Quote/items/price snapshots | Scope, immutable reviewed price and expiry |
| V006 | Inventory relationships/groups | No orphan/cycle, same scope, active base uniqueness |
| V007 | Order/items/transaction and initial tasks/dependencies | Atomic acceptance, DAG and idempotent replay |
| V008 | Resources; V008_1 numeric fictional identifiers | Concurrent reserve/assign, no double allocation |
| V009 | Executor attempts/fallout and staged service/billing profile tables | Restart and atomic effects/completion; stage writes gated until M10 tasks 4–6 |
| V009_1 | Fulfilment effect/activation grants and claimed-task guards | Disposable effect, failure, lease and family activation checks; owner-authorized live application after backup on 15 December 2026 |
| V010 | Evaluation | Separate role, sanitized fields and reproducibility |
| V010_1 | Append-only analytics projection of replayed artifacts | Immutable batch/reporting version, sanitized trials and SELECT-only dashboard login |
Verify numbering and actual DDL first. No destructive edits of old migrations or seeded invoices. Run fresh install and upgrade from disposable copy, independently verify active JDBC bindings before writes, preflight backups, transactional migrations where supported, and documented restore rehearsal. Keep P2 invoice snapshots independent of current operational inventory; no fabricated links. Index scoped account/customer, parent/child, order status/task lease, resource lookup and quote expiry. Inspect query plans on synthetic data. Regression: legacy default projections; multi-account selection; wrong-owner IDs; orphan and duplicate base rejection; same-key concurrent order; stale quote; resource conflict; held order no active product; exact invoice reconciliation. Review comparison fingerprint defect before formal billing evaluation. Physical DDL and trigger mechanics require repository inspection/approval.

### M14 implemented analytics projection

V010_1 follows V010 and preserves the original evaluation ledger. `poc3_eval.analytics_batches` is keyed by `(batch_id, reporting_version)` and stores source/document hashes, import time, COMPLETED/INCOMPLETE/INVALID status, scheduled/started counts and sanitized provenance/report JSON. `analytics_trials` has the same batch/version foreign key, unique run and ordinal, typed workflow/mode/outcome/formal/safety/trace/latency/time filter columns and sanitized detail JSON. Safety, trace and latency can be null; absent observations cannot be encoded as confirmed safe or zero latency. The composite filter index begins with batch/version. Unverified metadata-only batches have no trial rows.

`poc3-m14-import.mjs` replays accepted artifacts before a single transaction under `agentic_crm_eval_writer`. An advisory transaction lock serializes the same batch/version. Identical imports are idempotent; differing source/document hashes fail, and all rows roll back together. It has no UPDATE/DELETE path. Ordinary CRM and billing roles have no archive access. A separate read login inherits `agentic_crm_eval_reader` and Core enforces SELECT-only privileges plus read-only repeatable-read transactions. FastAPI and models never connect to these tables. No CRM business table or historical V001/V002/V010 row changes. Applying either evaluation migration or importing into the owner's demo database requires separate authorization; [M14 verification](P3_M14_VERIFICATION.md) used a disposable database only.

## Additive billing evidence revision — V011

[Migration V011](../../database/migrations/V011__billing_evidence_revisions.sql) adds `billing_evidence_revisions(billing_account_id PK/FK,revision bigint NOT NULL CHECK revision>=0)`. Existing accounts initialize at0; accounts with later source inserts receive a row automatically. AFTER INSERT/UPDATE/DELETE triggers on invoices, charge components, invoice lines, usage events, discount applications, order changes and subscription snapshots advance affected account versions in the source transaction. Moves advance both accounts in stable order; rollback rolls back the version. Even no-op/ABA changes advance it. The reader has SELECT only; the ordinary app and PUBLIC cannot update revisions or execute the trigger function directly. Fixed-search-path SECURITY DEFINER permits only the installed trigger path. Revision snapshots/evidence are read-only. This is diagnostic consistency metadata, not catalog/order/product versioning or business telemetry. V001/V002 remain unchanged. Applied only on verified disposable databases during author verification; live deployment is separate.
