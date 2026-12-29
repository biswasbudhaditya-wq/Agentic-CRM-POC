# SNAG-001 and SNAG-002 — verification and owner handoff

Status: **Fixed — implemented and author-verified locally. Owner deployment/retest and independent acceptance pending.** Owner explicitly requested both fixes after published checkpoint `3ba3103e9dde07c6950302560ff3bea231ab277b` on `poc3-development`. No commit or push was performed for this delivery.

## Implemented behavior

**SNAG-001:** Manual customer mobile search requires exactly ten ASCII digits, supplied as a string. The input has a numeric keyboard hint, ten-character maximum, exact pattern, accessible help/error text and disabled Search for invalid input. The submit handler and frontend API wrapper independently prevent invalid dispatch. Invalid pastes are rejected as a whole, including country codes, whitespace, formatting, Unicode digits and excess length. They are never silently shortened into a different valid search number. Leading zeroes are preserved.

The manual gateway rejects invalid mobiles before Core dispatch, review revocation or selection changes. Core independently enforces the rule through `CustomerSearchInput`, shared by customer and billing-customer search. Gateway nonblank invalid values return 422 `INVALID_MOBILE`; blank/duplicate/unknown query fields retain 400 `INVALID_REQUEST`. Core returns 422 `VALIDATION_FAILED` with `mobile` / `INVALID_MOBILE` field error. Name/reference handling, combined-criteria AND semantics, search cap and successful-search selection behavior remain unchanged.

This is search-only: registration still accepts its established normalized 7–15 digits. Existing non-ten-digit records can still be retrieved by name or customer reference; no record normalization/backfill was performed. Natural-language mobile lookup in AI Assistance is **SNAG-005**, still open and outside this instruction.

**SNAG-002:** `/poc3/customers/new` displays **New customer registration**, explaining separate customer/default-account creation. It no longer presents the old customer/account banner as registration context. AI Assistance labels retained IDs **Workspace for other CRM tasks** and says they are not used for new registration. Inline AI registration review has a neutral registration heading. These are presentation changes only: no workspace-selection reset, context-version increment, draft mutation or confirmation/recovery change.

## Source and tests

| Area | Files |
|---|---|
| Core independent validation | [CustomerSearchInput.java](../../crm-backend/src/main/java/com/agenticcrm/core/CustomerSearchInput.java) |
| Gateway validation before side effects | [main.py](../../ai-agent/agent/main.py) |
| Search UI, neutral banner and registration-mode wiring | [TraditionalCrmLive.tsx](../../chatbot-ui/src/TraditionalCrmLive.tsx), [traditionalApi.ts](../../chatbot-ui/src/traditionalApi.ts), [traditionalLive.css](../../chatbot-ui/src/traditionalLive.css) |
| Assistance registration scope/heading | [ContextualAssistant.tsx](../../chatbot-ui/src/ContextualAssistant.tsx) |
| Real ASGI boundary with mock CRM/model | [test_mobile_search_http.py](../../ai-agent/tests/test_mobile_search_http.py); shared request fixture now parses actual query strings |
| UI API guard, no-fetch failures and exact valid criteria | [mobile-search-validation.test.mjs](../../integration-tests/mobile-search-validation.test.mjs) |
| Core parser, structured error mapping and unchanged registration bounds | [CustomerSearchValidationCheck.java](../../integration-tests/CustomerSearchValidationCheck.java), [runner](../../integration-tests/check_mobile_search_core.py) |

## Verification results

| Check | Result |
|---|---|
| Agent unit/ASGI suite | **359 tests PASS**, including four new mobile-search HTTP groups |
| Node integration unit suite | **36 checks PASS**, including invalid frontend values never reaching fetch |
| Pure Core executable checks | **77 assertions PASS** against rebuilt Core classes and packaged libraries; no DB/server |
| Java17 offline Core package | **PASS**; rebuilt `crm-backend/target/crm-backend-0.1.0-SNAPSHOT.jar` |
| Frontend TypeScript/Vite build | **PASS**; existing >500KB bundle advisory remains |
| Native Chrome rendered checks | **PASS** using isolated synthetic fixture; not a live owner-session test |

Initial Node suite failed to open its unrelated timing-test listener due to sandbox `EPERM`; the complete suite passed with loopback permission. An initial new test incorrectly assumed foreign-Origin GET requests were rejected by the existing gateway; the fixture assertion was corrected without changing application authorization policy. Existing write-origin/session checks remain covered by the full suite.

Native UI observations in a new temporary Chrome tab on port3107:

1. Choose Mobile number; enter `012345678`: ten-digit guidance/error visible and Search disabled. Enter caused no results transition.
2. Replace selection by pasting `01234567890`: entire paste rejected; prior nine digits retained with explicit paste error.
3. Paste `0123456789`: exact value visible and Search enabled. Click Search: empty synthetic results displayed.
4. Open New customer with fixture CRM-000021 / BA-000021 selected: neutral banner visible, no old-ID registration banner, AI Assistance explicitly marks retained IDs as other-task scope. Screenshot visually inspected.
5. Edit full name locally, navigate to Customers, choose Stay: local value and neutral registration banner retained. Navigate again, choose Discard: Customers screen returns with the same prior workspace/version.
6. Paste `01234abc89` over a valid number: reject whole paste, keep prior text, show error and disable Search.

[Captured fixture counters](../../integration-tests/evidence/snag-001-002-ui-metrics.json) show **exactly one** search URL (`mobile=0123456789`),zero selection writes,zero draft writes,zero unexpected API calls and unchanged customer/account/contextVersion7. All API calls were intercepted locally; the fixture has no live CRM/model/DB proxy. The temporary tab and only the author-started preview were closed/stopped. Owner tabs/services were left intact. This synthetic fixture retains workspace after search to exercise registration with selected context; actual successful search continues its established selection-clearing behavior, verified separately by ASGI tests.

## Repeatable commands

From `agentic-crm-poc/`, using existing installed dependencies:

```bash
cd ai-agent
.venv/bin/python -m unittest discover -s tests
```

From project root:

```bash
node --experimental-strip-types --test integration-tests/*.test.mjs
python3 integration-tests/check_mobile_search_core.py
```

Build Core first if necessary (`mvn -o -q package` under `crm-backend/` with Java17). Build UI with `npm run build` under `chatbot-ui/`. No dependency install is needed. To repeat the safe rendered checks, run `node integration-tests/mobile-context-ui-preview.mjs` and open `http://127.0.0.1:3107/poc3/customers`; `/preview-metrics` exposes only synthetic fixture counters. Stop that preview after testing.

## Owner deployment and retest

Resolve pending confirmations before restarting the agent because session/review state is in memory. Restart **Core CRM with the rebuilt jar** and **the AI agent** using your existing terminal commands/settings; refresh the frontend at `/poc3`. No migration, model, dependency or configuration change is needed. The author did not restart or stop your live services.

Retest manual mobile search with9digits,11digits,letters/formatted values and a known ten-digit customer mobile. Then select a customer/account and open New customer: check the neutral banner and explicit other-task AI scope; navigate away with a local edit and verify Stay/Discard. Owner/independent review and real registration confirmation against a disposable DB remain separate; no live business test writes were performed. Prior model/voice quality failures, other snags, M15 and release acceptance are unchanged.
