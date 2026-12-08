# PoC 2 data model — Synthetic billing evidence

**Version 0.1 · Proposed for owner review · 30 November 2026**

## 1. Ownership and scope

Core CRM owns the new PostgreSQL schema and business calculations. Reference `billing_accounts.id` and preserve the existing account/customer and account/address constraints. Newly registered customers may have no billing fixtures. There is no new customer/account cardinality rule. Run state and the evidence ledger are session memory in FastAPI. Fixtures are immutable during evaluation. [PoC 1 data model](../DATA_MODEL.md) · [PoC 2 requirements](POC2_REQUIREMENTS.md)

## 2. Proposed tables and constraints

| Entity | Principal columns and constraints |
| --- | --- |
| `billing_invoices` | `id uuid` PK, `billing_account_id uuid` required FK, `invoice_ref text` unique fixture reference, `period_start date`, `period_end_exclusive date`, `status text` (`FINALIZED` or `DRAFT`), `currency char(3)` (`INR` for fixtures), `total_amount numeric(14,2)`. Require first-of-month boundaries exactly one month apart. Unique `(billing_account_id, period_start)` and `(id, billing_account_id)`. |
| `billing_charge_components` | `id uuid` PK, `billing_account_id uuid` required FK, `category text` in `ROAMING_USAGE`, `DISCOUNT`, `RECURRING`, `OTHER`, and `label text` from a controlled fixture catalog. The component UUID is a stable comparison key across periods. Unique `(id, billing_account_id)`. |
| `billing_invoice_lines` | `id uuid` PK, `billing_account_id uuid`, `invoice_id uuid`, `component_id uuid`, `amount numeric(14,2)`. Composite FKs keep the invoice and charge component in the same account. Unique `(invoice_id, component_id)` and `(id, billing_account_id)`. Use one net line per stable component per invoice. |
| `billing_usage_events` | `id uuid` PK, `billing_account_id uuid`, `invoice_line_id uuid`, `occurred_on date`, `usage_type text` limited to `ROAMING`, `billed_amount numeric(14,2)` nonnegative. Composite line/account FK. Events must fall within the referenced billing period. |
| `billing_discount_applications` | `id uuid` PK, `billing_account_id uuid`, `invoice_line_id uuid` unique, `credit_amount numeric(14,2)` nonpositive, `valid_from date`, `valid_until_exclusive date`. Composite line/account FK and ordered validity dates. |
| `billing_order_changes` | `id uuid` PK, `billing_account_id uuid`, `component_id uuid`, nullable `completed_on date` required for `COMPLETED`, `effective_on date`, `status text` (`COMPLETED` or `PENDING`), `from_monthly_amount` and `to_monthly_amount` as nonnegative `numeric(14,2)`. Composite component/account FK, unique `(id, billing_account_id, component_id)`. |
| `billing_subscription_snapshots` | `id uuid` PK, `billing_account_id uuid`, `invoice_id uuid`, `component_id uuid`, `plan_ref text`, `monthly_amount numeric(14,2)` nonnegative, `effective_from date`, nullable `order_change_id uuid`. Unique `(invoice_id, component_id)`. Composite FKs enforce invoice/account, component/account, and order/account/component scope. |

Amounts and columns are required unless marked nullable. The migration should enforce simple types, uniqueness, FK scope, and dates where row-local. Core CRM validates cross-row totals, timing, category compatibility, and eligibility before returning comparisons or confirmation evidence. Index follow-up join keys used by scoped queries, including usage `(invoice_line_id, occurred_on)`, and reuse uniqueness indexes for the invoice and snapshot lookups. The reader role receives only the SELECT grants needed for the billing projections.

## 3. Comparison and confirmation

1. Select the latest finalized month by `period_start`. Its previous invoice must be finalized and end on the current `period_start`. Ignore drafts and reject gaps, unsupported currency, and mismatched totals. For each invoice, its stored total must equal the sum of signed line amounts. Use exact decimal arithmetic in CRM with two fractional digits at the API boundary. Taxes or other unmatched components remain signed line items under `OTHER`.
2. Match lines by component ID within the account. A structurally absent line contributes `0.00` with a null line ID. Preserve both invoice and line references. Compute `delta = currentTotal - previousTotal` and one signed `changeAmount = currentAmount - previousAmount` per nonzero component. The sum of all changes must equal the invoice delta. No monetary conclusion is available if the comparison is invalid.
3. Confirm each component at most once when its evidence meets the applicable rule below. The deterministic result validator uses the exact CRM-supplied change amount. Compute `explainedDelta` as the sum of confirmed signed changes and `unexplainedDelta = delta - explainedDelta`. Track unresolved component count independently of the residual because unresolved positive and negative changes can cancel each other.

| Category | Evidence needed for a confirmed cause |
| --- | --- |
| `ROAMING_USAGE` | In-period events linked to each present line reconcile exactly to that line. A structurally absent line has a zero contribution. A present line without complete evidence remains unresolved. |
| `DISCOUNT` | The prior credit matches its linked application, applies throughout the previous period, and expires on or before current period start. The current component line is absent. Predefined expiry fixtures exclude partial-month credits and renewals. |
| `RECURRING` | Both line amounts match their effective subscription snapshots. A completed order linked from the current snapshot covers the same account and component, becomes effective at current period start, and confirms both old and new amounts. Missing links, pending orders, or proration remain unresolved. |
| `OTHER` | No follow-up source is proposed. The invoice can establish the amount changed, and the business cause remains unverified. |

Invoice data, usage, and discounts are historical fixtures. Core CRM does not generate bills or calculate tax, currency conversion, proration, or new charges. For a no-increase result, the agent shows the invoice comparison and any offsetting changes without making causal claims.

## 4. Fixtures and migration

`V002` adds the billing evidence tables after `V001`. Fixture version 1 binds fifteen cases to the existing fictional accounts `BA-000031` through `BA-000045` and uses stable UUIDs for invoices, components, lines, and evidence. The SQL seed preserves canonical rows on rerun and rejects divergent or extra billing rows on those fixture accounts. The independent JSON manifest lists the expected comparisons, evidence and outcomes. Use test-only overrides or mocks for bad totals, out-of-scope evidence, unsupported currency, and multiple accounts when the canonical fixture or schema prevents the condition. Fix the fixture version for a full evaluation batch. [Billing seed](../../database/seed/seed_poc2_billing.sql) · [Expectation manifest](../../database/seed/poc2_billing_expected.json) · [Scenario matrix](POC2_TEST_SCENARIOS.md#2-scenario-matrix)

The `agentic_crm_billing_reader` PostgreSQL group has `SELECT` on the seven billing tables and column-level reads for customer matching and account eligibility. Core CRM will enforce customer and account scope on the billing routes. Validate that the dedicated login for those routes inherits only the required grants when configuring its JDBC pool in P2-M3. [Role setup](../../database/roles/create_poc2_billing_reader.sql) · [Database grants](../../database/roles/grant_poc2_billing_read.sql)
