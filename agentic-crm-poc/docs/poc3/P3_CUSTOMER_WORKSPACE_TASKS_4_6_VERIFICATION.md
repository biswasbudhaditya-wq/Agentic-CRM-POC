# Customer workspace tasks 4–6 — subscription entry, journey and recovery

17 December 2026. Owner-authorized scope: SUB-ENTRY-01/02 and customer-workspace packages 4–6. Local implementation and author verification; independent human review and owner acceptance remain separate. M15, voice, live database/configuration/server changes and Git publication are outside this delivery.

## Delivered behavior

- **Subscriptions tab:** New subscription in the populated header and Add subscription in the empty state. Without a selected account, the entry opens the customer frame and explains the account precondition. Inactive customer/account and unresolved CRM confirmations block creation with a reason. Existing account pagination/selection remains authoritative.
- **Shared journey:** `/poc3/customers/:customerRef/subscriptions/new?account=BA-...` and compatible `/poc3/subscriptions/new`. Route references express intent only. Match plans and Product Advisor reuse the existing structured forms, needs confirmation, Core qualification/pricing, multi-line/group/roaming inputs and explicit fallback. Stay/Discard protects edits on mode, tab, account and browser-history navigation. Cancel returns focus to New subscription.
- **Contextual candidate:** Create subscription with the displayed plan opens the same customer journey. Only advisory run/version, context version and candidate reference cross the handoff. The owning session's existing Advisor read resolves the candidate again; status/version/scope and every price component/total must match the fresh Core preview. A stale or corrected recommendation cannot save. No new model tool, action schema or inference is introduced.
- **Quote/order:** Save reviewed draft quote remains an explicit action through the existing gateway/trusted Core API. Contextual saves carry the current advisory binding. A saved quote can be resumed without a second quote POST. Quote save is guarded against duplicate clicks/unknown outcomes. Review shows the exact account/configuration/version/expiry and charges; an explicit acknowledgment checkbox enables Confirm and submit product order. A quote alone creates no order/inventory. The existing trusted handler remains authoritative and idempotent.
- **Progress:** verified acceptance/recovery opens the scoped Orders detail. Read-only polling every three seconds advances the displayed status while ACKNOWLEDGED/IN_PROGRESS, stopping on HELD/FAILED/COMPLETED, error, unmount or scope change. Manual refresh remains. UI navigation/polling never executes fulfilment. Core's existing worker must be enabled to advance tasks.
- **Inventory:** verified completion offers View account subscriptions and rereads the selected account's operational inventory. No guessed subscription ID or optimistic ACTIVE row is inserted. Refresh subscriptions retries a failed inventory read without resubmitting an order. Acknowledged/held/failed orders remain separate from active inventory. A last-checked known-order banner links back to actual progress across customer tabs.
- **Recovery:** a shell-level banner remains visible across tabs and refresh while the original confirmation is unverified. It retains the exact saved context/quote version/transaction/key and original customer/account. Recovery explicitly checks that transaction. Exact retry is offered only after a recorded not-found result **and** the original current quote review is still present in the owning session. Foreign/new sessions keep the reference but receive no new retry privilege. No automatic resend/new key is generated.

No Core/gateway business API, migration, dependency, model, prompt or operational configuration changed for these entry points. CA-CONTRACT-6 remains the contextual read contract: candidate navigation is a React action, and existing commercial/trusted HTTP contracts perform later explicit actions.

## Source map

| Component | Responsibility |
|---|---|
| [NewSubscriptionJourney.tsx](../../chatbot-ui/src/NewSubscriptionJourney.tsx#L15) | Customer-frame mode choice, original quote resume and reference-only candidate revalidation/price review |
| [TraditionalCrmLive.tsx](../../chatbot-ui/src/TraditionalCrmLive.tsx#L231) | Verified order return, scoped inventory navigation, shared pending-recovery/last-checked-order banners |
| [ContextualAssistant.tsx](../../chatbot-ui/src/ContextualAssistant.tsx#L161) | Explicit candidate entry; no model action registration |
| [SubscriptionBrowser.tsx](../../chatbot-ui/src/SubscriptionBrowser.tsx#L63) | Header/empty-state actions and scoped read refresh |
| [OrderWorkspace.tsx](../../chatbot-ui/src/OrderWorkspace.tsx#L134) | Read-only lifecycle polling, exact acknowledgment and original transaction recovery |
| [commercialApi.ts](../../chatbot-ui/src/commercialApi.ts) / [orderApi.ts](../../chatbot-ui/src/orderApi.ts) | Complete price comparison and same-tab pending-storage notifications; existing wire contracts |
| [subscription-journey-browser.mjs](../../integration-tests/subscription-journey-browser.mjs) / [regression runner](../../integration-tests/subscription-journey-regressions.mjs) | Actual disposable API/worker/browser evidence, source hashes and retained started outcomes |

## Verification and evidence

Commands from repository root:

```bash
npm --prefix chatbot-ui run build
node --test integration-tests/customer-workspace-routes.test.mjs
PYTHONPATH=ai-agent ai-agent/.venv/bin/python3 -m unittest discover -s ai-agent/tests -p 'test_*.py' -q
JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home CRM_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin node integration-tests/subscription-journey-regressions.mjs
# Registration/PoC1 supplement, using the same JDK/PostgreSQL environment:
node integration-tests/run-m4.mjs --poc3-contextual-customers
```

The integration pack runs seven modes sequentially because Vite owns one project preview lock. Every mode creates a separate PostgreSQL 17 database, verifies the actual JDBC application/billing reader bindings before writes, starts only owned loopback Core/gateway/Vite processes and isolated headless Chrome profiles, and checks cleanup. No owner demo database/process is used. New journey extraction is scripted, with an explicit model-unavailable fixture; this verifies integration and fallback, **not Gemma quality**. Existing approved models/prompts and failed model gates remain unchanged.

| Check | Result / scope |
|---|---|
| TypeScript/Vite production build | PASS |
| Canonical/legacy route and unsafe path checks | 4 test groups PASS, including `subscriptions/new` before generic inventory detail parsing |
| Existing Python agent/HTTP regression | 264 PASS; no agent source change in this delivery |
| New disposable subscription journey | PASS: both entry points; empty/populated/no-account/inactive-account cases; gross recurring vs first-period cap; mode/tab Stay/Discard; explicit quote save/acknowledgment; double click; actual committed lost response; same-key recovery across tabs/reload; foreign-session refusal; stale/fresh contextual candidate; Advisor offline/manual fallback; polling and terminal stop; actual activation; failed inventory read/refresh; held order; prepaid labels; session clearing; desktop/390px/focus return |
| Business assertions for new journey | Exactly 3 trusted confirmation POSTs create 3 orders: 2 COMPLETED and 1 HELD. Exactly 2 ACTIVE subscription parents. No duplicate order or new customer/account/invoice. SIM exhaustion is induced only in disposable available resources; held order creates no extra active subscription. |
| Registration/PoC1 supplement | PASS: contextual registration/duplicate review/lost-response recovery, plus fresh PoC1 read/draft/confirmation, concurrent retry/conflict and atomic rollback checks; exactly its two explicitly confirmed disposable customers/accounts, inventory unchanged |
| Existing customer workspace | Five tabs, version-preserving navigation, delayed old-account read suppression, paginated/out-of-page account, Stay/Discard/Back, scoped detail, account creation, billing, global glass theme, desktop/390px, reduced transparency and 200% CSS zoom |
| Existing order confirmation | Exact quote acknowledgment, original transaction recovery, account order inquiry, expiry disabled, desktop/390px |
| Existing Advisor wizard | Structured confirmation, exact prices, honest no-match, correction and model-offline fallback, explicit one-quote save |
| Existing contextual invoice/product | Real scoped invoice/needs/matching, reviewed correction, no implicit commercial write |
| Existing billing | Finalized invoice APIs/UI, deterministic objectives, gaps/signed hypothetical, stale scope/no-write |
| Existing order diagnosis/worker | Actual completed/held orders, scoped snapshots, rules/offline fallback, stale revision/restart, foreign-account rejection, no diagnostic mutation |

The separate [registration/PoC1 supplement](../../integration-tests/evidence/subscription-journey-registration.json) also passed on the same final source. Final seven-mode pack outcomes/source SHA-256 hashes: [regression report](../../integration-tests/evidence/subscription-journey-regressions-latest.json). All started/final suite outcomes, including the earlier failed attempt, remain in the [append-only journal](../../integration-tests/evidence/subscription-journey-regressions.jsonl). [New journey browser results](../../integration-tests/evidence/subscription-journey-verification.json).

Screenshots from the disposable application: [price review](../../integration-tests/evidence/subscription-journey-price-desktop.png), [cross-tab recovery](../../integration-tests/evidence/subscription-journey-recovery-desktop.png), [contextual candidate handoff](../../integration-tests/evidence/subscription-journey-contextual-desktop.png), [candidate price review at 390px](../../integration-tests/evidence/subscription-journey-contextual-390px.png), [verified inventory at 390px](../../integration-tests/evidence/subscription-journey-inventory-390px.png). These are actual API/worker results rather than the approved static prototype's fictional examples.

Initial test attempts are not counted as passes: the first new harness clicked an old contextual form before the new objective was published; the next waited for tab activation while deliberately testing Stay/Discard. Both were corrected to await the new objective or the guard. A complete new-journey run then passed. The first broader pack found stale M8/M7 wording/global-route assumptions and an M11 test that attempted foreign order reading before selecting the new customer's account. Those tests now follow the approved routes, acknowledge the quote explicitly and select the foreign account before asserting rejection. The original failures remain in the journal. No application authorization/pricing rule was weakened to satisfy them.

## Acceptance mapping and author review

CWS-04–08 and CWS-11 have the new journey evidence above. CWS-01–03/09–10/12 retain the rerun customer-workspace evidence, with route coverage extended for the new screen. CWS-13 has targeted keyboard/focus/desktop/390px/CSS-zoom/reduced-transparency checks. CWS-14 has the seven affected disposable modes, the additional registration/PoC1 supplement and the 264 agent/HTTP regression. This is author verification, not a claim that every platform/outage/native-accessibility variant was executed.

Author review found no unresolved Critical/High issue in this scope. Reviewed boundaries: server-derived scope, fresh bound candidate/price, existing trusted order handler, no model business tools, original-key recovery and foreign-session denial, terminal-only activation messaging, scoped read cancellation, no new source of product authority, approved glass tokens. Development corrections also prevent duplicate save/submit, manual-refresh versus automatic-poll overlap, expired/invalid-date submission and recursive unsaved prompts on saved-quote resume.

Retained limitations: native browser zoom/screen-reader/cross-browser and full M15 outage/concurrency coverage have not been performed here; live-Gemma accuracy and observed CSR benefit are not measured by scripted tests. The seven deferred legacy defects (including lost original-session confirmation lock), billing priority/revision exclusion, failed general intake/local-model gates, M14 live activation and M15/human/business/release gates are unchanged. Losing the gateway's in-memory session still does not transfer recovery ownership.

## Runnable owner review and operation

Use the existing owner-controlled services at `http://127.0.0.1:3000/poc3/customers`:

1. Select an active customer and account. Open Subscriptions. Check New subscription; for an empty account also check Add subscription. Choose Match plans, gross recurring 600.00, one line, minimum 35 GB, Basic OTT. Review Core's eligible price; changing to a 600.00 first-period cap must not silently relax the requirement.
2. Save the reviewed draft quote. Review the exact account, line configuration, expiry and all amounts. Check the acknowledgment and explicitly confirm the order. Orders shows the returned reference/tasks. Acknowledged is not active.
3. With Core's existing fulfilment worker enabled, observe progress to COMPLETED and use View account subscriptions. Check the actual product public reference/assigned products; Refresh subscriptions makes reads only. Held/failed cases must show recorded evidence and no new ACTIVE row.
4. In Contextual Assistance request a product for the selected customer/account. Review/confirm needs, select Create subscription with the candidate, review fresh price, save the quote and use the same explicit order confirmation. A correction before selection must require a fresh recommendation.
5. Check Stay/Discard on tab/account/mode changes, return focus, narrow layout and quote resume. Controlled lost-response/foreign-session/resource-failure cases should use the runnable disposable pack above, not deliberately fault live demo records. Check that an unverified confirmation's banner/reference survives tab changes and refresh; recover the original transaction before another write.

Only the frontend needs to be served/refreshed from this delivery's rebuilt UI; there is no **additional** Core/agent restart or migration for these frontend changes. This assumes the previously delivered contextual/order APIs and V009_1 are already running/applied, which was not reverified on the live demo. If the worker is disabled, orders remain pending until the owner starts Core with its existing approved fulfilment setting. No live service was restarted or reconfigured here. Review/owner acceptance, commit/push and final release remain separate actions.
