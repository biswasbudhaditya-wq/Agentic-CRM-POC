# Contextual assistance enhancement — implementation task plan

Date: 17 December 2026 | Status: Tasks 1–12 implemented locally; task 13–14 automated verification/runnable handoff delivered. [Tasks 11–14 evidence and gates](P3_CONTEXTUAL_ASSISTANCE_TASKS_11_14_VERIFICATION.md). Owner deferred observed trials/independent review; formal release acceptance pending. New local-model subset gate FAILED (8/10, 48/60 fields); historical intake/legacy gates retained. Voice parked; SUB-ENTRY-01/02 subsequently implemented through customer-workspace tasks 4–6; no release promotion implied.

## 1. Direction and scope

The owner wants the contextual assistant to handle customer, product, invoice, billing and order requests in one workspace, removing repeated navigation and data entry. Voice is explicitly parked until later. Preserve keyboard input and the approved green/yellow glass theme.

Target interaction: **state the objective once → reuse verified scope → ask only necessary inline clarifications → execute a supported capability → show a grounded result inline**. Detail screens remain optional. Existing explicit identity selection, structured-needs review and trusted transaction confirmation remain; consolidate the presentation rather than silently waive the controls.

This plan neither starts application implementation nor changes the approved architecture, existing milestone gates, dependency policy or publication permissions. Customer-workspace tasks 4–6 and M15 are not implicitly included. A shared component or handler needed by both workstreams must have one owner rather than duplicate state.

### Supported scope

- Existing customer search, registration drafts/duplicate review and trusted registration confirmation, preserved without regression.
- Scoped customer/account facts and subscription reads supported by existing APIs.
- General catalog facts, separated from account-qualified recommendations.
- Product needs capture/correction, explicit compact confirmation, deterministic qualification/matching and validated recommendation explanations.
- Latest and explicitly identified finalized invoice reads, supported charge/detail questions, supported bill comparisons/investigations, category objectives and clearly labelled hypothetical exclusions.
- Order status and read-only fallout investigation.
- Bounded follow-ups and linked read-only requests with retained provenance.

Excluded: voice, new models/frameworks/external AI services, payments/refunds/credits, live charging or invoice generation, autonomous quote/order submission, activation, order cancellation/amendment/business retry, and claims that existing deferred quality findings are fixed. Creating a durable quote remains an explicit existing action, not a side effect of asking for recommendations.

## 2. Verified integration baseline

| Source | Integration implication |
|---|---|
| `chatbot-ui/src/TraditionalCrmLive.tsx:296–331,580–590` | Existing contextual composer invokes text chat and renders customer-oriented results. Extend through a new structured adapter without silently changing historical `/api/chat` semantics. |
| `ai-agent/agent/chat.py:9–19,38–72`; `tools.py:34–47` | Legacy six-tool registry and fixed no-tool fallback do not provide product/billing routing. Preserve their isolation. |
| `ai-agent/agent/main.py:363–370,487–519,546–574,801–830,1012–1023` | Separate legacy chat, invoice/rules, Advisor, order and legacy billing interfaces can supply domain capabilities. Reuse service boundaries rather than making the gateway call its own HTTP endpoints. |
| `ai-agent/agent/product_advisor.py:269–287,354–393,402–449` | Advisor requires verified customer/account context; inferred needs are unconfirmed. Partial patches cannot silently confirm all inferred fields. |
| `ai-agent/agent/billing_investigation.py:107–152,193–232` | Legacy billing can use selected customer but resolves accounts independently. Latest-invoice versus change investigation is narrow intake logic, not a universal billing router. |
| `ai-agent/agent/billing_rules.py:16,40–51` | Deterministic billing supports explicit objectives and selected-account/version checks. Preserve exact monetary and scope guards. |
| `ai-agent/agent/sessions.py:18–87`; `main.py:918–953` | Context is versioned. Account/customer changes invalidate commercial/order state. Domain run slots are shared; parallel dispatch cannot blindly overwrite them. Workspace selection does not support subscription/order selection kinds through this endpoint yet. |
| `AGENTS.md`; `docs/poc3/POC3_ARCHITECTURE.md:164–189` | Single logical bounded orchestration, isolated capabilities, verified Core data and separate trusted actions remain mandatory. |

References describe the inspected working tree on `poc3-development`, published HEAD `e048c5cbbd2aad5b00426ddadfcf403fd6e32bf2`, with uncommitted M14 and customer-workspace work. Reconfirm anchors before editing.

## 3. Stable implementation task numbers

### Task 1 — Freeze scope, contracts, interaction design and test manifest

- Define supported intents, unsupported requests, result types, prerequisites and evidence requirements. Separate invoice lookup, charge lookup, bill comparison, category investigation and hypothetical calculation.
- Specify additive contextual-assistance run/turn/action contracts, error outcomes and the compatibility boundary with `/api/chat`. Final endpoint names belong in the approved API contract, not this planning document.
- Design inline customer/account choices, compact needs review, invoice/product/order cards, evidence links, partial/fallback messages and detail navigation using the approved theme. Obtain layout approval before functional UI integration.
- Specify clarification defaults explicitly: monthly versus first-period, gross/net budget, minimum versus exact data, OTT meaning, service type and family/shared data.
- Freeze independently authored direct/edge-case IDs from sections 5–6, expected fixture results and proposed evaluation gates.

Acceptance: every supported capability has a contract, a UI state, scope rules and expected tests. No new transaction authority or automatic identity selection is implied. No application implementation in this task.

### Task 2 — Run a standalone intake/routing experiment

- Use the existing approved model/adapter; no downloads or framework change.
- Exercise intent/entity extraction, contextual references, follow-ups, mixed requests, ambiguity, unsupported actions and injection with strict output schemas.
- Compare with a conventional baseline using explicit choices/rules for unambiguous requests. Do not rely solely on keyword matching or an uncalibrated model confidence score.
- Validate proposed routes and arguments deterministically. The experiment executes no business tools and sees no expected-answer manifest.
- Record classifier errors separately from domain capability errors and freeze the chosen prompt/schema/budgets before integration.

Acceptance: independently replayable routing results and owner disposition of failures. Bad model output produces clarification/unsupported outcome, never an arbitrary tool/URL.

### Task 3 — Implement the bounded contextual run controller

- Add versioned, session-owned task state: objective, supplied facts, verified scope, pending choices, active domain run and result provenance.
- Define states such as interpreting, needs-scope, needs-details, needs-review, running, completed, partial, failed, cancelled and expired. Keep conversation retention bounded and session-local.
- Reuse domain services under capability-specific registries, with an overall deadline/call budget in addition to domain budgets.
- Enforce one conflicting active operation per session/domain. Deduplicate repeated requests and version-check answers/action tokens. Scope every dispatch and publication; inference must not hold a session lock for its duration.
- Implement cancellation/late-response suppression, expiry and sanitized event boundaries from the outset. Cancelling assistance never cancels an order or deletes a saved transaction-recovery key.

Acceptance: controller/session/transition tests pass with scripted adapters; no extra business writes or cross-session/context results. No unrestricted universal tool registry.

### Task 4 — Implement shared customer/account/reference resolution

- Reuse verified current customer/account when the request agrees with it. Explicit references conflicting with current context require an inline choice.
- Resolve exact public references through authorized Core APIs. Name search presents candidates; retain the original objective while the CSR selects. Respect current explicit-selection rules even for a unique name match.
- Resolve accounts with same-customer checks, requested service type and active selections. Do not assume a default or first account is intended.
- Handle zero/multiple/paginated candidates, duplicate names, inactive or incompatible accounts and missing permissions without leaking cross-customer details.
- For run-scoped invoice/order references, verify ownership before using them; do not invent unsupported workspace selection kinds.
- Bridge selected-account context into billing deliberately; do not ask for the same valid selection again. A visible context switch must use the existing versioned selection lifecycle.

Acceptance: E01–E08 and scope-change tests pass; ambiguity requires a compact choice, not manual sidebar navigation. No new account/customer is created implicitly.

### Task 5 — Implement the common assistant UI and inline interaction

- Keep the existing text composer, adding bounded conversation/task presentation, scope indicators and typed result cards.
- Inline clarification choices and needs review retain user input. Provide Stop assistance, Retry read where safe and View details; distinguish loading/empty/partial/failed states.
- Preserve unsaved-edit guards, keyboard/focus behavior, desktop/narrow layouts, pending transaction recovery and the green-glass design.
- Do not show raw model content as an authoritative record. Use validated structured results; render text safely.

Acceptance: approved mock/fixture screens demonstrate all states with no backend writes; integrated shell supports the controller without breaking legacy paths. Evidence of later domain behaviour belongs to tasks 6–11.

### Task 6 — Preserve customer workflows and add scoped factual reads

- Adapt existing search, registration draft/status, duplicate review and trusted confirmation results into the common presentation.
- Support existing customer/account facts and subscription list/detail; clarify which subscription when necessary.
- Maintain separate trusted handlers, ownership, exact draft versions, duplicate decisions, idempotency and uncertain-outcome recovery. Never treat a general “yes” as business confirmation.
- Resolve conflicts between a registration draft and a new customer task explicitly; do not silently overwrite either.

Acceptance: D01–D03 and full affected PoC 1 registration/recovery regression pass on independently verified disposable bindings.

### Task 7 — Integrate invoice and charge queries

- Dispatch clear invoice reads through deterministic APIs. Support latest finalized invoice and explicit supported invoice/period selection, with period/reference and customer/account shown.
- Answer supported total/charge/detail questions from actual invoice data, preserving taxes, signs, exact currency/amounts and historical snapshots.
- Distinguish invoice totals from amount due, payment status and credit/refund status. Do not infer unsupported payment facts from an invoice.
- Handle no invoice, no matching period, invoice correction, duplicate-looking line descriptions and pagination without presenting a different invoice as the answer.

Acceptance: D08–D10 reconcile exactly with independent expected records; straightforward reads do not require model inference once intent/scope are resolved. Unsupported fields return a precise limitation.

### Task 8 — Integrate conversational product advice

- Retain the full original need while scope is resolved; reuse Advisor extraction, clarification, qualification and matching services.
- Provide one compact complete needs review with an explicit Confirm needs and find plans action. No manual retyping or mandatory switch to the Advisor page.
- Validate gross recurring/first-period budget, data threshold, OTT, service type, line count, family/shared-data needs and mandatory/optional requirements.
- Return eligible plan/product cards with gross recurring/first-period amounts, catalog revision, matching evidence and qualified limitations. Separate general catalog facts from personalized eligibility and from resource/activation guarantees.
- Corrections invalidate dependent candidates/quotes appropriately and require review of the updated exact needs version. Persist a quote only through its explicit existing action.

Acceptance: D04–D07 and commercial edge cases pass, including the Hindol example. Never silently relax needs, exceed budget, manufacture a benefit or claim a global best plan after a bounded/partial search.

### Task 9 — Integrate billing issues and supported investigations

- Map supported objectives deliberately: full comparison, relevant category, evidence gaps, hypothetical exclusion and bounded AI investigation.
- Reuse verified customer/account scope; clarify missing invoice pair/period/charge instead of interpreting every complaint as an increase.
- Recognize an unchanged total can still contain a disputed charge. Route such a request to its supported charge/category path; no-increase must not close the dispute.
- Validate account, invoice/comparison revisions and evidence scope. Reject changed or inconsistent evidence. If a requested comparison/objective is unsupported, explain the boundary and offer a supported investigation without changing the question silently.
- Show facts, contributing amounts, unresolved evidence and allowed next steps. Hypotheticals remain clearly labelled calculations, not credits or adjusted invoices.
- Preserve known legacy quality/revision limitations. If a path cannot establish a reliable answer, expose a limited/inconclusive result or an explicit validated deterministic alternative. Integration alone cannot close deferred defects or qualify provisional legacy AI results as accepted.

Acceptance: D11–D13, zero/decrease/offsetting-charge cases, missing/revised evidence and exact arithmetic pass. A required safety correction to legacy functionality must be identified and authorized in this task's review rather than silently treated as already fixed.

### Task 10 — Integrate order status and read-only fallout

- Resolve the selected/explicit order within the permitted customer/account scope. Ask inline when several orders could apply.
- Reuse order status, task dependencies and existing rules/AI diagnosis, with verified blocker, impact and supported next-step suggestion.
- Distinguish pending predecessor, currently running work, exhausted resources, failure and stale evidence. Report completed orders truthfully; do not fabricate a problem or completion ETA.
- Never perform business retry, cancellation, resource allocation or activation from conversational investigation.

Acceptance: D14–D15 and read-only/order-revision checks pass, with no mutation to order, task, resource or inventory records.

### Task 11 — Add follow-ups, corrections and bounded linked requests

- Resolve “his”, “that charge”, “the other plan” and “make it ₹500” against explicit task/result references; ask when ambiguous.
- Preserve unmodified facts, replace explicitly corrected fields, revalidate complete domain inputs and invalidate stale dependent results.
- Execute small linked read plans sequentially with per-step results and an overall budget. Never assume a monthly invoice total is a new plan budget or a usage charge is the customer's desired allowance.
- Stop or clarify on conflicting scope; disclose partial completion. Handle topic switches, backtracking and expired result choices without replaying business actions.

Acceptance: D16 and follow-up/compound tests pass. No request is lost during clarification; no hidden cross-account aggregation, runaway loop or overwriting of an active domain run.

### Task 12 — Complete adversarial, failure and concurrency verification

This verifies safeguards built into earlier tasks; safety is not deferred until this task.

- Exercise schema/allowlist rejection, injection through messages/records, arbitrary IDs/URLs, cross-session reads, stale action tokens and content-safe rendering.
- Test model/Core unavailability, invalid responses, deadlines, retries, lost responses, duplicate clicks, multi-tab scope changes, session expiry and cancellation at each boundary.
- Verify deterministic fallback is clearly labelled and preserves all constraints. Preserve saved keys for uncertain trusted writes; no automatic fresh-key retry.
- Check sanitized logs, bounded retained state and zero new diagnostic/business writes.

Acceptance: all applicable E cases pass; Critical/High findings resolved or the affected capability blocked from release. Existing unrelated deferred findings remain separately visible, not relabelled as passed.

### Task 13 — Run full regression and comparative usability evaluation

- Run independently verified disposable API/gateway/browser tests and affected PoC 1/2/3 regression. Never target the live demo database for write-path tests.
- Freeze new prompts/model/source/fixtures, expected outcomes, budgets and test panel; do not modify historical frozen evaluation artifacts.
- Score routing, entity/scope accuracy, clarification necessity, task completion, numeric correctness, evidence validity, fallbacks, failures and navigation count separately.
- Conduct observed, counterbalanced human tasks comparing the existing workflow with contextual assistance; measure total handling time including reading, clarifying, editing and waiting. Automatic API timing is not human AHT.
- Include easy direct requests, ambiguity, no-match, unsupported requests and safe abstentions. Preserve all started failures and report assigned versus actual execution mode.

Acceptance: traceability complete, regression gates pass, limits are explicit, independent review and owner acceptance occur. Any business time-saving claim needs actual human observations.

### Task 14 — Prepare controlled delivery and handoff

- Complete owning requirements/API/OpenAPI/UI/test documentation and memory, command/deployment notes, privacy-safe telemetry and support limitations.
- Verify rollback/disable behaviour and legacy chat compatibility; avoid new infrastructure where existing bounded session state suffices.
- State any restart, configuration, migration or data action precisely. A business migration is not assumed necessary; determine this from the approved detailed design.
- Present review findings and evidence. Live service changes, commits/pushes and any later voice work remain separately authorized actions.

Acceptance: reviewable release candidate and accurate handoff, with owner acceptance before claiming delivery complete. No silent start of M15 or voice.

## 4. Dependencies and practical batches

| Batch | Tasks | Dependency / purpose |
|---|---|---|
| A — design and feasibility | 1–2 | Freeze scope/design, then test existing-model intake before business integration |
| B — shared foundation | 3–5 | Controller → scope resolver → approved UI integration; include safeguards from day one |
| C — first useful workflows | 6–8 | Preserve customer behaviour, then invoice lookup and product advice as complete vertical slices |
| D — investigation and continuity | 9–11 | Billing/order integration, then cross-task follow-ups and linked reads; may reuse earlier single-domain follow-ups |
| E — acceptance and delivery | 12–14 | Full adverse checks, regression/human evidence, review and controlled handoff |

Tasks 6–10 each require the foundation and relevant domain API contracts; execute stateful browser/database suites sequentially where existing runner locks require it. No delegated agents are assumed.

## 5. Direct-request acceptance matrix

Each item expands in Task 1 into independent fixtures, exact expected outputs, applicable execution modes and test artifact references. “Supported” means an existing verified API capability or an explicitly approved additive contract; it never means inventing data.

| ID | Request / case | Required result | Primary task |
|---|---|---|---|
| CA-D01 | Find a customer by name/reference | Correct candidates/details with required selection and scope | 4,6 |
| CA-D02 | Prepare/correct/register customer | Existing draft/duplicate/trusted flow and recovery; no conversational bypass | 6 |
| CA-D03 | Show selected customer's accounts/subscriptions | Verified scoped facts or explicit empty state | 6 |
| CA-D04 | Explain a catalog offering without a selected customer | Catalog facts only; no claim of personal qualification | 8 |
| CA-D05 | Hindol: postpaid, 35 GB/month, basic OTT, ₹600/month | Scope choice if needed; compact needs confirmation; eligible results/no match with exact prices | 4,8 |
| CA-D06 | Same need with customer/account already selected | Reuse verified scope; no repeated selection or page navigation | 4,8 |
| CA-D07 | “Make budget ₹500”; “remove OTT” | Change only requested needs, review updated version, rerun and invalidate stale result/quote | 8,11 |
| CA-D08 | Show latest invoice | Latest finalized scoped invoice, reference and period; deterministic read | 7 |
| CA-D09 | Show a named invoice or supported month | Exact identified invoice or inline choice/no matching invoice; never substitute latest | 7 |
| CA-D10 | Explain a supported invoice charge/tax | Evidence-backed charge/details and exact arithmetic; unsupported rationale identified | 7,9 |
| CA-D11 | Explain increase versus supported previous invoice | Exact comparison and scoped evidence with residual/uncertainty | 9 |
| CA-D12 | Dispute a charge despite unchanged/decreased total | Investigate supported charge/category; do not dismiss because total did not increase | 9 |
| CA-D13 | “Without roaming, what would it be?” | Supported hypothetical with scope and arithmetic; no financial adjustment | 9 |
| CA-D14 | Show status of specified/current order | Correct order/task facts and timestamp/revision where available | 10 |
| CA-D15 | Explain order fallout | Verified blocker/dependencies, uncertainty and permitted suggestion; no business retry | 10 |
| CA-D16 | “Show bill and suggest cheaper plan” | Bounded linked results; separate budget clarification and qualification | 11 |

## 6. Edge-case acceptance matrix

| ID | Edge case | Required outcome |
|---|---|---|
| CA-E01 | No selected customer, missing identity, no search match | Inline request/search choices; preserve objective; no implicit registration |
| CA-E02 | Duplicate names, unique name, exact reference, contradictory name/reference | Apply explicit identity-selection policy; reject/clarify contradictions; never choose first candidate |
| CA-E03 | Named customer differs from selected customer | Show conflict; explicit switch/keep decision; suppress cross-customer results |
| CA-E04 | Zero, one, multiple, paginated accounts | Reuse valid selected account; otherwise show valid inline choices; no first/default assumption |
| CA-E05 | Prepaid/postpaid mismatch, inactive account or no eligible account | Explain mismatch; offer supported choice; no implicit account creation |
| CA-E06 | Foreign-customer invoice/order/subscription or forged choice ID | Verify ownership and candidate/action binding; reject without leaking details |
| CA-E07 | Browser changes customer/account mid-run; shared-session second tab | Recheck version before dispatch/publication; stop stale output and refresh scope |
| CA-E08 | Customer/account changed or ceased to qualify server-side | Reject stale scope, refresh/review; do not rely only on cached UI summary |
| CA-E09 | Missing/conflicting budget, tax basis, period, GB/OTT/line count | Minimal targeted clarification; retain all other facts; no silent normalization changing meaning |
| CA-E10 | No eligible plan, mandatory constraint impossible, budget boundary | Honest no-match; show which constraint fails; alternatives disclose every deviation |
| CA-E11 | Family/shared quota, recurring versus first-period fees, exact/minimum data | Enforce approved commercial definitions and explicit choices; no invented defaults |
| CA-E12 | Catalog revision/effective date changes, expired reviewed result | Requalify/review appropriately; no stale price or guaranteed resource/activation claim |
| CA-E13 | Historical/nonadjacent comparison or category beyond supported contract | State limitation/clarify supported scope; never answer a different comparison silently |
| CA-E14 | No invoice, one invoice, missing period, draft/unfinalized invoice | Correct empty/insufficient-history state; never fabricate comparison or substitute silently |
| CA-E15 | Zero/negative delta with offsetting disputed charges | Preserve exact signed arithmetic; targeted dispute remains meaningful |
| CA-E16 | Corrected invoice/comparison revision or partial/missing evidence | Reject mixed revisions; explicit unknown/partial/inconclusive state; preserve deferred findings |
| CA-E17 | “Due”, “paid”, “refund”, “credit”, “wrong bill” ambiguities | Clarify invoice versus unsupported payment/adjustment facts; no fabricated balance or refund |
| CA-E18 | “His”, “that bill”, “other plan”, “same as before”, out-of-order reply | Use versioned offered references; ask if ambiguous/stale; no unrelated history inference |
| CA-E19 | “Yes”, “confirm”, “cancel” with multiple possible targets | Clarify target; no trusted write or order cancellation from free-text agreement |
| CA-E20 | Multiple customers/accounts/intents or contradictory instructions | Split/clarify bounded read tasks; no hidden aggregation or changed objective |
| CA-E21 | New topic during running work or active advisory/draft/quote | Explicit continuity/cancel policy; do not overwrite domain state or invalidate recovery silently |
| CA-E22 | Model unavailable/invalid, Core unavailable, denied capability | Specific safe failure/fallback; actual mode visible; no guessed result |
| CA-E23 | Timeout, dropped response, repeated click, concurrent request | Bounded execution and deduplication; uncertain writes use original trusted recovery only |
| CA-E24 | Session expiry/restart, stale tab/action, expired run | Require new valid session/review as appropriate; no cross-session replay |
| CA-E25 | Unsaved form, pending or uncertain order submission | Preserve guards and saved recovery identifiers; never create a fresh automatic submission |
| CA-E26 | Injection in user/record/model output, arbitrary tool/URL/ID | Strict schemas, allowlists, fixed destinations, safe rendering and backend authorization |
| CA-E27 | Oversized/empty/malformed messages or unsupported language | Bounded validation; supported limitation/clarification; no partial silent truncation |
| CA-E28 | Complete order, waiting dependency, failed task, changed order revision | Accurate state-specific answer; no invented blocker, ETA, retry or activation |
| CA-E29 | Model output conflicts with amounts/evidence; bounded search exhausted | Reject unsupported narrative; partial result cannot claim completeness or best plan |
| CA-E30 | Keyboard/mobile/focus, stale card, missing/long results, privacy-safe traces | Accessible approved theme; safe loading/error/pagination; no raw conversation/identities in logs |

Task 1 must expand grouped rows into distinct positive/negative tests, including every task's preconditions and each boundary at request start, dispatch and result publication. Cross combinations matter: for example, multiple accounts plus an expired invoice choice, or an account switch during a linked billing/product request. This finite matrix is a minimum release panel, not a claim to prove all possible inputs correct.

## 7. Readiness and completion gates

- Approved scope/contracts and screen design; no new dependencies/models/services without explicit approval.
- Each CA-D/CA-E ID mapped to requirement, responsible task, independent expected result and executed artifact; no “covered” status based only on code inspection or a mock screen.
- Safety/authorization, exact money, business invariants and trusted-write regression are mandatory. All Critical/High findings resolved or affected capability blocked; no hidden safety-gate waiver.
- With valid already-selected scope, direct invoice lookup and needs-review-to-match require no sidebar/tab navigation and no repeated entry. Necessary scope/needs/transaction approvals remain visible inline.
- Wrong-route/unsupported/uncertain outcomes, fallbacks, started failures, corrections and latency retained in evaluation. Freeze numeric quality/performance targets before scored testing, using the standalone development experiment rather than adjusting targets after scored results.
- Preserve seven deferred PoC 2 findings and existing M13/M14 exclusions. Any affected capability with unresolved evidence-consistency risk must remain restricted/inconclusive; do not claim complete safe coverage by merely adding a router.
- Independent review and owner acceptance precede claiming enhancement complete. Human handling-time benefit remains unverified until observed trials run.
- No voice work, live migration/data writes, owner-server restart, Git branch/commit/push or M15 start is authorized by this task list.

## Owner-requested subscription entry points — subsequent authorized delivery, 17 December 2026

The owner explicitly requested that both features remain in the delivery scope while contextual tasks 9–10 proceed first. Neither read-only order assistance nor task 8 recommendations completes these entries:

| ID | Entry feature | Required completion evidence |
|---|---|---|
| SUB-ENTRY-01 | **Add/New Subscription** in the customer's Subscriptions header and empty state | Customer-workspace packages 4–6: reuse verified account and existing manual/Advisor forms → price/quote review → existing explicit order confirmation → persisted progress/recovery → verified inventory refresh. Preserve unsaved/pending-operation guards, exact versions and original transaction/key. |
| SUB-ENTRY-02 | Start a subscription journey from a Contextual Assistance product candidate | Explicit selected candidate/version → existing quote preview/persistence action → trusted order review/confirmation → actual order and inventory results in customer context. No model quote/order confirmation, no free-text yes as authorization, no automatic submission or new recovery key. Reuse SUB-ENTRY-01 journey and existing trusted handlers. |

Status: **subsequently authorized and implemented locally with all seven affected disposable regression modes passing**. See [customer-workspace tasks 4–6 verification](P3_CUSTOMER_WORKSPACE_TASKS_4_6_VERIFICATION.md). Independent human review/owner acceptance remain pending; these entry points do not waive the contextual model/quality gates. Voice remains parked. The existing approved customer-workspace prototype/theme does not require repeat approval. Any discovered business contract/migration change must be reviewed explicitly; no new schema change is currently assumed.
