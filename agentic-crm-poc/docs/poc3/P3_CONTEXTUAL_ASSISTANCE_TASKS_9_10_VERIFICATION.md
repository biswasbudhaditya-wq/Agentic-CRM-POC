# Contextual assistance tasks 9–10 — billing investigations and order assistance

17 December 2026 | Implemented locally, author-verified. Independent human review, owner acceptance and live-model quality verification remain pending. No live server/database/configuration changes, commits or pushes.

## 1. Delivered scope and boundaries

### Task 9 — CA-R04, CA-D11–D13

The common panel deliberately resolves full latest-pair comparison, category investigation, evidence gaps and hypothetical category exclusion. It reuses `BillingRules`, `BillingInvestigations`, `EvidenceLedger` and the existing restricted billing client/pool. Clear deterministic requests bypass inference. Generic wrong/incorrect/unexpected/problem billing complaints require an objective/category choice instead of being treated as an increase. Tax and multiple-category ambiguity clarify; unsupported AI category/hypothetical objectives require an explicit supported choice. Payment, credit/refund execution and status remain unsupported.

Only the latest finalized consecutive invoice pair is supported. Explicit references/absolute months must match that pair; a single requested current period must be the current invoice. Incomplete/relative/nonadjacent/unsupported selectors do not silently become latest-pair answers. An explicit **Use the latest supported consecutive pair** action is required to change an unsupported request. With missing comparison history, the user can explicitly choose **Read latest invoice charge facts**, which is a different, clearly labelled factual read and is never performed automatically as a causal answer.

Results show both invoice references/periods/totals, signed delta, exact explained/unexplained amounts, verified/unverified findings, evidence references and unresolved sources. Targeted category investigations additionally show stable current invoice lines and the signed recorded subtotal, so an unchanged or lower total cannot close a disputed charge. An unchanged category has an explicit causal-evidence limitation. No source is fabricated. Hypothetical exclusion is signed arithmetic over recorded current lines, explicitly not an adjusted invoice, rating, credit, refund or future charge.

Deterministic analysis is the default. An explicitly requested/offered bounded **AI full comparison** composes the existing legacy engine with the verified customer/account already bound; it cannot choose a first account. It is labelled **PROVISIONAL_LEGACY_LIMITS**, even when reconciliation succeeds. A deterministic alternative remains an explicit action. Model failure cannot promote a guessed cause or silently relabel the result as accepted AI.

The new contextual boundary requires a final whole-comparison re-read for AI and preserves the existing deterministic rechecks. Category charge publication additionally requires identical full invoice detail snapshots and a final comparison check. Changed/foreign evidence is rejected; budget exhaustion may block an answer rather than display unverified facts. These checks do **not** repair durable in-place revision semantics across the legacy system or close LEG-02. Historical first-read priority 0/5, the retained general-intake experiment failures and all seven deferred findings remain open. No legacy billing prompt, tool schema or evaluator result was changed.

### Task 10 — CA-R05, CA-D14–D15

The common panel resolves a public order reference or current/explicitly selected order within the verified customer/account. Multiple results require an offered opaque choice; a stale/out-of-page current order cannot silently switch to another. Missing/foreign references retain their filter through pagination and never substitute a first/latest order. Arbitrary UUID selectors are rejected. Current Core public references are **ORD-000001** format; a differently spelled ORDER reference is not silently translated into another record.

Order cards show recorded status, version, submission time, actual task states and dependency-ordered prerequisite labels. Existing `OrderInvestigations` rules/AI diagnosis provides immutable attempt/fallout evidence, verified root blockers, downstream impact and support-referral suggestions. Pending/running work is not fabricated into a failure. Completed orders remain completed; any recorded historical fallout is labelled historical. Missing attempts remain partial/inconclusive. There is no invented activation time, causal history or recovery action.

AI uses only the existing `inspect_evidence` / `submit_diagnosis` registry, bounded by the contextual deadline. Invalid/unavailable model output uses the existing explicitly labelled deterministic fallback. Every diagnosis revalidates the source order revision before publication; changed or foreign payloads are rejected. No retry, cancellation, amendment, reservation, allocation, activation, quote persistence or order submission tool is exposed. Support suggestions do not send messages or mutate records.

## 2. Implementation and safeguards

| Source | Change |
|---|---|
| `ai-agent/agent/contextual_investigations.py` | Fixed read-only client facades, cloned ephemeral domain context, shared budget/cancel/scope checks, explicit billing objectives and supported-pair choices, normalization of verified legacy AI evidence, exact category facts and order resolution/diagnosis |
| `ai-agent/agent/contextual_assistance.py` | Dispatch, private bindings/actions, conservative complaint/order recognition, source references/revisions and partial/provisional card metadata |
| `ai-agent/agent/main.py` | Inject existing model alongside the existing billing reader and Advisor |
| `ai-agent/agent/crm_client.py` | Optional per-call timeout on order list/detail/diagnostic methods; legacy default five seconds unchanged |
| `chatbot-ui/src/ContextualInvestigationCards.tsx` | Typed billing findings/gaps/hypothetical/current-charge display and order timeline/diagnosis/support display |
| `chatbot-ui/src/contextualApi.ts`, `ContextualAssistant.tsx` | Validate new cards/actions, retain scope/recovery/unsaved guards and render inside the approved common panel |
| `billingAnalysisApi.ts`, `orderInvestigationApi.ts` | Export/reuse existing validators; deterministic endpoint retains its default zero-model validation, contextual AGENTIC validation is opt-in |

The single logical contextual orchestrator retains two worker threads/four admitted slots, eight total scoped reads per turn, 30 seconds per turn, three seconds per direct Core read and 15-minute idle expiry. Existing engine limits also apply. Contextual model calls are capped at eight seconds and at most eight attempts per contextual run; the existing order engine remains limited to two calls per diagnosis. Each API/model boundary rechecks the original session, selected scope, cancellation and deadline. No subsequent read is allowed after cancellation. AI billing reserves a final comparison read. A full category investigation can exhaust the shared budget; this yields an explicit failure instead of an incomplete claim of verification.

Existing domain engines receive an ephemeral copied selection/lock context with the same owning CSR reference and guarded fixed clients. They cannot overwrite the original legacy billing/order investigation or change the root workspace selection. Results remain in the session-owned, versioned contextual run. This is composition of the existing engines, not a new agent/framework or a legacy refactor.

The [CA-CONTRACT-5](contextual-assistance-v5.openapi.json) runtime adds BILLING_ANALYSIS, ORDER_LIST and ORDER_ASSISTANCE cards with server-issued billing/objective, supported-pair, facts-only fallback, order choice/pagination and diagnosis actions. Billing has no authoritative invoice revision field; sourceRevision stays null. Order sourceRevision is the actual Core order version. Partial evidence/provisional AI is never labelled VERIFIED merely because the total reconciles. Prior contracts and frozen experiment artifacts are preserved.

## 3. Executed verification

| Check | Result |
|---|---|
| `.venv/bin/python3 -m unittest discover -s tests -q` from `ai-agent/` | **235 passed**: 188 preceding tests + 47 new task 9/10 tests |
| Frozen intake/contract/replay suite | **20 passed**; previous model-quality scores preserved |
| `npm run build` from `chatbot-ui/` | TypeScript + production Vite build passed |
| `--poc3-contextual-investigations` | Real Core/PostgreSQL/gateway/browser billing and order integration passed, with scripted evidence-tool selection only |
| Same runner: existing M11 regression/setup | Real fulfilled order and SIM-exhausted HELD order, scoped snapshots, existing rules, model-offline fallback, stale revision and restart checks passed |
| Same runner: business snapshots | All compared billing/order/task/resource/inventory/profile/customer/account/quote/authorization/transaction/history rows identical before/after contextual requests |
| `--poc3-contextual-commercial` | Existing invoice/catalog/product needs/matching/correction/fallback gateway/browser regression passed; business data unchanged |
| `--poc3-contextual-customers` | Customer/registration/duplicate/lost-response recovery gateway/browser passed; fresh phase4/phase5 PoC 1 read/draft/confirmation/replay/rollback regressions passed |
| `--poc3-m12-invoices` | Existing finalized invoice, billing rules/category/evidence gaps/hypothetical/stale scope and desktop/mobile browser regressions passed |

New unit tests cover signed full/category/hypothetical analysis, generic complaints, supported/unsupported invoice periods, unchanged and offsetting/decreasing amounts, same-ID comparison and same-total line correction, missing evidence/history, provisional AI and final comparison checks, offline/invalid model handling, explicit fallback choice, multiple/paginated/unknown orders, foreign/stale payloads and final rechecks, completed/pending/HELD orders, missing attempts, isolated tool registries, cancellation, cross-session isolation and rejecting upstream calls once budgets expire. Existing customer/registration and all earlier unit suites remain included.

The actual disposable billing examples retain M12 semantics: BA-000031 explained `120.00`, residual `0.00`; BA-000037 overall `0.00`, explained `40.00`, residual `-40.00`, with its roaming dispute still meaningful; BA-000038 explained `-40.00`, residual `0.00`. Recorded category subtotal is separate from category delta. Historical expectation files were not edited to obtain these outcomes.

The browser verified invoice references/amounts and evidence, visible provisional AI status, hypothetical labelling, unchanged-total charge review, explicit choice between real orders, actual dependency-ordered timeline (VALIDATE first, ACTIVATE last), recorded SIM_UNAVAILABLE cause/referral, read-only AI diagnosis, keyboard focus and desktop/390 px overflow/runtime checks. No quote/order submission POST occurred.

Integration model output only selected offered evidence aliases. It contained no expected Core outcomes and cannot prove live Gemma quality, AI value over rules, general-language completeness or human handling-time savings. No live-model panel or human trial is claimed. Rendered author review identified alphabetic source ordering in the initial timeline; presentation now follows the recorded dependency graph and uses readable task-type labels, verified in the browser. No business state/rule was changed. No unresolved new Critical/High finding identified in author review of this slice; independent review and owner acceptance remain pending.

## 4. Reproduction, isolation and evidence

From repository root with existing disposable operator prerequisites:

```sh
JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home CRM_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin node integration-tests/run-m4.mjs --poc3-contextual-investigations
```

The mode reuses the verified `poc3_m11_diagnostic` disposable binding so the existing independent M11 setup/regression runs unchanged. Both application and restricted billing JDBC pools are independently verified before fixture writes. Preserved billing/catalog/resource fixtures and additive migrations through V009_1 are applied only there. The existing deterministic worker creates one completed order and one recorded SIM-exhaustion HELD order; its existing M11 fault injection tests stale revisions before the read-only snapshot begins. Two temporary gateways are used: unchanged production entry point with Ollama offline for M11 regression, then `experiments.contextual_investigation_fixture:app` for scripted integration. The production entry point remains `agent.main:app`.

The business snapshot covers customers, accounts, invoices/lines/usage/discounts/subscription snapshots/order changes, quotes, product orders/items/status history/submission transactions/review authorizations, fulfilment tasks/dependencies/attempts/fallout, resources/reservations, operational inventory, synthetic billing profiles and service inventory. Normal authorized customer lookup audit is separate; billing investigation adds no audit/business write. Owned services, private Chrome profile, billing login and database were cleaned after each run. User-controlled live services/data and Ollama were untouched.

- [Gateway evidence](../../integration-tests/evidence/ca-tasks9-10-gateway.json)
- [Browser evidence](../../integration-tests/evidence/ca-tasks9-10-browser.json)
- [Billing desktop](../../integration-tests/evidence/ca-tasks9-10-billing-desktop.png)
- [Order desktop](../../integration-tests/evidence/ca-tasks9-10-order-desktop.png)
- [Order at 390 px](../../integration-tests/evidence/ca-tasks9-10-order-390px.png)

Restart the AI agent with updated source and refresh the rebuilt UI (or current Vite dev page) to use this slice. No new Core build/restart, migration, configuration or live record update is required. Existing billing configuration must already be available; otherwise the response is explicitly unavailable/inconclusive. Changes are not committed or pushed.

## 5. Subscription entry points and remaining delivery

The owner explicitly reiterated both subscription entry points while requesting tasks 9–10 first. **SUB-ENTRY-01** (Subscriptions-tab Add/New Subscription with customer-workspace packages 4–6) and **SUB-ENTRY-02** (Contextual Assistance candidate → existing explicit quote/order journey) are retained as queued follow-on delivery in [the task plan](P3_CONTEXTUAL_ASSISTANCE_IMPLEMENTATION_PLAN.md) and [customer design](P3_CUSTOMER_WORKSPACE_DESIGN.md). Neither is implemented by these read-only billing/order tasks. They must share the existing trusted reviews, exact versions and original-key recovery rather than introduce a model submission tool. Existing approved design/theme stands; no repeat approval is required for that design.

Contextual tasks 11–14, those subscription entry points, independent review/owner acceptance, M14 live activation/acceptance, M15 and the parked voice requirement remain outstanding as separately tracked work. No task 11, voice, live action or Git publication was started automatically.
