# PoC 3 — Synthetic product catalog

Version 0.9 | 10 December 2026 | Detailed design candidate for P3-M0 owner review. Approved architecture/ADRs remain binding; new wire formats, fixture values, constraints and policies below require approval before coding.

## 1. Scope and conventions
P3-R05–R07, R10–R12, R14–R15. Fictional mobile offers only; no live operator pricing. Catalog separate from purchased inventory. Version `CAT-DEMO-1`, effective 2026-12-01 inclusive, no end date for active rows; expired negative fixture ends 2026-12-01. Evaluation clock fixed to 2026-12-10 UTC unless scenario says otherwise. INR decimal, monthly postpaid or 30-day prepaid validity (not calendar monthly). All displayed base prices below are before tax; synthetic uniform 18% tax on all charge components, including fees, for reproducibility, not a statutory tax determination. Round each extended charge's tax HALF_UP to 2 decimals, sum gross components. No real billing, proration, recurring collection or recharge processing. Source: approved [architecture](POC3_ARCHITECTURE.md); prices are proposed fixtures.

M4 contract: specification, offering and offering-price validity each has an inclusive `validFrom` date and nullable exclusive `validTo` date. For CAT-DEMO-1 active rows, all three start on 2026-12-01 and have no end. The POST-OLD historical fixture has an end of 2026-12-01 and lifecycle RETIRED. A rate plan is a BASE_PLAN offering definition; its commercial availability is distinct from the `activeFrom`/`activeTo` timestamps on a customer's assigned base-plan product. Synthetic mobile service activation has its own interval in the operational inventory. Catalog dates never imply a customer received service.

## 2. Specifications and base offerings
Specification refs MOB-POST, MOB-PRE (parent subscription, zero direct charge), PLAN-POST, PLAN-PRE, ADD-DATA, ADD-OTT, ADD-ROAM. Base plans are child offerings with their own allowance characteristics. All voice allowances unlimited domestic in this fixture; SMS not scored unless explicitly supported. All offers below single-line except family configuration.
| Offering ref | Label | Type | Net recurring/30-day INR | Data GB | OTT | Roaming |
|---|---|---|---:|---:|---|---|
| POST-299 | Essential 299 | POSTPAID | 299.00 | 20 | NONE | NONE |
| POST-399 | Smart 399 | POSTPAID | 399.00 | 50 | NONE | NONE |
| POST-499 | Connect 499 | POSTPAID | 499.00 | 75 | BASIC | NONE |
| POST-599 | Max 599 | POSTPAID | 599.00 | 100 | PREMIUM | NONE |
| POST-799 | Global 799 | POSTPAID | 799.00 | 100 | PREMIUM | LIMITED_5GB_7DAY |
| PRE-199 | Prepaid 199 | PREPAID | 199.00 | 10 | NONE | NONE |
| PRE-349 | Prepaid 349 | PREPAID | 349.00 | 30 | NONE | NONE |
| PRE-499 | Prepaid 499 | PREPAID | 499.00 | 60 | BASIC | NONE |
| POST-OLD | Legacy 249 | POSTPAID | 249.00 | 100 | NONE | NONE |
POST-OLD retired and ineligible. Parent offerings MOB-POST and MOB-PRE have zero net recurring; no duplicate price for included benefits. Global benefit is only a fictional 5 GB data allowance during one 7-day trip per billing period in demo zone A; no promise of other zones/voice. No unlimited-data plan until explicit fair-use rules approved.

## 3. Add-ons
| Ref | Net price INR | Charge kind | Benefit | Eligible bases | Max per line |
|---|---:|---|---|---|---:|
| DATA10 | 99.00 | RECURRING | +10 GB/period | all individual active bases | 1 |
| DATA25 | 199.00 | RECURRING | +25 GB/period | all individual active bases | 1 |
| OTT-P | 149.00 | RECURRING | PREMIUM OTT | POST-299/399/499, PRE-199/349/499 | 1 |
| ROAM-A | 499.00 | ONE_TIME | 5 GB, 7 days, demo zone A | POST-399/499/599 | 1 |
Only one data add-on per line (mutually exclusive DATA10/DATA25); no stacking to arbitrarily meet demand. OTT-P supersedes BASIC rather than counts two subscriptions; never add when premium included. ROAM-A cannot combine with Global 799; does not satisfy repeated recurring travel beyond one trip. No automatic renewal for one-time pack. Compatibility explicit rows, default deny. All add-ons owned by a subscription parent, never customer or account.
Cross-type DATA10, DATA25 and OTT-P definitions use connection type BOTH; ROAM-A is POSTPAID. BOTH is a catalog display/filter attribute only: each eligible base/add-on pair still needs an explicit compatibility row, and missing rows deny combination.
Each BOTH add-on has separate, equal-net POSTPAID/MONTH and PREPAID/30_DAYS charge definitions. The selected account type determines which charge applies; the two periods must not be presented as identical calendar durations.

## 4. Family configuration (proposed minimal mechanics)
One group, one customer/account, exactly 3 lines for FAMILY-899 or 4 for FAMILY-1199; each line is an independent parent subscription and has one base-plan child. Commercial group metadata is not a purchased customer-level product. Primary/member offerings distinct, not independently purchasable. Primary base plan contains group recurring price; member base plan costs zero. Total shared data 150 GB or 250 GB respectively, not multiplied per line. Basic OTT on 3-line primary, premium on 4-line primary only; domestic voice each line. No add-ons for family in this initial fixture. No simultaneous overlapping groups or individual conversion. Only evaluate group when customer explicitly accepts shared allowance and exact number of lines; sum line demand <= pool. If per-line guaranteed quota mandatory, group ineligible. Single account and type POSTPAID required. Group must activate all lines together or none; quote contains distinct line keys. No later group amendment in scope.
| Group | Primary offering | Member offering | Net group price | Shared GB | Lines |
|---|---|---|---:|---:|---:|
| FAMILY-899 | F899-P | F899-M | 899.00 | 150 | 3 |
| FAMILY-1199 | F1199-P | F1199-M | 1199.00 | 250 | 4 |

## 5. Fees, tax and budget semantics
SIM/activation combined synthetic one-time fee 50.00 net per new line; applies to parent offering, including family members. Tax 9.00, gross 59.00. All other net charges as listed; no discounts, subsidy, deposit, device financing or prorated first period. First-period gross = recurring/30-day gross + one-time gross; not an invoice. Need budget explicitly recurring gross or first-period gross; default only after CSR confirms recurring gross. Prepaid amount labeled per 30 days; cannot treat as calendar-month equal. Cross-type comparisons require acceptance of different periods. Quote expiry proposed 15 minutes from server creation, bound to catalog revision. Prices fixed at reviewed quote/order; catalog revision change before submission requires new quote.

## 6. Worked fixtures (gross INR)
| Configuration | Recurring/30-day gross | One-time gross | First period gross | Notes |
|---|---:|---:|---:|---|
| POST-299 | 352.82 | 59.00 | 411.82 | 20 GB |
| POST-399 + DATA10 | 587.64 | 59.00 | 646.64 | 60 GB, no OTT |
| POST-499 | 588.82 | 59.00 | 647.82 | 75 GB, BASIC |
| POST-599 | 706.82 | 59.00 | 765.82 | PREMIUM |
| POST-499 + ROAM-A | 588.82 | 647.82 | 1236.64 | one-time travel pack |
| PRE-349 | 411.82 | 59.00 | 470.82 | 30 days |
| FAMILY-899 | 1060.82 | 177.00 | 1237.82 | 3 subscriptions |
| FAMILY-1199 | 1414.82 | 236.00 | 1650.82 | 4 subscriptions |
Earlier conversational examples used net price without fees/taxes; this fixture explicitly uses gross affordability. Example 60GB, BASIC OTT, recurring budget 600 => POST-499 gross 588.82; first period 647.82 disclosed. For mandatory first-period budget 600 there is no match for these requirements.

## 7. Fixture publication and acceptance
Seed stable UUIDs from deterministic namespace, immutable refs/revisions, explicit compatibility and eligibility rows, catalog revision/digest; reseed idempotently and reject drift. Independent expected manifest must not derive expected values from production calculator. Negative fixtures: expired offer, wrong type/account, missing compatibility, duplicate addon, unsupported zone, unknown tax treatment, changed price/catalog revision, group wrong size/shared refusal. Standalone APIs must work with agent/Ollama offline. Model sees only minimized eligible offering data and verified gross amounts. No catalog CRUD UI or external catalog integrations. See [matching rules](POC3_RECOMMENDATION_RULES.md), [data model](POC3_DATA_MODEL.md), [API contracts](POC3_API_CONTRACTS.md).
The historical POST-OLD offering uses PLAN-POST specification revision 1, valid from 2026-11-01 to 2026-12-01; current postpaid plans use revision 2 starting 2026-12-01. Per-offering characteristics carry the distinct allowances and benefits; the shared specification describes the product class.
