# Customer workspace enhancement — tasks 1–3 verification

**Date:** 16 December 2026. **Status:** authorized tasks 1–3 implemented and author-verified; owner acceptance pending. Tasks 4–6 and M15 have not started.

## Scope delivered

The owner approved the customer-tab prototype and green/yellow glass appearance, then instructed “execute 1–3 first”. This delivery implements the customer shell/theme/routing, shared account scope and existing domain panels from [the design](P3_CUSTOMER_WORKSPACE_DESIGN.md). It does not implement the New subscription entry/journey or the new shell-level order-recovery experience.

| Task | Implemented behavior |
|---|---|
| 1. Theme, customer shell and navigation | Customer-scoped deep-green/light-yellow/light-green glass, persistent verified identity, five accessible tabs, customer-nested routes, legacy URLs, Back/Forward/refresh, and truthful Overview links replacing old milestone placeholders. Customer domains move out of the sidebar; global tools remain available. |
| 2. Shared account selection | Explicit account choice, type/status/default marker, cursor pagination, retained out-of-page selected account on refresh, one existing versioned selection operation per actual change and no selection operation during tab changes. Scope changes clear detail/results. Stay/Discard protects local edits and same-document Back; reload has a native unsaved-change warning. |
| 3. Existing tab views | Existing account list/create/recovery, subscription list/detail and agreed-price history, order list/timeline/diagnosis, finalized invoice list/detail and rules analysis are composed within the tabs. List/detail Back controls and scoped direct links are supported. |

No migration, HTTP API, model/prompt/tool-registry or dependency change is required. The initial delivery limited the glass styling to customer views. Following the owner’s clarification, the same theme now covers every live PoC 3 page; the separate original CRM retains its existing theme. Existing Core/gateway validation and trusted confirmation boundaries remain authoritative.

## Source and contracts

- `chatbot-ui/src/CustomerWorkspace.tsx`: verified identity/account header; paginated selector; manually activated keyboard tabs with labeled panels.
- `customerRoutes.ts`: canonical and compatibility route parsing/generation, UUID/public-reference validation, reserved/unavailable paths and explicit account intent.
- `useWorkspaceNavigation.ts`: indexed same-document history, guarded Back/Forward and validated route state. A URL never selects a CRM record by itself.
- `customerWorkspace.css`: scoped semantic tokens and a compatibility bridge for existing component tokens; glass/gradient, native controls, mobile and reduced-transparency/unsupported-blur fallback.
- `TraditionalCrmLive.tsx`: shared composition, exact account-selection reuse, scope-keyed content, guarded local edits, existing account/registration handlers and revised Overview.
- `SubscriptionBrowser.tsx`: controlled scoped detail route, Back to subscriptions, abort/generation guards, retained stored agreed prices and error/session handling. It does not post a server SUBSCRIPTION selection.
- `OrderWorkspace.tsx`: read result must match the displayed customer/account before publishing quote/order detail.
- `integration-tests/customer-workspace-routes.test.mjs`, `customer-workspace-browser.mjs` and `run-m4.mjs --poc3-customer-workspace`: disposable focused verification.
- Existing M6/M12 browser assertions now follow customer tabs/empty-context guard and save new screenshots under `customer-workspace-*`; original historical screenshots remain unchanged.

Owning UI/design/API navigation descriptions, README, AGENTS and MEMORY were updated. The route contract changes are browser-only: existing customer/account/product/order/invoice HTTP operations and credentials are unchanged.

## Actual verification and results

Environment: existing local macOS tooling, JDK 17, offline Maven cache, Node 24.16.0, existing agent virtual environment, PostgreSQL 17.12 and existing headless Chrome. UI production build precedes browser checks. All temporary services bind random loopback ports; the model endpoint is deliberately offline.

| Command / check | Observed result |
|---|---|
| `JAVA_HOME=/Library/Java/JavaVirtualMachines/openjdk-17.jdk/Contents/Home mvn -o -q -DskipTests package` in `crm-backend` | PASS; builds the current Core test artifact, Maven tests skipped by this command |
| `npm run build` in `chatbot-ui` | PASS; TypeScript and production Vite build |
| `node --test integration-tests/customer-workspace-routes.test.mjs` | PASS; 3 test groups covering canonical/legacy/detail routes and malformed/ambiguous intent |
| `.venv/bin/python -m unittest discover -s tests` in `ai-agent` | PASS; 99 tests |
| `JAVA_HOME=... PGHOST=127.0.0.1 PGPORT=5432 node integration-tests/run-m4.mjs --poc3-customer-workspace` | PASS; real disposable browser/Core/gateway/database checks below |
| Same environment, `node integration-tests/run-m4.mjs --poc3-m6-read` | PASS; inventory API/gateway, historical agreed prices, multiple accounts, family inventory and desktop/390px browser |
| Same environment, `node integration-tests/run-m4.mjs --poc3-m12-invoices` | PASS; finalized invoice API, rules/category/evidence-gap/hypothetical/stale-scope checks and desktop/390px browser |
| `git diff --check`, browser-script syntax and local documentation links | PASS |

`JAVA_HOME=...` means the explicit JDK 17 path in the first row. Run browser modes sequentially: Vite holds a project preview lock. One parallel attempt was blocked by that lock; the sequential billing rerun passed. Early layout checks caught CSS optimization dropping the standard blur declaration; the stylesheet was corrected, then production blur, gradient, reduced transparency and interactions passed. Initial inventory/billing browser selectors referring to old layout/empty panels were updated to assert the approved replacement behavior; data correctness assertions remain.

### Focused disposable cases

The integrated runner creates its own `agentic_crm_poc3_customer_workspace_test_*` database. It verifies actual Core and separate billing JDBC bindings before fixture writes. It applies existing migrations only within that database, seeds inventory/billing/resources, creates extra accounts to exercise more than one page and captures one acknowledged order through the existing trusted Core APIs with fulfilment disabled.

Observed browser behavior:

1. A permitted customer opens Overview with five tabs. A missing account prompts explicit choice.
2. Switching through every tab preserves selected customer/account and `contextVersion`; no additional workspace-selection POST occurs.
3. Scoped subscription detail displays the actual historical/current base plans and stored INR 554.60 agreed price, not the current catalog's guessed price. Detail, Back, Forward and refresh work.
4. An old-account read is deliberately delivered late after the account changes. The new account's POST-599 result remains visible; POST-499 from the prior account does not appear.
5. Account pagination exposes a later-page prepaid account. Refresh retains that selected account even when it is absent from the first account page.
6. Stay retains local account-type edits and original scope. Discard changes scope only after explicit confirmation. Browser Back is similarly guarded, including a repeated Stay then Discard sequence.
7. Actual acknowledged order list/detail and task timeline render inside Orders. Back returns to its list.
8. A different account in a direct URL does not cause automatic selection/read publication. The user explicitly chooses the offered account. A different customer reference shows the permitted-search prompt and does not disclose that customer's records.
9. Real finalized invoices, signed lines and INR 120.00 rules reconciliation render under Billing.
10. The existing account review/confirmation creates exactly one non-default account; the selected original account remains selected.
11. Arrow-key focus alone does not activate a tab; Enter activates it without changing context version.
12. Desktop/390px have no whole-page horizontal overflow. Reduced transparency disables blur. A 200% **CSS zoom** check passed; native browser zoom is not claimed.
13. The legacy subscription URL still works. Expired session clears the identity and record panels. No uncaught runtime exceptions were observed.

Business assertions after the focused browser test: exactly one explicitly confirmed additional billing account; customer count remains 50; inventory, order, invoice and quote counts are unchanged from the seeded pre-browser snapshot. No new subscription/order/invoice/customer is created by navigation. Authorized legacy lookup auditing remains allowed. Temporary databases, billing logins, Core/gateway/Vite processes and isolated Chrome profiles were removed. Owner demo records/processes/configuration were untouched.

## Evidence

- [Focused browser record](../../integration-tests/evidence/customer-workspace-tasks-1-3-verification-2026-12-16.json)
- [Implemented desktop screen](../../integration-tests/evidence/customer-workspace-tasks-1-3-desktop.png)
- [Implemented 390px screen](../../integration-tests/evidence/customer-workspace-tasks-1-3-390px.png)
- [Inventory/agreed-price detail](../../integration-tests/evidence/customer-workspace-m6-subscription-detail-desktop.png)
- [Family inventory](../../integration-tests/evidence/customer-workspace-m6-family-detail-desktop.png)
- [Billing detail](../../integration-tests/evidence/customer-workspace-m12-invoice-detail-desktop.png)
- [Billing rules result](../../integration-tests/evidence/customer-workspace-m12-billing-analysis-desktop.png)

These screenshots come from the real disposable application, unlike the earlier fictional design preview.

## Acceptance mapping and author review

CWS-01–03, scope/detail/route portions of CWS-09/10/12, and targeted keyboard/mobile/error/session portions of CWS-13 are verified by the checks above. CWS-04–08 depend on the new-subscription journey/order integration in tasks 4–5. CWS-11's new shell-level order-recovery experience also remains task 5; existing storage/handlers are retained. CWS-14 has targeted inventory/billing/agent regression evidence here, with the complete enhancement review under task 6. Native zoom, screen-reader/cross-browser and the full outage matrix are not claimed complete.

Author diff review found no new Critical/High issue in this delivered scope. Reviewed boundaries: no selection POST on tabs; explicit route intent; server-derived scope; keyed/aborted stale reads; existing trusted account/order APIs; no browser credentials, new DB writes or model registry; safe legacy route handling. This is author verification. Independent human code review remains pending under the owner's earlier disposition. All seven legacy findings, billing AI formal exclusion/priority and business-evidence gates retain their existing status.

## Operation and remaining work

Open `http://127.0.0.1:3000/poc3/customers`, search/select a customer, choose a billing account and use the tabs. Reload the UI from current source; if serving an older artifact, deploy the rebuilt frontend. No Core CRM/gateway restart or database migration is needed for tasks 1–3, and no owner-controlled service was restarted.

Remaining tasks:

- **4:** New subscription actions, mode choice, needs/configuration/quote and explicit confirmation within customer context.
- **5:** Integrated verified order-progress return, account inventory refresh after completion and persistent shell-level original-order recovery.
- **6:** Complete enhancement verification, independent review/owner acceptance and final handoff.

M15, live M14 evaluation-schema setup/import, Git commit/push/tag and additional dependency/model changes are not authorized by this task. Last published source remains `e048c5cbbd2aad5b00426ddadfcf403fd6e32bf2`; these changes and earlier M14 work remain local/uncommitted. Unrelated untracked files were preserved.


## Theme coverage follow-up

The owner clarified that the approved theme must also appear on the other screens. The live `TraditionalCrmLive` root now always carries `p3-glass-theme`, so the shared semantic palette, gradients, navigation, cards, controls and blur apply to both customer tabs and global pages. Homepage side-card text and resource controls use readable green tokens; quick-task cards receive the same glass surfaces and fallbacks. This changes presentation only. The original CRM at `/` and historical static preview routes remain outside the live PoC 3 shell.

Verification rebuilds TypeScript/Vite and extends the existing disposable browser run to check home, customer search, registration, catalog, matching, Product Advisor, resources and analytics. Each must have the green heading, gradient shell, frosted cards and no body overflow. Catalog is also checked at 390px. Existing account/tab/detail/recovery checks still run, and the disposable business-data assertions remain. An unconfigured evaluation archive still reports its real unavailable state; this theme update does not perform M14’s pending live schema/import setup.

Screenshots: [home](../../integration-tests/evidence/poc3-glass-home-desktop.png), [registration](../../integration-tests/evidence/poc3-glass-registration-desktop.png), [catalog desktop](../../integration-tests/evidence/poc3-glass-catalog-desktop.png), [catalog 390px](../../integration-tests/evidence/poc3-glass-catalog-390px.png).
