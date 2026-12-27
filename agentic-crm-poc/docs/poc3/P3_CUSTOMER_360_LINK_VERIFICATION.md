# SNAG-003 — Contextual Customer 360 navigation

Implemented at the owner's request on 19 December 2026.

## Behavior

Verified `CUSTOMER_DETAIL` cards now show an **Open Customer 360** button. It uses the existing cobalt-theme secondary-button style and native button keyboard semantics. The button is disabled during assistant/voice processing, unavailable sessions, pending operations and mismatched customer/context versions.

The parent workspace applies its existing Stay/Discard navigation guard and pending-confirmation checks. It reads the authoritative workspace, customer profile and account page, then rechecks the workspace before opening the exact customer's Overview route. A mismatch or unavailable read prevents navigation. The selected account, including a non-default account outside the first account page, remains selected. No selection POST is made.

The contextual panel remains mounted and its conversation state is retained when the context version is unchanged. The read operation does not change customer/account selection or context version. Scope changes continue to invalidate obsolete conversation results according to the existing policy.

## Changed implementation

- `chatbot-ui/src/ContextualAssistant.tsx`: customer-card button and typed navigation callback.
- `chatbot-ui/src/TraditionalCrmLive.tsx`: guarded opening, existing error/session handling and customer route.
- `chatbot-ui/src/customerWorkspaceRead.ts`: read-only snapshot checks before and after profile/account reads.
- `integration-tests/contextual-customer-navigation.test.mjs`: regression checks for identity, account retention, stale responses and failures.

## Author verification

From `chatbot-ui/`, `npm run build` passes TypeScript and Vite production compilation. Vite reports its existing large-chunk advisory (bundle approximately 506 kB). No dependency was installed.

From the project root:

```sh
node --experimental-strip-types --test integration-tests/customer-workspace-routes.test.mjs integration-tests/contextual-customer-navigation.test.mjs
```

**10 tests pass**: six new navigation-read tests and four existing route tests. Coverage includes exact customer and non-default-account retention, pagination, no-account navigation, stale/foreign cards before reads, cross-tab context changes before/after detail reads, incorrect profile responses, unavailable workspace, canceled reads and canonical route/account intent. Test services are fakes; no live database/service was changed. Navigation-read interfaces expose reads only.

Rendered browser, keyboard, responsive, Stay/Discard and conversation-retention interaction checks remain unverified: the browser inventory reported `browser access host is unavailable`. The author reviewed the source wiring and unchanged contextual-panel mounting, but this is not a rendered-browser result. Independent review and owner acceptance remain pending.

## Owner retest

Refresh the frontend, or serve the newly built `chatbot-ui/dist` if using compiled assets. No agent/Core restart or migration is needed for SNAG-003 itself. The separate customer-search gateway fix requires its previously documented agent restart if not already performed.

1. Ask Contextual Assistance to find Anil or another actual fictional customer. Select the intended candidate.
2. Under Customer details, click **Open Customer 360**. Expect that customer's Overview and five tabs, with the assistance request/result still visible below.
3. Select a non-default account, obtain a new current customer-details card and repeat. Expect the same selected account, not a reset to default.
4. Create an unsaved local registration edit while retaining the customer card. Click the new button. **Stay here** retains the page/edits; **Discard and continue** opens Customer 360. Saved draft/transaction identifiers remain intact.
5. While a confirmation is unresolved, the button remains disabled. Recover the original transaction using its existing controls.
6. In another tab, change customer/account before clicking the old card's button. Expect stale-context feedback and no navigation to the old customer's record.

SNAG-001 (mobile length) and SNAG-002 (registration context presentation) remain open.
