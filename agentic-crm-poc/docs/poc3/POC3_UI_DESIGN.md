# PoC 3 — UI design and CSR experience

**Registration discard — 29 December 2026:** Manual and inline AI registration forms offer Discard registration beside draft details. A native modal identifies the customer/draft version and offers Keep registration or Discard registration. Keep/Escape before dispatch preserves everything. Verified cancellation clears fields, duplicate review and active registration UI; subsequent queries/reload do not restore the form. Saved session drafts are resolved even if reload removed the local form object. Unsaved forms need no Core write. In-flight/uncertain registration confirmation blocks discard; a failed/uncertain discard retains the form and exact target for explicit retry, with no automatic replay or claimed success. Existing Close registration review remains a hide-only action, distinct from discard. [Verification](P3_REGISTRATION_DISCARD_VERIFICATION.md).

## Approved SNAG-001/002 corrections

Manual customer mobile search uses a telephone input with numeric keyboard hint, exact-ten-digit pattern/minimum/maximum, persistent guidance and accessible inline errors. Search is disabled for short, non-ASCII/non-numeric or otherwise invalid values; handler and API-wrapper checks prevent bypass dispatch. An invalid paste (including overlength, formatting or whitespace) is rejected as a whole, rather than silently truncating into a different valid number. The previous text is retained and Search stays disabled until an edit or criterion change clears the paste error. Exact ten-digit strings retain leading zeroes. Name/reference behavior and registration mobile validation are unchanged.

`/poc3/customers/new` replaces the selected customer/account banner with **New customer registration**, explaining that this creates a separate customer and default billing account. AI Assistance labels any retained selection **Workspace for other CRM tasks** and explicitly states it is not used for new registration. Inline AI registration review has the same neutral heading. No workspace reset or synthetic context-version change occurs; returning to other CRM tasks retains the selection. Existing drafts, explicit confirmation, uncertain-write recovery and Stay/Discard guards continue through their existing handlers. [Author verification and owner retest](P3_MOBILE_SEARCH_REGISTRATION_CONTEXT_VERIFICATION.md).

Version 0.9 | 10 December 2026 | Detailed design candidate for P3-M0 owner review. Approved scope and P3-ADR-001–005 remain binding. New UI details, measurement protocols and thresholds require approval before coding.

## 1. Design authority and principles
Implement P3-R01–R30 and N01–N10 in the existing React/TypeScript application. Use [architecture](POC3_ARCHITECTURE.md), [API contracts](POC3_API_CONTRACTS.md), [recommendation rules](POC3_RECOMMENDATION_RULES.md) and [order lifecycle](POC3_ORDER_LIFECYCLE.md). Keep the existing Ink Wash palette and shared tokens (see `../BUSINESS_RULES.md#ui-01-use-the-ink-wash-palette`); inspect actual CSS and rendered palette before specifying hex values. Do not introduce a new palette. This document defines wireframes and behavior, not approved pixel-perfect artwork.
Traditional operations invoke non-inference FastAPI handlers. Core CRM owns all authoritative data and validation. Use contextual AI assistance, not a mandatory chatbot. No direct browser-to-CRM credentials. Preserve current chatbot and recovery routes during migration. Desktop first; usable narrow layout at 390 px, keyboard and focus support. No hidden automatic writes, default selections of ambiguous customers, or fake success.

## 2. Workspace layout
```text
+--------------------------------------------------------------------------+
| POC | Customer / subscription / order search | Session | AI availability |
+--------------+---------------------------------------+-------------------+
| Dashboard    | Breadcrumb / selected context         | AI assistant      |
| Customers    | Customer header / permitted actions   | Customer/account  |
| Accounts     | Tabs / primary content                | Objective          |
| Subscriptions|                                       | Clarification      |
| Catalog      | Tables, forms, evidence and timeline  | Validated results  |
| Orders       |                                       | Evidence links     |
| Billing      |                                       | Manual fallback    |
| Resources    |                                       |                   |
| Analytics    |                                       |                   |
+--------------+---------------------------------------+-------------------+
| Status / correlation reference / pending confirmation recovery           |
+--------------------------------------------------------------------------+
```
Proposed desktop dimensions: 220px sidebar, flexible main content, 360px collapsible assistant (minimum main content 480px; collapse assistant before crowding). At <=1024px collapse sidebar; at <=768px use drawer navigation, stacked content and full-width assistant sheet. These are starting breakpoints, not design-system mandates. Never obscure confirmation/recovery controls. Preserve clear heading hierarchy and readable table alternatives at narrow widths. Use text plus icon for status, not color alone. Do not expose internal UUIDs unless needed for technical support; show customer/product/order refs. The owner subsequently requested full fictional SIM/MSISDN identifiers in UI-15 for this PoC.

## 3. Screen register and route proposal
Routes are client-side design proposals, not new backend contracts. Bind to the gateway operations in the API document. CSR-specific deep links require fresh server scope validation.
The implemented P3-M2 manual screens use `/poc3` as a prefix: `/poc3/customers`, `/poc3/customers/new`, `/poc3/customers/:ref`, and `/poc3/accounts`. The legacy chatbot remains at `/`; `/poc3-preview` remains a static layout preview. Opening a deep link without a selected customer prompts a new search rather than exposing record data.
| Screen ID | Client route | Main content / action | Requirement / milestone |
|---|---|---|---|
| UI-01 | `/` | Landing, synthetic environment notice, quick tasks, service availability | R03,R30 / M2–3 |
| UI-02 | `/customers` | Search by name/mobile/ref; masked results; refine/select | R01,R04 / M2 |
| UI-03 | `/customers/new` | Identity/contact/address form, duplicate review, confirmation and recovery | R01,R02 / M2 |
| UI-04 | `/customers/:ref` | Customer 360; overview, accounts, subscriptions, orders, bills | R02–04,R13 / M2–6 |
| UI-05 | `/accounts` | Selected customer accounts, default marker, type, status; explicit new account review | R02,R04 / M1–3 |
| UI-06 | `/subscriptions` | Scoped parent products with base plan, status, assigned products, account | R12–13 / M6 |
| UI-07 | `/subscriptions/new` | Account, needs, recommendation/configuration, quote, order review | R05–16 / M7–8 |
| UI-08 | `/catalog` | Active/expired filters, catalog version, plans and add-ons, charges and eligibility | R05–07 / M4–5 |
| UI-09 | `/catalog/:ref` | Offering details, effective dates, compatibility and benefits | R05–06 / M4 |
| UI-10 | `/quotes/:ref` | Exact immutable configuration, price components, expiry and trusted order confirmation | R14–17 / M5–8 |
| UI-11 | `/orders` | Scoped order list, status filters, account, date, order ref | R17 / M8 |
| UI-12 | `/orders/:ref` | Header, quote snapshot, line items, fulfilment timeline, blockers, investigation | R17–22 / M8–11 |
| UI-13 | `/billing` | Account selection, finalized invoice list, latest amount and comparison | R23–25 / M12 |
| UI-14 | `/billing/:ref` | Signed invoice lines, evidence and comparison result; no payment actions | R23–25 / M12 |
| UI-15 | `/resources` | Full fictional 15-digit SIM and 10-digit MSISDN identifiers, public refs, availability/read-only status | R18 / M9 |
| UI-16 | `/analytics` | Comparative metrics, scenario breakdown, distributions, data freshness and export | R26–28 / M14 |
The subscription detail is a panel or nested route under UI-06, with read-only historical rate-plan assignments and resource links. No plan-change, cancellation, payment, manual activation, retry or trouble-ticket button in scope. Catalog is seed-managed; no commercial administration CRUD assumed.

M4 mounts UI-08/09 under the existing live workspace as `/poc3/catalog` and `/poc3/catalog/:ref`; the route table above names conceptual screens. Catalog list defaults to currently active/effective offerings and offers an explicit retired/historical filter. A public-ref deep link resolves the exact offering in the selected catalog revision before fetching detail by immutable UUID. Show specification, offering and charge validity as inclusive start and exclusive end (or “Open-ended”), label net INR charges and MONTH versus 30_DAYS, and mark retired or expired definitions as unavailable for new configurations. The screen is read-only: no purchase, quote, service-activation or rate-plan-change action. Product and rate-plan assignment dates, and synthetic service activation dates, belong to later inventory/service screens and must not be inferred from catalog availability.

M5 mounts the deterministic structured needs form and candidate comparison at `/poc3/match`, a saved draft quote read at `/poc3/quotes/:id`, and a static layout preview at `/poc3-quote-preview`. The CSR must select a customer and billing account, choose the gross budget basis, review the server-calculated price breakdown, then explicitly save. The M8 quote screen shows expiry, exact line configuration and price and offers explicit trusted order submission. `/poc3/orders` lists selected-account orders; `/poc3/orders/:id` shows the current ACKNOWLEDGED order, captured items and PENDING task timeline. The browser saves transaction and key in session storage for manual uncertain-outcome recovery. Acknowledgement does not imply activation. Postpaid recurring prices are per month; prepaid prices are per 30 days. M7 task 6 adds the separate `/poc3/advisor` wizard: conversational suggestions require structured CSR confirmation before Core matching; a deterministic path remains directly available. The implemented wizard shows no-match, partial and model-offline states; correction hides old candidates and price review. Its explicit Save creates only a draft quote. See [task 6 verification](P3_M7_TASK_6_VERIFICATION.md) and [integrated verification](P3_M7_TASK_7_VERIFICATION.md). Restoring roaming trip inputs after reopening a run is recorded as a review finding in the [M7 handoff](P3_M7_TASK_8_HANDOFF.md).

## 4. Customer and account workflows
UI-02 uses existing search cap of 10 and hasMore. Empty results offer refine or deliberate new registration; no auto-create. Show masked mobile and reference; explicit selection loads permitted detail. UI-03 uses existing draft version, required fields, field errors and duplicate state. Preserve hard duplicate block and possible duplicate review tied to exact candidate set/version. Show notice: registration creates a default billing account; it does not create a subscription. Confirmation uses trusted route only, with transaction ID and idempotency key. Show successful stored refs only after verified response. Separate account creation is trusted, scope-bound and idempotent; does not silently replace default account.
UI-04 displays customer as root, accounts as financial grouping, subscriptions as parent products and base plan/add-ons as children. Zero subscriptions is valid; show New subscription action. Show each subscription under its assigned account while preserving independent customer ownership. Account summaries show default marker, type and status. Legacy default-account projection must stay unambiguous. No fabricated historical bill for newly registered account. Select account explicitly when more than one eligible choice; scope switch clears dependent results and stale UI. Show pending confirmation banner independently of selection.

## 5. Subscription wizard and advisor
```mermaid
flowchart LR
 A[Select customer/account] --> B[Assess needs]
 B --> C[Manual catalog or rules match or AI advisor]
 C --> D[Review eligible configuration]
 D --> E[Explicit request for quote]
 E --> F[Review exact quote]
 F --> G[Explicit trusted order confirmation]
 G --> H[Order timeline]
 C -->|No match or missing facts| B
 E -->|Stale or invalid| D
```
| Step | Required interaction and validation |
|---|---|
| 1 Scope | Existing customer, active eligible account, context version; select or create account through separate trusted flow |
| 2 Needs | 1–4 lines, stable line keys, type, usage, voice, OTT, roaming, shared data, gross INR budget and basis; distinguish UNKNOWN, explicit no, hard and preferred |
| 3 Match | Three modes: manual catalog browse, deterministic structured questionnaire (`/api/product-matches`), AI conversational (`/api/product-advisories` and answers/recommend). No automatic mode change |
| 4 Compare | Eligible candidates only; highest-ranked, up to two meaningful alternatives; show data, sharing, period, benefits, unmet soft preferences, exact gross charges and evidence. Near matches separately labeled not eligible |
| 5 Quote | Explicit selection invokes `/api/quotes`; render configuration digest-related version, expiry, price components, recurring/30-day and first-period total. Manual override triggers requalification and fresh quote |
| 6 Review and submit | Exact customer/account, each line's parent/base/add-ons, group terms, fees, total and expiry; clear confirmation label; only trusted `/api/product-orders/confirm` |
| 7 Outcome | Acknowledged order reference and task timeline; no active status before fulfilled completion |
AI question panel shows one material question or tightly related group; display extracted requirements for CSR correction. Keep transcript ephemeral; no raw prompts in evaluation data. Status NEEDS_CLARIFICATION, READY_TO_MATCH, RECOMMENDED, NO_MATCH, PARTIAL, INCONCLUSIVE, EXPIRED rendered explicitly. No-match cannot silently relax budget. LIMIT_REACHED means search incomplete, not guaranteed no match. Any correction invalidates old candidates and associated unsubmitted quotes; disable submit until new reviewed quote. Family pool shown once, primary/member fees distinct, separate line cards, no guarantee of per-line quota. Prepaid prices labeled per 30 days, not per calendar month. Use catalog fixture gross prices, not earlier illustrative net examples.
Example: POST-499 499.00 net + 89.82 tax = 588.82 gross monthly; SIM/activation 59.00 gross; first period 647.82. With gross recurring budget 600.00 show eligible; with first-period budget 600.00 show no match for ADV-02. All figures synthetic. No subscription order side effect from advisory or preview.

## 6. Order and fulfilment experience
UI-11 lists DRAFT (if exposed by approved contract), ACKNOWLEDGED, IN_PROGRESS, HELD, FAILED, COMPLETED. No out-of-scope amendment or recovery actions. UI-12 shows immutable quote snapshot, customer/account, separate line items, task state (PENDING/RUNNING/SUCCEEDED/BLOCKED/FAILED/SKIPPED), dependencies and failure evidence. Show root blockers distinctly from downstream waiting tasks. Poll read-only status at proposed 3s while active, stop on terminal/held, unmount or context change; exact cadence M0. Manual refresh available; no automatic task execution from browser. Distinguish simulator state from real network service. Do not promise activation date.
Order investigation offers manual timeline inspection, deterministic diagnosis and agentic diagnosis with same evidence scope. `/api/order-investigations` mode explicit, restart via documented version-bound route. Render EXPLAINED/PARTIAL/INCONCLUSIVE/NO_BLOCKER, confirmed/unverified findings, evidence references, impact and allowlisted next action. When revision changes, discard stale ledger and request restart. No retry/cancel/activate buttons; suggest appropriate support referral only. Historical attempt evidence must not be replaced by live resource availability.

## 7. Billing and analytics experience
UI-13/14 retain latest finalized bill and comparison, selected account and periods, signed delta, explained and unexplained amounts, unresolved component count. NO_INCREASE, LATEST_BILL, PARTIAL (including zero residual), INCONCLUSIVE and EXPLAINED retain P2 semantics. New targeted objectives must display scope; hypothetical comparison is explicitly labeled not an invoice or charge. Old results invalidated on revision mismatch. No payment or billing generation. Deterministic and AI modes share result component but retain mode label.

M12 tasks 7–8 implement the model-free comparison in `/poc3/billing` with category, evidence-gap and recorded-line hypothetical controls. It clears results on selected-account context changes and labels signed amounts, confirmed sources, unresolved evidence and actual mode. The older AI billing investigation remains in the separate PoC 2 CRM agent workspace; the proposed shared result component is a documented design deviation awaiting owner review. See [M12 handoff](P3_M12_TASKS_7_8_HANDOFF.md).
UI-16 uses measured records only (or visibly labeled demo fixtures). Filter workflow, execution mode, scenario, run batch, model/catalog version, date and outcome. Summary cards show n, correct/eligible, safety violations, median/p95 processing time, human AHT separately, navigation, costs, partial/inconclusive counts. Drill-down contains sanitized trace IDs, per-scenario results, reasons, fixture versions and missing measurements; CSV/JSON export of filtered aggregate and sanitized row data. No raw prompts, customer identities or secrets. Do not rank modes by latency alone; show quality and sample size beside speed. See [evaluation framework](POC3_EVALUATION_FRAMEWORK.md).

## 8. Shared UI state and failure handling
| Situation | Required UI behavior |
|---|---|
| Initial load / pending | Skeleton or explicit progress, prevent duplicate submits; keep prior data visibly stale if retained |
| Empty collection | Meaningful empty explanation and permitted next action |
| Validation/qualification error | Inline field errors, summary, focus first error; preserve inputs |
| 401 session expiry | Re-establish session; no automatic replay; clear context |
| 403/404 foreign or unknown | Generic safe error; never reveal existence |
| 409 stale context/catalog/quote/order revision | Clear invalid dependent state; reselect/requote/restart |
| 503 model unavailable | Offer explicit manual/rules fallback; mode label changes only on CSR choice |
| 503 CRM/DB unavailable | Show service-specific message and correlation ID; no fake records |
| 504 uncertain order/customer confirmation | Preserve original transaction ID, key, reviewed version and reference in session storage; check status then explicit same-key retry in owning session only |
| Lost original session | Preserve recovery reference; prevent replay; safe handoff policy pending M0; do not silently unlock by discarding uncertainty |
Use AbortController for superseded reads plus server contextVersion/runVersion checks before rendering. Aborting client fetch does not cancel a submitted business transaction. State ownership: server context authoritative, component-local unsaved input, derived display from DTO; no duplicate authoritative customer/product cache. Persist only approved recovery identifiers, never credentials/raw transcript. On refresh rebuild workspace from authorized data; advisory may expire and restart. Maintain explicit handling for pending confirmation across screen changes; existing workspace-lock defect is a review item, not resolved by this design.

## 9. Reusable component implementation
Proposed `src/layout/`, `features/{customers,accounts,subscriptions,catalog,quotes,orders,billing,resources,evaluation}`, `components/`, `context/`, `services/`, `types/`, `theme/`; preserve existing files and avoid cosmetic relocation. Components: AppShell, ContextBar, ScopePicker, StatusLabel, DataTable, EmptyState, ErrorState, MoneyBreakdown, ProductTree, NeedsForm, CandidateCard, EvidencePanel, TaskTimeline, QuoteReview, TrustedConfirmDialog, RecoveryBanner, ModeSelector, MetricCard and AccessibleDrawer. Each has typed DTO props and deterministic rendering; AI free text cannot create HTML or actions. Use actual text labels, semantic headings, visible focus, tab order, dialog focus trap/return, keyboard submit and Shift+Enter chat newline; announce asynchronous status via appropriate live region. Test zoom, 390px, desktop, overflow, long names, error focus and contrast against existing approved palette.

## 10. Delivery and verification gates
M0 approve screen register, wireframes, palette source, mode definitions, exact gateway routes and recovery UX. M2/M3 static shell and contract mocks first, then one API-connected customer slice. M4–M7 catalog/quote/advisory; M8–M11 order/resource/timeline; M12 billing; M14 analytics. At each slice: static review, component tests, integration against real API, browser keyboard/responsive/failure evidence, regression and owner review. Use [test scenarios](POC3_TEST_SCENARIOS.md). Mock state is not end-to-end evidence. No dependencies, UI redesign or source changes authorized by this document.

### M6 implemented read slice

Live Customer 360 groups subscription parents under each billing account and offers an explicit account selection. `/poc3/subscriptions` reads only the selected account; detail shows active and terminated base-plan assignments, add-ons, effective dates in IST, catalog revision and stored agreed prices. A scope switch clears the previous result. An empty account shows an empty state. This is a read-only operational inventory screen; resource links and new-subscription action follow later milestones.

### M14 UI-16 implementation — 16 December 2026

`/poc3/analytics` now uses the existing live shell and Ink Wash tokens. It needs an active demo session, without a customer selection. Imported batch provenance and source freshness precede workflow/mode/scenario/outcome/model/catalog/date filters. Cards and a scrollable comparison table show denominators, provisional billing AI quality, known/unknown safety, fallback and partial/inconclusive counts beside latency. A five-bin distribution includes failed outcomes. Human handling time, navigation, costs and ROI remain explicitly unavailable. Zero-result and metadata-only batches show unavailable quality/latency/safety, without fabricated measurements.

Trial pagination, sanitized event detail with keyboard focus/return, and complete filtered CSV/JSON downloads are implemented. Abort and selection-key guards prevent stale detail, summary or download publication. Session expiry clears results; archive errors have retry. Existing theme and mobile navigation are retained; wide evidence tables scroll within their card at 390px. Headless desktop/narrow, keyboard, empty/error/expired-session, stale-selection and download evidence is in [M14 verification](P3_M14_VERIFICATION.md). This is author verification; independent human review and actual CSR usability trials remain pending.

### Customer workspace tabs and New subscription — proposed before M15

The owner requested a design for customer-level Overview/Accounts/Subscriptions/Orders/Billing tabs and a discoverable New subscription entry point. [Customer workspace design](P3_CUSTOMER_WORKSPACE_DESIGN.md) defines shared account scope, accessible nested navigation with compatible legacy URLs, reuse of existing commercial/advisor/quote/order components, pending-confirmation recovery, responsive layouts and acceptance cases CWS-01–14. The owner accepted the tab/journey layout and subsequently requested glassmorphism with deep green, light yellow and light green. Its [interactive static preview](design/customer-workspace-preview.html) now uses that approved direction through an isolated theme stylesheet and fictional examples. Functional integration remains pending; application behavior above remains the implemented baseline until separately authorized UI implementation. No new database/API capability is assumed and M15 has not started.


### Customer workspace enhancement tasks 1–3 implemented — 16 December 2026

The owner-approved customer frame now uses deep green/light yellow/light green glass, a verified customer header, shared account selector and accessible Overview/Accounts/Subscriptions/Orders/Billing tabs. Canonical nested client routes and legacy URLs are supported; direct-link account intent requires verified explicit selection. Domain list/detail components are reused, with account pagination, stale-result clearing and guarded unsaved navigation/Back. The obsolete Overview order placeholders were removed. Scope is customer workspace only; global tools and the original CRM retain their existing theme. [Tasks 1–3 verification](P3_CUSTOMER_WORKSPACE_TASKS_1_3_VERIFICATION.md) records the delivered behavior. New subscription entry/journey remains tasks 4–5, followed by full task-6 acceptance; neither M15 nor live evaluation setup is included.


### Shared live PoC 3 glass theme — coverage clarification

The owner questioned the initial customer-only theme scope. All live PoC 3 pages now share the approved deep green/light yellow/light green glass shell: home, customer search and registration, customer tabs, catalog, matching, Product Advisor, resources and analytics. `p3-glass-theme` is applied consistently at the live workspace root. Historical Ink Wash implementation descriptions above remain historical; the separate original CRM at `/` and standalone static preview artifacts are outside this live shell. See [global page screenshots and verification](P3_CUSTOMER_WORKSPACE_TASKS_1_3_VERIFICATION.md#theme-coverage-follow-up). This presentation extension does not implement functional tasks 4–6 or start M15.

### Contextual assistance Task 1 design — 17 December 2026

[Design](P3_CONTEXTUAL_ASSISTANCE_DESIGN.md) and [isolated preview](design/contextual-assistance-preview.html) propose inline scope clarification, complete needs review and typed invoice/product/billing/order results using the approved glass palette. Static synthetic preview only, no CRM connection. Desktop/390px keyboard and scenario checks are recorded separately from future integration tests. The layout is ready for owner review; live UI integration remains tasks 3–11 and is not authorized by tasks 1–2. Voice is parked.

### Contextual assistance tasks 3–5 live shell — 17 December 2026

The approved implementation instruction integrates [the contextual panel](../../chatbot-ui/src/ContextualAssistant.tsx) into the shared live green-glass workspace. Inline scope choices, retained request, errors/progress, original-read recovery, explicit Stop and the existing customer composer are present. “Scope preparation complete” does not imply an invoice/product question was answered. Terminal results are gated by authoritative workspace verification before display. Needs review and domain result integration remain their later tasks. [Actual screenshots and verification](P3_CONTEXTUAL_ASSISTANCE_TASKS_3_5_VERIFICATION.md).

### Contextual task 6 customer workflow — 17 December 2026

Registration readiness follow-up (20 December 2026): retain the submitted request during a bounded model wait and display **AI model is loading** progress. If preparation remains pending, offer **Retry AI registration preparation** only before a draft save starts, alongside the existing manual review entry. Final draft review and explicit confirmation remain unchanged. Processing references remain stable while polling. [Verification and owner retest](P3_REGISTRATION_READINESS_VERIFICATION.md).

SNAG-003 follow-up (19 December 2026): verified customer-detail cards include **Open Customer 360**, opening the same verified customer/account through the existing guarded Overview route. The assistant remains mounted and its unchanged-scope conversation is retained. Fresh workspace checks reject stale cards. [Verification and owner retest](P3_CUSTOMER_360_LINK_VERIFICATION.md).

SNAG-008 follow-up (20 December 2026, owner-authorized): changing the workspace customer/account outside the active assistant workflow clears the active composer, invalidates old assistance and retains the latest request separately with its original customer name/reference and account reference. **Reuse previous request** copies it only into an empty composer; the CSR must review names/needs and explicitly Ask again. Dismiss removes the retained copy. Same-context tab navigation preserves the composer; session loss clears both copies. Existing inline scope-selection continuations keep their original objective. [Verification and owner retest](P3_CONTEXTUAL_PROMPT_CONTEXT_VERIFICATION.md).

Owner-approved presentation update (20 December 2026): the live panel is now labeled **AI Assistance** and lives in a right-side sliding pane across PoC 3 screens. The legacy search/registration assistant disclosure is hidden/inert in PoC 3; its implementation and original CRM APIs remain. The pane opens initially on desktop widths of at least 1000px; smaller layouts start collapsed. At widths of at least 1400px it reserves workspace space; smaller widths use an overlay. Hide/Escape returns focus to the right-edge launcher. Hidden contents are inert, while the mounted conversation/composer and existing pending confirmation recovery remain intact. Voice capture and uninserted transcript review stop on hide; typed text remains. No business action is triggered by opening/closing. Shared Cobalt & Navy tokens, reduced-motion support and stacked inline registration forms apply. [Verification and owner retest](P3_AI_ASSISTANCE_DRAWER_VERIFICATION.md).

The common panel now displays actual customer profile/account/subscription data, including assigned product history. A typed draft result hosts the same existing LiveRegistration form/validation/duplicate-review/trusted confirmation/recovery handlers inline. It is mounted once, preserving edits and pending keys through workspace/run invalidation. Successful authoritative confirmation clears its completed prompt. New customer tasks explicitly resolve active-draft conflicts; ordinary yes/confirm does not execute a write. [Screenshots and verification](P3_CONTEXTUAL_ASSISTANCE_TASK_6_VERIFICATION.md). Product and billing answers remain later tasks.


## Contextual assistance tasks 7–8 — 17 December 2026

Product readiness correction (21 December 2026): a cold model shows generic request-loading progress in the AI Assistance pane. If preparation remains incomplete, a plain-language loading card retains the complete explicit needs form, offers **Retry AI product preparation** and keeps structured confirmation separate. Budget-ceiling phrases retain their amount; tax-inclusive gross basis and minimum-data meaning require the existing review checkbox. No automatic matching or quote/order follows preparation. [Verification](P3_PRODUCT_READINESS_VERIFICATION.md).

Owner follow-up (20 December 2026): the Overview “AI when you need it / Open CRM agent” promotional card is removed. Overview content uses the available width without an empty side column; the shared right-side AI Assistance pane remains available.

The common panel now renders invoice reference/period/signed lines, catalog definitions and a prefilled full needs review. One explicit Confirm needs and find plans action handles validation/matching inline; results show both gross price bases, catalog revision, verified benefits and unmet preferences. The form collapses after results and reopens for changes. Existing green/yellow glass tokens, guards and typed safe rendering are retained.

[Verification and limits](P3_CONTEXTUAL_ASSISTANCE_TASKS_7_8_VERIFICATION.md) · [CA-CONTRACT-4](contextual-assistance-v4.openapi.json).


## Contextual assistance tasks 9–10 — 17 December 2026

Common-panel cards now show paired invoice references, signed reconciliation, current disputed-category lines, gaps and explicitly labelled hypothetical arithmetic; provisional legacy AI remains visible. Orders show actual status/version, task dependencies and verified/unverified historical fallout with support suggestions. Multiple/unknown/foreign orders require safe offered choices or no-match. Original business confirmation/recovery guards and approved shared glass theme are preserved. Subscription-entry journeys remain queued as SUB-ENTRY-01/02.

[Verification and limits](P3_CONTEXTUAL_ASSISTANCE_TASKS_9_10_VERIFICATION.md) · [CA-CONTRACT-5](contextual-assistance-v5.openapi.json).


## Contextual assistance tasks 11–14 — 17 December 2026

The common panel retains original/active objectives and separate step progress, scoped references and complete needs review. Side reads preserve pending needs without falsely completing them. Topic/history choices reread sources; old actions are not replayed. The disabled state pauses the composer with existing CRM/recovery available, and the approved glass theme is retained. Linked snapshots are not an atomic cross-domain transaction.

[Verification/handoff and limits](P3_CONTEXTUAL_ASSISTANCE_TASKS_11_14_VERIFICATION.md) · [Trial/review protocol](P3_CONTEXTUAL_ASSISTANCE_RELEASE_PROTOCOL.md) · [CA-CONTRACT-6](contextual-assistance-v6.openapi.json).


### Customer workspace tasks 4–6 / subscription entries — 17 December 2026

The owner subsequently authorized and locally delivered SUB-ENTRY-01/02. Subscriptions header/empty-state actions and Contextual Assistance recommended candidates open `/poc3/customers/:customerRef/subscriptions/new` (legacy `/poc3/subscriptions/new`), reusing manual/Advisor needs, Core price/qualification, explicit quote save and exact reviewed trusted order confirmation. Only advisory/context/candidate references cross the contextual handoff; current session/version/price are rechecked. Original transaction recovery is shell-visible across tabs/reload. Read-only order polling stops on terminal/held/error/scope change, and completed orders link to a fresh same-account inventory read with a separate read retry. No optimistic activation, guessed inventory link, new subscription-selection API, model write tool or automatic replay. [Verification](P3_CUSTOMER_WORKSPACE_TASKS_4_6_VERIFICATION.md) supersedes earlier pending-entry notes. Independent human review/owner acceptance and M15 remain separate.

## Experimental dictation in contextual composer

29December2026: owner requested replacing separate Start/Stop buttons with a clickable microphone inside the AI Assistance textbox. The microphone sits in the reserved lower-right area, changes to a red Stop icon while recording, and exposes state-specific accessible names/tooltips. Cancellation, timer and editable transcript review remain below; Ask is separate. Cobalt & Navy styling and desktop/narrow layout are retained. No speech output or continuous-listening feature is added. [Verification](../voice/VOICE_MICROPHONE_VERIFICATION.md).

Owner-authorized17December2026. [Voice design](../voice/VOICE_INPUT_DESIGN.md) adds the approved green/yellow glass voice panel inside Contextual Assistance. Start→permission→recording/timer→Stop/local transcription→editable review→explicit Use/Append/Replace→existing Ask. No automatic send; keyboard remains editable, with clear errors and retained typed text. Scope/navigation/session cancellation discards pending voice data. Final insertion verifies current workspace version. Buttons have text labels, keyboard focus and live status; no autoplay/listening. Runtime voice is default disabled and labelled experimental English/local; never show false quality acceptance. [Screenshots/verification](../voice/VOICE_INPUT_VERIFICATION.md).


## Current presentation — owner-approved Cobalt & Navy

17December2026: owner approved the Cobalt & Navy sample and authorized applying it across every live PoC 3 screen. This supersedes earlier green/yellow glass instructions for live presentation. Navy header/sidebar and headings, cobalt primary actions/selected navigation, neutral light-gray canvas, opaque white cards and fields, cyan contextual/voice accents, semantic success/warning/error colors. Existing routes, forms, scope guards, subscription/order flow and explicit voice review remain unchanged. The scoped theme bridges shared legacy domain tokens and preserves responsive/focus/reduced-transparency behavior. Original CRM and historical previews keep their existing independent theme. [Palette/design](P3_CUSTOMER_WORKSPACE_DESIGN.md#current-owner-approved-cobalt--navy-direction), [author verification](P3_COBALT_THEME_VERIFICATION.md).

## SNAG-007 catalog and active request correction — 23 December 2026

AI Assistance now presents the latest active request as the primary request bubble; a different immutable initial request is retained in a collapsed, clearly historical disclosure. General catalog queries leave a pending customer/objective clarification without selecting a customer or changing a session draft/advisory/quote. The existing catalog card now uses readable definition labels for family line count, shared group GB, component role and OTT, plus published net charges/periods/tax rates. Group/primary/member context avoids implying each line gets the entire shared pool or that the complete offer is free because a component has zero/no direct charge. Shared Cobalt & Navy styles remain. [Verification and retest](P3_CATALOG_LOOKUP_VERIFICATION.md).
