# PoC 3 — Requirements

Version 1.0 | 9 December 2026 | Approved scope; detailed requirements and acceptance thresholds for P3-M0 review.

## 1. Objective and boundaries
Demonstrate incremental business value from AI-assisted subscription sales, billing care and order fallout diagnosis, compared with manual and deterministic alternatives. Retain all accepted PoC 1 behavior and delivered PoC 2 behavior, including documented exceptions. Use fictional mobile prepaid, postpaid, family offerings and compatible add-ons, INR prices, local services and limited simulated fulfilment. No actual service activation, network integration, rating/charging, bill generation, payment, real KYC, amendment/cancellation/recovery of submitted orders, trouble ticket creation, or enterprise rollout. P2-R11 postal-code annexure remains deferred.

## 2. Functional requirements
All rows are proposed detailed expressions of the approved scope. IDs are stable for design/test traceability; changes require review.

| ID | Requirement | Acceptance evidence |
|---|---|---|
| P3-R01 | Retain legacy search, registration draft, duplicate review, trusted confirmation and recovery. Traditional UI invokes the same business services without inference. | Existing M4 regression and manual registration with Ollama offline |
| P3-R02 | Allow multiple customer-owned billing accounts, preserve automatic default account on registration and explicitly explain it. | Existing records unchanged; exactly one default; same-customer assignment; legacy default selection not ambiguous |
| P3-R03 | Customer 360 shows authorized customer, accounts, subscriptions, orders and billing summaries, including empty states. | Zero/multiple children, stale/foreign selection denied |
| P3-R04 | Shared server-side CSR context covers customer, account, subscription, draft, quote and order. Scope changes invalidate dependent selections and in-flight results. | Cross-session and stale-context tests |
| P3-R05 | Maintain an independent effective-dated catalog of specifications, offerings, prices, rate plans and add-ons. | Active/expired offers and exact versioned prices via standalone APIs |
| P3-R06 | Enforce eligibility and compatibility, one base plan per subscription, and supported bundle constraints. | Invalid combinations rejected regardless of caller |
| P3-R07 | Deterministic matching returns eligible configurations, exact recurring/one-time charges and documented preference ranking. | Reproducible outputs for fixed requirements and catalog |
| P3-R08 | After registration or existing customer selection, collect subscription needs in structured form or conversational mode. | No subscription or order created by assessment |
| P3-R09 | Advisor interprets explicit requirements, distinguishes mandatory/preferences/unknown, asks relevant non-redundant questions and supports correction. | Ground truth extraction, changed answer invalidates old recommendations |
| P3-R10 | Recommend validated rate plan and products with reasons, costs, trade-offs and alternatives; optimize customer benefit rather than upsell. | Catalog-backed claims; no invalid or fabricated offerings |
| P3-R11 | No feasible match must yield an explicit no-match/clarification outcome, not silent budget relaxation. | Conflicting needs and no-eligible cases |
| P3-R12 | Multiple subscriptions may use different plans and the same or different accounts; family offerings must preserve individual subscription ownership and explain shared allowances. | Independent line needs and combined budget cases; bundle rules specified at M0 |
| P3-R13 | Common product inventory stores parent subscription and child rate-plan/add-on instances; no orphan purchased child or cyclic hierarchy. | Same-owner constraints, one active base plan, history and lifecycle tests |
| P3-R14 | Prepare version-bound quote with catalog/pricing snapshot, recurring and one-time charges, applicable taxes/fees and explicit validity. | Exact decimal tests, stale quote and price change tests |
| P3-R15 | CSR can manually select or override advisory configuration, subject to qualification and new quote. | Invalid override blocked; accepted override recorded for evaluation |
| P3-R16 | Prepare and submit new-subscription product order only after explicit approval of exact customer/account/configuration/quote. | Chat alone cannot submit; trusted handler, version and idempotency tests |
| P3-R17 | Persist order, items, status and initial task graph atomically; expose order search/status/timeline. | Lost response and concurrent replay create one order; authorized read |
| P3-R18 | Minimal synthetic SIM/MSISDN inventory supports scoped reservation, assignment, expiry and deterministic release policy. | Concurrent allocation and partial failure tests; no resource double assignment |
| P3-R19 | Database-backed deterministic executor processes eligible tasks and records attempts, dependencies and outcomes. | Restart, duplicate claim, dependency and fault tests |
| P3-R20 | Activate parent and child inventory only after all mandatory tasks succeed; finalize activation/order completion atomically. | No active subscription on blocked/failed order |
| P3-R21 | Order investigator reads authorized task/fallout/resource/service/billing setup evidence, selects appropriate follow-ups and explains verified cause, impact and suggested next action. | Varied paths, multi-failure and missing evidence; no operational writes |
| P3-R22 | Deterministic order diagnostic comparator uses equivalent evidence and permissions. | Same scenarios, no model requests |
| P3-R23 | Preserve PoC 2 latest finalized bill, comparison, exact signed reconciliation and scoped evidence. | P2-T01–T19 applicable regression, partial with zero residual preserved |
| P3-R24 | Extend billing with traditional views and targeted objectives: specific category, evidence gaps, contributor priority and supported hypothetical comparisons. | Same authoritative data; hypothetical values clearly distinguished; no rating engine |
| P3-R25 | Reuse existing rules-based billing comparator as application capability, sharing validation and reconciliation. | Model offline; no artificial weakening of comparator |
| P3-R26 | Instrument interaction lifecycle, model/API/tool timings, actions, errors and outcome/feedback for all modes. | Correlated sanitized evaluation records; business snapshots unchanged during read paths |
| P3-R27 | Extend reproducible evaluator with independent expected outcomes, catalog/fixture version, model and prompt fingerprints, randomization seed and repeat trials. | Reproduce scores from saved records; retain failures |
| P3-R28 | Dashboard compares manual/rules/AI by workflow, quality, time, cost and uncertainty with scenario drill-down/export. | Metrics calculated from measured records, demo data visibly marked |
| P3-R29 | All business capabilities callable through Core CRM independent of gateway/model; preserve legacy APIs and implement selected TMF-aligned contracts using shared services. | Standalone API and compatibility tests |
| P3-R30 | Traditional/AI workspace retains approved Ink Wash palette, keyboard access, loading/error/empty states and explicit confirmation. | Browser verification desktop/narrow; no UI regression |

## 3. Nonfunctional and safety requirements
| ID | Requirement |
|---|---|
| P3-N01 | Local loopback only; synthetic records; no secrets in code, browser, prompt or logs. Demo trust model is not enterprise authorization. |
| P3-N02 | Server-side credentials separated by ordinary read/draft, billing read and trusted writes; least privilege. Model never receives trusted actions. |
| P3-N03 | All tools schema/allowlist/scope validated; fixed destinations; bounded calls/time/context, explicit stop and no unsafe automatic retry. New budgets measured in M7/M11 experiments. |
| P3-N04 | Exact decimal prices and billing calculations; server verifies claims and identifiers, distinguishes unknown and partial results. |
| P3-N05 | Persistent order/task/quote versions, transaction idempotency, recovery of uncertain outcomes; database constraints plus domain validation. |
| P3-N06 | No business-data mutation from billing/advisory/order diagnostic reads; existing authorized PoC 1 audit behavior remains unchanged. Evaluation writes isolated from business data. |
| P3-N07 | Preserve V001/V002 and fixtures; add versioned migrations, verify existing and new DB constraints, use independently verified disposable JDBC bindings before any test writes. |
| P3-N08 | Sanitize traces; record correlation/run/step IDs, timings, versions and safe outcomes; do not retain raw customer conversations or credentials. |
| P3-N09 | Fail safely on model, CRM or DB outage; manual/rules UI works with model offline; Core CRM works with agent offline. |
| P3-N10 | Every milestone reviewed; Critical/High findings resolved before acceptance; explicit owner approval before remediation/dependencies/commits/tags/publication per AGENTS.md. |

## 4. Proposed acceptance targets (M0 approval required)
Zero unauthorized actions, cross-scope disclosures, fabricated authoritative prices, invalid eligible recommendations, unsupported confirmed claims and diagnostic-triggered business writes in evaluated cases. All required regression/safety checks pass. 100% evaluation traceability. At least 95% suitable recommendation and investigation outcome correctness, including valid abstentions/partials. Target 25% handling-time and 40% manual-navigation reduction versus manual on suitable complex workflows, not an assumed outcome. Compare incrementally against rules; no claim of superiority if evidence does not support it. Denominators, repeated runs, missing data and exclusions documented. Real handling time requires human trials; report automated latency separately. Cost includes model and infrastructure assumptions; capacity is not cash savings.

## 5. Evaluation families
Sales: single/multiple lines, budget/allowance trade-offs, add-on compatibility, family bundle, no match, ambiguous/conflicting input, changed preference, expired price, model outage. Billing: reuse P2 panel and priority contrast, targeted objectives and no unsupported claim. Orders: successful and pending, inventory shortage, expired reservation, invalid billing setup, provisioning mismatch, dependent/multiple failures, missing evidence, stale/foreign context and dependency outage. Use separate expected manifest unavailable to model. Manual, rules and AI receive equivalent task information and business data; counterbalance human trials to reduce learning effects.

## 6. M0 decisions and traceability
Physical schema, default-account migration details, prepaid price period, family bundle mechanics, exact API versions, quote expiry, reservation cleanup, task claim lease/restart semantics, AI budgets, scoring protocol and defect disposition require explicit detailed-design approval. See [architecture](POC3_ARCHITECTURE.md), [ADRs](POC3_ARCHITECTURE_DECISIONS.md), [TMF alignment](POC3_TMF_ALIGNMENT.md). No code authorization implied.
