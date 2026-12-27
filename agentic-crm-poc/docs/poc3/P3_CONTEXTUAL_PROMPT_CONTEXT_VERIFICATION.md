# Contextual prompt context correction — 20 December 2026

Owner authorized fixing the previous prompt appearing in the active assistance textbox after switching to Anil Kapoor in Customer 360. Tracked as SNAG-008.

## Delivered behavior

- External workspace context changes clear the composer, preserving the existing abort/sequence guards and invalidation of old assistance results/pending read state.
- The latest typed request, or the last run's original request when the composer is empty, is retained separately with its prior customer name/reference and account reference. This is component memory only, not persistent storage or telemetry.
- Explicit **Reuse previous request** copies text, without inference, API calls, customer selection or business actions. Nonempty current text cannot be overwritten. Names and requirements must be reviewed before a separate Ask.
- Same-context tab navigation retains text. Initial workspace loading does not show a spurious context-change notice. Session loss clears active and retained text. Existing assistant-owned inline customer/account choices continue their original objective.
- Shared Cobalt & Navy styles and existing accessibility controls are reused. No API, Core, agent, configuration, database, model or dependency change.

## Author verification

- `cd chatbot-ui && npm run build`: TypeScript/Vite PASS. Existing bundle-size advisory remains.
- `node --experimental-strip-types --test integration-tests/customer-workspace-routes.test.mjs integration-tests/contextual-customer-navigation.test.mjs`: 10/10 PASS. These verify route/navigation compatibility, not rendered composer behavior.
- Source review covers clearing typed-but-unsent text with no active run, retaining a submitted original request, labels from the preceding workspace snapshot, no automatic replay, guarded reuse and session cleanup.
- Browser discovery reported `The browser access host is unavailable`. Rendered desktop/narrow, keyboard and interactive context-switch checks are NOT RUN. No owner service was started/stopped/restarted, no live records were written and no Git publication occurred.

## Owner retest

1. Refresh the rebuilt frontend. No Core or AI-agent restart/migration is required for this UI correction.
2. Select customer A/account A and type a request without sending. Change to Anil Kapoor: composer is empty, and the previous request is separately labeled with A/account A.
3. Expand **Previous request**; reuse copies the text without sending. Review/update any customer name, then Ask separately.
4. Type new text: reuse is disabled and does not replace it. Dismiss removes only the retained copy.
5. Submit a request, then change customer/account after it completes: old result/actions disappear and the original request stays separate, with the prior references.
6. Change only the selected account: same clearing/labeling behavior. Navigate among tabs without changing customer/account: typed text remains.
7. Confirm ordinary inline assistant customer/account selection still continues its original request. Confirm session expiry removes the active and retained prompt.

Owner/browser acceptance and independent review remain pending. Other snags, including SNAG-007 catalog routing, remain separate.
