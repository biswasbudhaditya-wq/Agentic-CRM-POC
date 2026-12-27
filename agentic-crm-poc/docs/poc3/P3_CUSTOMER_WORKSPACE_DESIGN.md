# Customer workspace tabs and new subscription — design proposal

**Revision:** 5 · 17 December 2026. **Status:** owner approved the Cobalt & Navy sample and explicitly authorized implementation. This supersedes the earlier green/yellow glass appearance across every live PoC 3 page. Customer tabs, account scope and subscription/quote/order journey behavior remain as implemented. Earlier static green previews below are historical design assets. [Cobalt implementation verification](P3_COBALT_THEME_VERIFICATION.md). Independent review and M15 remain separate.

## 1. Intended outcome and design assets

After selecting a customer, the CSR works in one Customer 360 workspace with **Overview, Accounts, Subscriptions, Orders and Billing** tabs. A shared, explicit account selection applies to subscriptions, orders and billing. A visible **New subscription** action starts the existing matching/advisory → quotation → trusted order → fulfilment journey.

Review the [interactive HTML design preview](design/customer-workspace-preview.html), [desktop layout](design/customer-workspace-desktop.png), [390px layout](design/customer-workspace-390px.png) and [quote review layout](design/customer-workspace-quote-review.png). These are fictional, static design examples, not live CRM records or test evidence of backend integration. The HTML uses a local [customer-workspace-theme.css](design/customer-workspace-theme.css) with the owner-approved green/yellow glass direction. Its color tokens are isolated from the currently running application; no dependency or external asset is used. Its example-state selector sits outside the proposed product experience and lets the owner inspect existing, empty, acknowledged, held, completed and unverified examples. Prototype inputs use one fixed illustrative postpaid need; live implementation reuses the existing validated forms, budgets, line/group options and prices.

This design extends UI-04–07 and presents UI-10–14 within the customer workspace, tracing to P3-R02–04, R08–17, R21–25 and R30. It retains all five ADRs. It is a UI organization and entry-point change using existing APIs. No new subscription-write endpoint, all-account aggregation, subscription-to-invoice attribution, model capability, migration or automatic activation is proposed.

## 2. Verified baseline

| Verified source | Current behavior / implication |
|---|---|
| `chatbot-ui/src/TraditionalCrmLive.tsx:184`, `:516`, `:546` | Separate sidebar destinations and conditional page rendering; customer/account context already shared by the shell. Reuse these selection handlers. |
| `TraditionalCrmLive.tsx:607` | Customer 360 still contains old “Orders … later milestone” and incomplete summary placeholders although Orders is implemented. Replace those placeholders with truthful navigation in the redesigned Overview. |
| `SubscriptionBrowser.tsx:13` | Selected-account read list/detail and empty state; no New subscription action. Reuse its scoped reads and pagination. |
| `CommercialWorkspace.tsx:30`, `AdvisorWizard.tsx:16`, `OrderWorkspace.tsx:15` | Existing needs/matching, AI-assisted needs confirmation, quote review, explicit trusted confirmation and order inquiry are available. |
| `workspaceApi.ts:4`, `ai-agent/agent/sessions.py:57` | Server context contains customer/account, active quote/advisory/order and context version. Subscription selection is currently null; opening inventory detail must not invent a new server selection kind. |
| `ai-agent/agent/main.py:918` | Selecting an account revokes current order-review authorization and clears quote/advisory/order/diagnosis context. A tab click must never reselect the unchanged account. |
| `orderApi.ts:7`, `subscriptionApi.ts` | Current order DTO does not expose a verified list of created subscription IDs; subscription DTO does not expose verified SIM/MSISDN fields. Use “View account subscriptions” after completion, without guessing links or values. |
| `docs/poc3/POC3_UI_DESIGN.md:58`, `POC3_ORDER_LIFECYCLE.md:60` | New subscription action is already described; inventory activation belongs to successful deterministic order completion. |

## 3. Information architecture and layout

```text
POC TELECOM CRM                                        CSR demo session
─────────────────────────────────────────────────────────────────────────
Overview      Customers / CRM-000031 / Subscriptions
Customers     ┌─────────────────────────────────────────────────────────┐
Catalog       │ Ananya Sen · CRM-000031 · Active       Change customer  │
Resources     │ Selected account [BA-000031 · Postpaid · Active      v] │
Analytics     └─────────────────────────────────────────────────────────┘
              [ Persistent pending-confirmation recovery, when needed ]
Plan tools
Match plans   Overview | Accounts | Subscriptions | Orders | Billing
Product       ───────────────────────────────────────────────────────────
Advisor       Subscriptions                         [+ New subscription]
              ┌──────────────────────────────┐ ┌────────────────────────┐
              │ SUB-000031 · ACTIVE          │ │ Adding a line          │
              │ POST-499 · 75 GB             │ │ Needs → plan → quote   │
              │ INR 588.82 gross / month     │ │ → order → fulfilment   │
              │ View assigned products      │ │                        │
              └──────────────────────────────┘ └────────────────────────┘
```

Accounts, Subscriptions, Orders and Billing move from the sidebar into Customer 360. Global Overview, Customers/search/registration, Catalog, Resources and Analytics remain in the sidebar. Match plans and Product Advisor remain available as existing plan tools and also become choices within New subscription. Preserve the original CRM agent entry point.

A single persistent customer identity header replaces repeated customer cards within each tab. It displays verified name, public customer reference and status. Contact/address detail belongs in Overview. The shared account selector shows public account reference, type, status and default marker. Selected account is distinct from the customer's default account; changing selection does not change the default.

Tab labels have no unverified total badges. Where pagination is incomplete, say “20 shown” or “20+ shown”, not “20 total”. Preserve public-reference display conventions and existing data masking behavior; this change does not alter identity/customer data exposure.

## 4. Shared customer/account behavior

| Event | Required behavior |
|---|---|
| Customer selected from permitted search results | Open Overview. Reuse the server's verified selection and account list. |
| No account selected | Show “Choose a billing account” in scoped tabs; keep Accounts accessible. Do not silently choose among multiple accounts. |
| Switch tab | Preserve customer/account and context version; change the active view only. Do not POST workspace selection for the same account. |
| Select account in header or Accounts | Use the existing server account-selection operation once with the current context version; publish the new header/data only after verified success. |
| Account changes while detail is open | Clear subscription/order/invoice detail and stale results; return to that tab's list for the newly selected account. |
| Unsaved needs/selection exist | Show “Stay here” or “Discard unsaved changes and continue” before leaving or changing scope. Cancellation retains both form and prior scope. |
| Saved quote exists | Offer Resume quote review. Warn that needs/mode/account correction requires fresh validated review. Leaving the view does not delete a durable quote. Never restore an old quote as submit-ready after server scope invalidation. |
| Customer changes | Use permitted customer search/selection; clear old account/detail/results. Do not keep old-customer forms or quotes active. |
| Session unavailable/expired | Clear displayed record data and disable mutations. Preserve only the existing recovery references according to session-ownership rules. |

Accounts lists every loaded billing account for the customer, irrespective of which account is selected. Overview remains customer-level. Subscriptions, Orders and Billing each use exactly one selected account in this increment. There is no implicit “All accounts” scope or billing-snapshot-to-current-subscription join.

Account loading preserves existing cursor pagination. The selector needs an explicit “Load more accounts” affordance if the available account page is incomplete; do not assume the first page is exhaustive. Inactive accounts may be inspected through existing reads but cannot start a new subscription order. The existing Core services remain authoritative for customer/account eligibility and all writes. Current `allowedActions` exposes selection/read capabilities only; do not invent a CREATE_SUBSCRIPTION permission from that list.

## 5. Tab contents

| Tab | Primary content and actions |
|---|---|
| Overview | Verified customer/contact/address/status and default-account facts. Account summary with truthful shown counts, plus links to scoped tabs. Remove obsolete “Orders later milestone” text. Avoid new aggregate queries solely for decorative cards. |
| Accounts | Existing list, default/type/status, selection and pagination. Existing New account review/confirmation/recovery stays available. “Use this account” updates the shared selector and leaves Accounts open. |
| Subscriptions | Selected-account operational inventory, parent reference/status/base plan, effective dates and assigned-product/agreed-price detail. New subscription appears in the header and empty state. Show a known pending order's status/link when available; no claim that a recent page lists every pending order. |
| Orders | Existing selected-account list/detail, captured quote/configuration, task timeline, attempts/fallout and read-only rules/AI investigation. ACKNOWLEDGED/IN_PROGRESS/HELD/FAILED remain distinct from active subscription. |
| Billing | Existing finalized invoice list/detail, latest finalized bill and rules objectives with signed reconciliation/evidence. Preserve the existing legacy AI entry point and its documented limits; no new shared AI billing integration is included. |

Subscription detail remains locally selected and fetched through the existing customer/account-scoped read. Order and invoice details remain within their respective tab, with a visible Back to list action. Browser route identifiers never authorize reading a record. No plan change, cancellation, payment, manual activation or business retry action is added.

## 6. New subscription journey

### Entry and preconditions

Show **+ New subscription** in Subscriptions for both populated and empty lists. With no account selected, the entry opens account choice first. With an account selected, prefill that verified scope visibly. Require an active demo session, verified active customer/account, and no unresolved confirmation that would make another write unsafe. Explain a disabled action inline. Existing backend validation is always authoritative.

If a current saved quote exists for the same still-valid scope, show a Resume quote review shortcut. Starting a separate configuration must deliberately replace the current review context through existing behavior; it must not silently submit the old quote. A pending known order does not automatically prevent a legitimate additional line, but its state is visible so the CSR can avoid accidental duplication. An uncertain submission requires original-transaction recovery first.

### Steps

| Step | Layout and behavior | Result |
|---|---|---|
| **1. Account and needs** | Show customer/account/type. Offer Match plans (structured deterministic form) and Product Advisor (existing conversational suggestion followed by structured confirmation). Retain current 1–4 line, sharing, usage, roaming, OTT, gross-budget/basis and hard/preferred inputs. Derive monthly versus 30-day period from account type. | Confirmed needs; no quote/order/inventory write. |
| **2. Plan and quote** | Reuse Core-qualified candidates and price components. Show eligible plan/base/add-ons, actual period, recurring gross, one-time gross and first-period gross. No-match/partial/clarification/limit/model-offline states remain explicit. “Save reviewed draft quote” is a deliberate action. | Saved immutable expiring quote; no submitted order. |
| **3. Review and confirm** | Show exact customer/account, quote reference/version/expiry, all lines/group terms and charges. Explicit reviewed acknowledgment and “Confirm order”. Keep existing transaction/key/version and trusted-handler safeguards. | Verified acknowledged order, or an explicit uncertain/rejected result. |
| **4. Order progress** | Open Orders automatically only after a verified order result, keeping customer/account. Show returned public order reference and actual task states. Browser navigation never runs fulfilment. | ACKNOWLEDGED/IN_PROGRESS/HELD/FAILED/COMPLETED according to Core. |
| **5. View subscription** | On verified COMPLETED, offer “View account subscriptions”; re-read the scoped inventory. Show the assigned subscription public reference and products only after they appear in Core. | Operational subscription after successful atomic activation. |

An existing quote expired/stale/invalidated by needs or scope changes cannot be submitted. Return to current needs/configuration and explicitly obtain a fresh quote. Reusing an unchanged still-current server-authorized quote is different from replaying an uncertain submitted order: preserve the original key/transaction and exact saved body for recovery.

Example pricing in the preview is the existing synthetic POST-499 fixture: INR 499.00 net + 89.82 tax = 588.82 gross/month; one-time activation 59.00 gross; first period 647.82. It meets a 600.00 **recurring** budget and exceeds a 600.00 **first-period** budget. Live candidate/pricing arithmetic is never implemented in the UI prototype or duplicated in the application UI.

### Required empty and exceptional states

| State | Visible treatment |
|---|---|
| Empty subscription list | “No subscriptions for this account”, brief order-driven creation explanation and New subscription action. |
| Known acknowledged/in-progress order | “Activation pending” plus View order progress. Do not insert an ACTIVE subscription placeholder. |
| Order held/failed | Explain recorded blocker/failure; link to existing order evidence/diagnosis. Do not offer unsupported retry/activation. |
| Order complete but inventory unavailable | Keep verified completion separate from the failed subscription read. Offer read refresh; do not fabricate a subscription reference or repeat the order. |
| Ollama unavailable | Existing explicit structured matching/manual fallback remains available. Do not silently change the chosen mode or claim AI success. |
| No finalized invoices | Honest Billing empty state. A new account/subscription does not imply a generated bill. |
| API error or stale context | Show existing error/reference and retry/reload behavior; remove old-scope records and stale submission options. |

## 7. Routes and backward compatibility

Proposed client routes add customer nesting; existing HTTP APIs and legacy frontend URLs remain supported.

| Canonical client route | Tab/view | Existing URL kept as validated compatibility entry |
|---|---|---|
| `/poc3/customers/:customerRef` | Overview | Existing Customer 360 route |
| `/poc3/customers/:customerRef/accounts` | Accounts | `/poc3/accounts` |
| `/poc3/customers/:customerRef/subscriptions` | Subscriptions | `/poc3/subscriptions` |
| `/poc3/customers/:customerRef/subscriptions/:id` | Subscription detail | Existing in-panel detail remains supported |
| `/poc3/customers/:customerRef/subscriptions/new` | New subscription journey | `/poc3/match`, `/poc3/advisor` continue to work |
| `/poc3/customers/:customerRef/quotes/:id` | Subscriptions / quote review | `/poc3/quotes/:id` |
| `/poc3/customers/:customerRef/orders` and `.../orders/:id` | Orders / order detail | `/poc3/orders`, `/poc3/orders/:id` |
| `/poc3/customers/:customerRef/billing` and `.../billing/:id` | Billing / invoice detail | `/poc3/billing`, `/poc3/billing/:id` |

Route IDs keep their existing immutable-ID meaning; display public references. Parse `/subscriptions/new` before a generic `:id` detail route. Optional `?account=BA-...` records only account intent, never authority. On refresh/deep link, first load the existing session workspace. A matching verified customer/account may be reused without reselection. A different customer requires permitted search/selection; a different account requires validated choice/confirmation before the existing selection operation. Foreign/missing records fail safely. Never create a session-specific selection solely from a public reference in a URL.

History/Back restores the intended tab/detail only after scope validation. Back to a different account must not expose old results or bypass unsaved-change guards. Never put needs, prompts, credentials, idempotency keys or recovery transaction data into URL query strings. Preserve current original-session recovery storage; no auto-replay or new owner recovery privilege.

## 8. State, components and implementation boundaries

Proposed small components:

- `CustomerWorkspace` composes the existing identity/context header and active domain panel.
- `CustomerTabs` maps URL/view to selected tab with accessible keyboard navigation.
- `AccountScopePicker` uses loaded/paginated permitted accounts and the existing versioned selection handler.
- `NewSubscriptionJourney` presents the existing commercial/advisor/quote/order components inside the customer frame; it does not duplicate pricing or orchestration.
- A shell-level order recovery banner reads the existing pending-order reference and remains visible across tabs.

Keep the server's workspace as selection authority. Treat per-tab filters, pagination and local detail IDs as UI state keyed by customer/account. Retain unsaved needs in memory across harmless tab changes only if the owner opts to keep them; the initial proposed behavior is explicit Stay/Discard guarding. Backend ledger objects and persisted quotes are not deleted by leaving a view. Session expiry clears sensitive in-memory caches. Do not add a server `SUBSCRIPTION` workspace-selection write: current contract intentionally lacks it.

Reuse existing `LiveAccounts`, `SubscriptionBrowser`, `CommercialWorkspace`, `AdvisorWizard`, `OrderWorkspace`, `BillingInvoiceWorkspace` and `BillingAnalysisPanel`. A limited extraction of currently inline customer/account components may be needed; avoid unrelated reorganization. Route parsing/history and recovery composition are the main engineering changes. An API/schema change, if discovered necessary during implementation, must be presented separately rather than silently assumed.

Read state uses an AbortController and customer/account/context-version identity. Only publish results matching the current identity and view request. Do not allow tab navigation to cancel or lose a committed-but-unverified submission reference. Tab switching does not authorize another confirmation, refresh a quote's expiry or reset transaction keys. Preserve existing prohibition on cross-session replay and the separately deferred legacy session-lock finding.

## 9. Responsive and accessible behavior

Use the current owner-approved Cobalt & Navy palette below, retaining the customer shell and functional layout. Desktop: compact persistent header, tab strip and main list/detail; an optional secondary explanation card can occupy the right column. Below 700px, stack header/account controls and cards; use the existing menu drawer. Tab strip scrolls within itself, without whole-page horizontal overflow. Long public references wrap or remain in a scrollable labeled region. Keep the selected tab visible when changing view; do not cover confirmation/recovery controls with a sticky overlay.

### Current owner-approved Cobalt & Navy direction

Owner decision: “I approve cobalt & navy, implement now.” Applies across live home, search/registration, Customer 360 and its tabs, catalog, matching, Product Advisor, quotes, orders, resources, billing, analytics, contextual assistance and voice review. It is a presentation change using the existing structure and APIs.

| Role | Token / treatment |
|---|---|
| Navigation and headings | Navy `#0F172A`; solid header/sidebar, navy headings. |
| Primary action / selected state | Cobalt `#2563EB`, hover `#1D4ED8`; white text for primary buttons and selected navigation. |
| Working canvas and cards | `#F6F8FC` canvas, opaque `#FFFFFF` cards/forms, `#DBE3EE` separators. No ambient green/yellow gradients or card blur. |
| Body / secondary text | `#172033` / `#596579`; input boundaries `#8594AA`. |
| Assistance accent | Cyan `#0891B2`, readable cyan text `#0E7490`, restrained `#ECFEFF` supporting background. |
| Selection highlight | `#EFF6FF` soft blue; selected tabs also retain a cobalt underline. |
| Meaningful status | Green success/active, amber warnings/recovery, red errors; never decorative yellow or green across the page. |

Keep spacing, responsive layout, explicit controls and status labels. Use clean system typography for live hero/assistance headings and modest12pxcard corners/shadows. Reuse scoped semantic variables rather than recoloring each domain independently. The existing `.p3-glass-theme` marker remains for compatibility; `.p3-cobalt-theme` identifies the current live presentation. Opaque surfaces also apply under reduced-transparency preferences. Original CRM and historical previews retain their separate styles.

### Owner-approved glassmorphism direction

**Historical, superseded for live screens:** the following records the16December green/yellow prototype. Its static preview assets are preserved; do not reapply it to the current live UI.

| Role | Color / treatment |
|---|---|
| Deep green | `#143D2E`, with `#0C2C21` shading, for navigation, headings, primary actions and focus |
| Light green | `#DCEFCF` for the ambient canvas, active status badges and supporting surfaces |
| Light yellow | `#FFF2B3` for the selected tab, soft highlights and confirmation/support panels |
| Body / secondary text | `#203E30` / `#4D6554`; retain dark readable text over glass |
| Canvas / white | `#F4F8EB` / `#FFFFFF`; translucent card surfaces with bright edges |

Cards use a 66%-white glass surface, 20px backdrop blur, a subtle inset highlight, 13–15px corners and soft green shadows. The header/sidebar use deep green glass with light green or yellow text; primary buttons stay opaque deep green for legibility. Light yellow is a background/accent, not pale text on a light surface. Inputs remain sufficiently opaque, and native option menus use a solid canvas. Use static light-green/yellow gradients behind panels so the frosted treatment is visible without moving or distracting backgrounds.

Provide opaque canvas surfaces when backdrop blur is unavailable or reduced transparency is requested. Keep state labels, selected-tab underline, keyboard focus and disabled-state explanation; transparency/color alone must not convey state. Preview checks cover token contrast pairs, blur support and 390px layout; they are not a complete application accessibility audit. Following the owner’s theme-coverage clarification, every live PoC 3 screen uses this shared glass theme, including global home/search/registration/catalog/matching/Advisor/resources/analytics. The separate original CRM and historical static previews remain outside the live PoC 3 shell.

Use one `tablist`, tab buttons with `aria-selected`, roving tabindex and labeled panels. Left/Right/Home/End move focus; Enter/Space activates (manual activation, so arrow keys alone do not initiate reads). Pointer selection and keyboard activation keep roving focus aligned. On wizard step changes, focus the step heading; on cancel/return, restore focus to the originating New subscription action. Native dialog or an equivalent focus-trapped dialog handles Stay/Discard; Escape stays. Announce scope loading/errors/verified outcomes without claiming unseen success. Preserve the shell's session and original CRM access behaviors.

## 10. Implementation work packages and acceptance

| Package | Reviewable result |
|---|---|
| 1. Customer shell and routing | Approved green/yellow glass theme, shared customer header/tab structure, backward-compatible route parsing, no repeated account reselection and removal of stale Overview placeholders. |
| 2. Accounts and shared scope | Reuse account list/create/recovery, selection and pagination; clear stale detail; guarded customer/account navigation. |
| 3. Scoped tab panels | Reuse subscription/order/billing views and existing price/evidence displays, with list/detail Back behavior. |
| 4. New subscription entry | Header/empty-state action, mode choice, existing forms and quote review within customer context. |
| 5. Progress and recovery | Verified confirmation → Orders; current pending/held/completed messaging; account inventory refresh and persistent original-transaction recovery banner. |
| 6. Verification and handoff | Approved-layout and green-glass-theme comparison, disposable end-to-end/browser/regression checks, updated owning UI/contracts as needed and memory; owner acceptance before the M15 freeze. |

Acceptance cases for the proposed change (supplement existing P3 tests; do not replace or renumber them):

| ID | Expected behavior |
|---|---|
| CWS-01 | Permitted customer opens Overview; all five tabs render under one identity header. |
| CWS-02 | Switching each tab preserves customer/account/context version and makes no redundant selection POST. |
| CWS-03 | Accounts lists all loaded accounts with pagination/default marker; selection changes scope once, without changing the default. |
| CWS-04 | New subscription is discoverable from empty and populated lists; absent/inactive account or unavailable session is handled explicitly. |
| CWS-05 | Structured path and AI-assisted path reuse current confirmation/qualification/pricing rules, including multi-line/group needs and explicit fallback. |
| CWS-06 | Correct budget basis: the illustrative plan meets recurring 600.00 but fails first-period 600.00. No unqualified or stale candidate can submit. |
| CWS-07 | Quote save creates no order; explicit reviewed confirmation creates one verified order with duplicate-click/same-key safeguards. |
| CWS-08 | Pending/held/failed order never appears as active subscription; completed order refreshes the same-account inventory. |
| CWS-09 | Delayed reads after account/customer switch cannot publish stale results or preserve invalid quote/diagnosis. |
| CWS-10 | Stay preserves unsaved work; Discard clears local unsubmitted state. Saved quote and unknown submission retain their distinct recovery semantics. |
| CWS-11 | Unknown confirmation survives tab changes/refresh in the original session with exact recovery IDs; no automatic retry or foreign-session replay. |
| CWS-12 | Direct URLs, refresh and Back are scoped/validated; legacy URLs still open the appropriate view; unsupported workspace-selection kinds are never posted. |
| CWS-13 | Desktop, 390px, 200% zoom, long names/references, keyboard tab navigation, dialog focus/return, loading/empty/errors and session expiry remain usable. |
| CWS-14 | Existing account creation/registration, subscription reads, matching/advisory, order/worker and billing/analytics regressions pass on verified disposable bindings. |

Design-preview checks are recorded separately in `design/customer-workspace-preview-verification.json`. They verify illustration behavior/layout only. Full API, transaction, privacy, accessibility and regression acceptance above remains implementation work. No business handling-time reduction is claimed from this design.

## 11. Approval boundary and next action

The owner explicitly approved the complete prototype screen look, including the tab/journey layout and green/yellow glass theme. The six implementation packages above are the next work breakdown; no repeat layout/theme approval is needed. The requested tab grouping and entry-point gap are addressed without a major architecture change; scope, state and recovery concerns become explicit implementation checks. The next instruction can authorize these six work packages as a bounded pre-M15 UI enhancement. M15 remains the final verification milestone. M14's live analytics deployment/acceptance and Git publication remain separately pending; this proposal does not authorize those actions.


## 12. Tasks 1–3 implementation handoff

The owner authorized tasks 1–3 after approving the complete prototype. Customer shell/theme/routing, shared account scope and existing tab panels are implemented locally. See [verification and remaining scope](P3_CUSTOMER_WORKSPACE_TASKS_1_3_VERIFICATION.md). This is partial delivery of the design: New subscription entry/journey, enhanced order-progress/recovery integration and full enhancement acceptance remain work packages 4–6. No future feature in this design is thereby claimed implemented.


## 13. Theme coverage clarification

After tasks 1–3, the owner questioned why only customer screens had changed. The approved green/yellow glass appearance now applies through the shared live PoC 3 shell, not a customer-tab-only condition. Customer functions, routes and pending tasks 4–6 are unchanged by this presentation correction. Global-side-card text, resource control colors and frosted quick-task surfaces follow the same semantic palette. Desktop and mobile screenshots of global pages are linked in [the implementation verification](P3_CUSTOMER_WORKSPACE_TASKS_1_3_VERIFICATION.md#theme-coverage-follow-up).

## Subscription entry points retained — 17 December 2026

The owner reiterated delivery of the Subscriptions-tab **Add/New Subscription** entry and the Contextual Assistance product-to-subscription entry while asking for contextual tasks 9–10 first. Both remain outstanding and must share the existing commercial, trusted quotation/order, progress and original-key recovery journey. Read-only order status/diagnosis is not subscription creation. Track **SUB-ENTRY-01/02** in the [contextual task plan](P3_CONTEXTUAL_ASSISTANCE_IMPLEMENTATION_PLAN.md); packages 4–6 above remain the customer-frame implementation scope. Existing approved design/theme stands.


## Tasks 4–6 implemented — 17 December 2026

SUB-ENTRY-01/02 and the shared customer-frame needs → quote → explicit trusted confirmation → actual order progress → verified inventory flow are now implemented locally under the owner's subsequent instruction. [Verification, screenshots and manual handoff](P3_CUSTOMER_WORKSPACE_TASKS_4_6_VERIFICATION.md) records seven passing affected disposable modes, scope/expiry/recovery/stale-candidate guards and the real two-completed/one-held outcomes. The earlier pending statements above describe the design/task1–3 history; this section is the current implementation state. Independent review and owner acceptance, full M15 and unchanged failed model/legacy/release gates remain pending.
