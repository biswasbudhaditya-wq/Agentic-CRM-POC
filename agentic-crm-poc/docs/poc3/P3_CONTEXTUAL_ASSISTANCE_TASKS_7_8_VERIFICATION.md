# Contextual assistance tasks 7–8 — invoice reads and product advice

17 December 2026 | Implemented locally and author-verified. Independent human review, owner acceptance and live-model quality verification remain pending. No live service restart, migration, data correction, commit or push.

## Delivered scope

**Task 7 (CA-R03, CA-D08–D10):** resolved invoice reads bypass model inference. The common assistant reads the latest finalized invoice or an exact supported public invoice reference/absolute month (ISO YYYY-MM or named month plus year). Lists and older-page actions retain the selection filter; missing results never substitute latest. Customer/account, public invoice reference, period, signed amounts and distinct line IDs are displayed. The isolated existing billing credential/pool and validated InvoicePage/InvoiceDetail DTOs are reused. Total/line reconciliation uses Decimal in the gateway and exact integer cents in the UI. Descriptions are not identities, so equal labels do not merge charges. Supported roaming/discount/recurring/other queries show a signed recorded subtotal with exact source line IDs; missing categories are unavailable, not proof of zero usage. Tax queries explicitly report the absent separate split.

Only finalized invoices are supported. Ambiguous/relative months, arbitrary UUID/numeric selectors and unsupported payment/balance/draft fields return limitations instead of an unrelated latest invoice. Invoice total is not amount due, proof of payment, refund or credit status. Recorded tax lines can be shown; the historical DTO has no separate tax split or authoritative rating rationale, which is disclosed. General causal complaints/comparisons remain task 9.

Selected summary and detail must agree, then two complete detail snapshots must agree before publication. This detects observed corrections, including same-total line changes, for this new read path. It does **not** introduce durable invoice revisions or close LEG-02 in the old comparison/investigation engine. Invoice sourceRevision remains null because that API supplies no authoritative revision.

**Task 8 (CA-R02, CA-D04–D07):** the full request survives customer/account clarification. General catalog facts use a customer-independent read and pinned catalog pagination, explicitly separated from personal eligibility. Product requests compose the established isolated `ProductAdvisor` extraction (`submit_needs` only), complete structured-needs validation, Core qualification/matching and verified candidate evidence. No experimental general intake classifier is promoted.

One prefilled inline review confirms service type, 1–4 lines, minimum whole GB, OTT tier/exclusion/no requirement, gross INR recurring or first-period budget, mandatory/preference flags, family sharing/independent quotas and supported demo roaming. The explicit review checkbox establishes gross tax treatment and minimum-data interpretation, rather than inferring either from the original wording. Unknowns require review; known budget amount/period is retained independently while its missing counterpart is clarified, without retyping the known value. No data pool is silently divided. Specific OTT brands/counts, exact quotas and non-demo roaming are outside the current commercial contract. Existing line budget/voice constraints are retained and displayed when present.

The **Confirm needs and find plans** action validates a full owned advisory snapshot/version and invokes deterministic matching without page navigation. Results show gross recurring/first-period amounts, actual catalog revision, verified benefits and unmet optional preferences. No-match and partial results remain explicit; no global best-plan/resource/activation guarantee is made. The needs form is collapsed after results and can be reopened. Model failure offers the same inline structured review and a labelled deterministic fallback.

`Make budget 500` and `Remove OTT` preserve other facts, increment the needs version and clear candidates/active quote; removing OTT removes a requirement rather than forbidding OTT. Other corrections use the full inline form. Changes revoke existing order review through the existing trusted revocation hook before mutating advice. An existing advisory requires explicit Resume or Start new choice; stale/foreign/outdated advisory results are rejected before publication. General pronoun follow-ups, linked objectives and topic continuity remain task 11. A newly typed independent request starts a new run from the UI.

No contextual tool persists a quote or submits an order. Quote persistence remains the existing separately explicit quote action. Registration trusted actions/recovery and existing Advisor endpoints are preserved. No Core source, schema or dependency change was necessary.

## Source and contract

- `ai-agent/agent/contextual_commercial.py`: bounded invoice/catalog reads and composition of existing Advisor, read-scope checks, correction/review policy.
- `ai-agent/agent/contextual_assistance.py`: conservative intake, run-local invoice/advisory bindings, server-issued opaque choices, dispatch and cancellation/publication checks.
- `ai-agent/agent/main.py`: inject existing billing reader and Advisor; optional full `needs` only for a current offered CONFIRM_NEEDS action.
- `chatbot-ui/src/ContextualNeedsReview.tsx`: prefilled full inline review and explicit gross/minimum-data confirmation.
- `chatbot-ui/src/ContextualAssistant.tsx`, `contextualApi.ts`: typed invoice/catalog/advice results and actions, guarded operation/recovery, compact results and approved shared theme.
- `ai-agent/agent/product_advisor.py`: contextual-only opt-in preserves partial budget amount/period; existing endpoint defaults/prompt/tool schema unchanged.
- Existing `advisorApi.ts` and `billingInvoiceApi.ts` validators exported for reuse; endpoint behavior unchanged.
- [CA-CONTRACT-4](contextual-assistance-v4.openapi.json). Contracts 1–3 and frozen experiments remain preserved.

Shared limits remain: 2 workers/4 queued slots, 30 seconds per active contextual turn, eight scoped reads, 3 seconds per direct Core read, 8 seconds for existing extraction and 15 minutes idle. Existing Advisor cumulative model/read/active limits also apply, so reopening/clarifying cannot bypass its budgets. Model/CRM failures, cancellation, scope changes and stale versions suppress unsupported results. Cancellation may leave ephemeral extracted needs; it never confirms needs, persists quotes or performs a business write. Scope resolution uses existing authorized lookup audit; billing reads do not add audit writes.

## Executed verification

| Check | Observed result |
|---|---|
| `.venv/bin/python3 -m unittest discover -s tests -q` from `ai-agent/` | 188 passed: 148 preceding tests + 40 new task 7/8 tests |
| Frozen intake/contract/replay suite | 20 passed; historical scores/artifacts untouched |
| `npm run build` from `chatbot-ui/` | TypeScript and production Vite build passed |
| `--poc3-contextual-commercial` | Real Core/gateway/PostgreSQL + production React browser passed; exact SQL invoice total/line amounts, latest/reference/ISO/named month, missing month/invoice, signed discount, cross-session denial, catalog facts, full needs review and actual eligible plan prices |
| Same disposable gateway | ₹500 correction preserved 35 GB/basic OTT, cleared candidates and returned NO_MATCH; offline extraction fallback used the same inline complete confirmation with deterministic matching |
| Same browser | No Advisor page switch/retyping, exact recurring/first-period prices, correction/no-match, desktop/390 px with no overflow, keyboard focus, no runtime exceptions; zero quote/order POST |
| Business snapshot | Invoice/line/customer/account/inventory rows and quote count identical before/after; no contextual business mutation |
| `--poc3-contextual-customers` | Task 6 real gateway/browser duplicate handling and dropped-confirmation response recovery passed; exactly two expected disposable synthetic customer/account confirmations, inventory unchanged; fresh phase4/phase5 PoC 1 reads/drafts/confirmation/replay/rollback regressions passed |
| `--poc3-m12-invoices` | Existing invoice API/pagination/draft exclusion/no-write, billing rules/category/hypothetical/stale-scope and desktop/mobile browser regressions passed |

New unit cases additionally reject changed summaries, same-total changed lines, foreign account data, stale advisory versions, incomplete/type-mismatched needs, recurring versus first-period hard-budget violations, shared/guaranteed conflicts, parameter smuggling, late inference and scope/cancel races. Pagination keeps an exact month filter, bare yes cannot confirm, a model outage cannot invent a recommendation, and no-match never relaxes constraints.

The Hindol-shaped 35 GB/basic OTT/₹600 monthly case was verified through the actual matcher using the existing synthetic fixture: POST-499, INR **588.82** gross recurring, INR **647.82** gross first period. The ₹600 first-period cap is not interchangeable with the recurring cap. Integration model extraction was scripted from the input; it supplied no Core outcomes and is **not a live Gemma accuracy benchmark**. Unit budget safeguards and the existing independent commercial regressions remain distinct from model-quality evidence.

## Reproduction and evidence

Use existing disposable prerequisites and the verified integrated runner, from repository root:

```sh
JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home CRM_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin node integration-tests/run-m4.mjs --poc3-contextual-commercial
```

It verifies application and restricted billing JDBC bindings before fixture writes, applies preserved fixtures/additive migrations only to a private disposable database, starts owned loopback Core/gateway/Vite/Chrome, verifies data immutability and removes services, browser profile, billing login and database. `experiments.contextual_commercial_fixture:app` is a test-only entry point; production remains `agent.main:app`.

- [Gateway evidence](../../integration-tests/evidence/ca-tasks7-8-gateway.json)
- [Browser evidence](../../integration-tests/evidence/ca-tasks7-8-browser.json)
- [Invoice desktop](../../integration-tests/evidence/ca-tasks7-8-invoice-desktop.png)
- [Product results desktop](../../integration-tests/evidence/ca-tasks7-8-products-desktop.png)
- [Expanded review at 390 px](../../integration-tests/evidence/ca-tasks7-8-needs-390px.png)

Started failures were retained in the execution history: the initial harness omitted billingApi and then its billing fixture; both safely produced unavailable/empty reads and were cleaned. A browser wait matched the retained request before its choice button existed; it was corrected to wait for the enabled choice. These were test setup/wait corrections, with no production validation relaxed. Subsequent full runs passed and cleaned their resources.

Author review found no unresolved new Critical/High issue in this slice. Important limits remain: live Gemma extraction quality/human usability not tested here; general intake quality gate remains failed; the seven historical findings remain deferred; snapshot checks do not solve legacy durable invoice revision consistency; exact quota/brand-specific matching, linked/pronoun follow-ups and inline investigations are not claimed. Independent review/owner acceptance pending.

For local use, restart the AI agent on the updated source and refresh the rebuilt UI (or its existing Vite dev page). No Core CRM rebuild/restart, new configuration, migration or live record update is required. If the existing billing read credential/pool is unavailable, the assistant returns unavailable rather than inferred data. Owner-controlled live services were left untouched. Tasks 9–14, voice, M15 and Git publication remain separately authorized work.
