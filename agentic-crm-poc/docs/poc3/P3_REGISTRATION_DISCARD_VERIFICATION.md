# Registration discard — implementation and verification

**29 December 2026 · Owner-requested enhancement · Author verification PASS.** Owner and independent acceptance remain pending. Baseline `3ba3103e9dde07c6950302560ff3bea231ab277b`, branch `poc3-development`; existing working changes preserved. No commit/push, owner service restart, live database mutation or M15 work.

The unfinished registration form previously remained bound to the session after other assistance queries. Close registration review only hid it. The new **Discard registration** action cancels the owned saved draft after explicit confirmation and removes its active form/references. It does not create or delete a customer/account. Cancelled draft records and their audit remain for traceability.

## Implementation and contract

| Source | Responsibility |
|---|---|
| [DraftController](../../crm-backend/src/main/java/com/agenticcrm/core/DraftController.java), [DraftService](../../crm-backend/src/main/java/com/agenticcrm/core/DraftService.java) | Trusted `POST /api/drafts/{id}/discard`, exact `{version}` body; session ownership and row lock, committed/stale checks, CANCELLED/version increment and audit in one transaction. Same cancelled/immediately preceding version replay returns the existing response without another audit. Existing cancelled-state guards prevent editing/confirmation. |
| [TrustedCrmClient](../../ai-agent/agent/crm_client.py), [gateway](../../ai-agent/agent/main.py) | Session/origin check, reject active assistance or different active draft, validate full Core result, clear exact binding, advance context once, invalidate associated contextual registration cards/offers/receipts/history. Return `{draft,workspace}`; retain customer/account selections. No model tool added. |
| [traditionalApi](../../chatbot-ui/src/traditionalApi.ts), [workspaceApi](../../chatbot-ui/src/workspaceApi.ts) | Validate cancelled draft identity/version and authoritative cleared-draft workspace before accepting success. |
| [TraditionalCrmLive](../../chatbot-ui/src/TraditionalCrmLive.tsx) | Shared manual/inline button, native confirmation identifying name/version, Keep/Discard choices. Load saved session draft after reload even when no local draft exists. Clear form/duplicate review and inline visibility only after verified cancellation. Unsaved forms clear locally. |
| [ContextualAssistant](../../chatbot-ui/src/ContextualAssistant.tsx) | Clear current run/input/retained registration request after successful discard so stale registration cards cannot reopen the form. Terminal draft callback rejected by parent. |

Pending or uncertain registration confirmation blocks discard and keeps its original transaction recovery. A lost/malformed discard response retains the form and exact cancellation target; Keep/Escape are blocked while the outcome is uncertain and explicit same-request retry remains available. There is no automatic write retry. A committed customer cannot be discarded. Concurrent confirmation and cancellation serialize on Core's draft lock.

Existing V001 already permits CANCELLED. No migration, new setting, framework, model or dependency is needed. [API contract](../API_CONTRACTS.md#owner-approved-registration-discard--29-december-2026), [OpenAPI](../core-crm.openapi.yaml), [UI contract](POC3_UI_DESIGN.md), [test IDs](POC3_TEST_SCENARIOS.md#registration-discard--29-december-2026).

## Executed verification

Environment: Java 17/Spring Boot, offline Maven, Python 3.14 virtualenv, Node 24, TypeScript/Vite, PostgreSQL 17.12, headless Chrome with a dedicated temporary profile. Existing runner independently verifies disposable JDBC bindings before test writes. Browser registration extraction uses the existing scripted customer fixture; it is not a real-model quality experiment.

| Check | Observed result | Evidence |
|---|---|---|
| `.venv/bin/python -m unittest discover -s tests` from `ai-agent/` | 363 passed, including four new discard HTTP test groups | `agent-final-corrected.log` |
| `node --experimental-strip-types --test integration-tests/*.test.mjs` | 36 passed | `node-final.log` |
| `npm run build` from `chatbot-ui/` | TypeScript and Vite PASS; existing >500 kB chunk advisory remains | `ui-build.log` |
| Java 17 `mvn -o package` from `crm-backend/` | BUILD SUCCESS | `core-build.log` |
| `node integration-tests/run-m4.mjs --poc3-m1` | Legacy customer reads/confirmation/accounts PASS; added trusted ownership/version/replay, no reopen/confirmation, one audit, audit rollback and concurrent confirm/discard checks PASS | `core-regression.log` |
| `node integration-tests/run-m4.mjs --poc3-registration-discard` | Final browser PASS: Keep/confirm, saved binding after reload, later query/reload without resurfacing, lost response + same-version retry, unsaved local form and pending-confirmation guard. Desktop/390px screenshots inspected. | `browser-final.log` and screenshots |

Run Node integration modes from the project root with `JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home`, `PGHOST=127.0.0.1`, `PGPORT=5432`. For the browser evidence use `CRM_TEST_EVIDENCE_PREFIX=registration-discard-2026-12-29/`. Build UI/Core before those modes. No live owner server is used.

Final browser database assertions: exactly **two CANCELLED drafts and two DRAFT_DISCARD audits** after three discard POSTs (one replay); customer/account/creation-transaction counts stay **50 / 50 / 0**. No registration confirmation request, browser runtime exception or duplicate customer. Runner confirms disposable database/services cleanup; browser fixture removes its profile. Core regression separately exercises actual customer creation only on its own disposable fixture.

Evidence directory: [registration-discard-2026-12-29](../../integration-tests/evidence/registration-discard-2026-12-29/), [manifest](../../integration-tests/evidence/registration-discard-2026-12-29/manifest.json).

- [Desktop confirmation](../../integration-tests/evidence/registration-discard-2026-12-29/discard-confirm-desktop.png)
- [390px confirmation](../../integration-tests/evidence/registration-discard-2026-12-29/discard-confirm-390px.png)
- [Lost-response retry](../../integration-tests/evidence/registration-discard-2026-12-29/discard-retry-desktop.png)

Initial harness failures are retained: duplicate local variable (`browser-harness-setup-failure.log`), incorrect exact navigation label (`browser-selector-failure.log`). After correction the browser regression passed; review then identified and covered the saved-binding/no-local-draft reload case in the final run. A final agent command initially ran from the repository root without Python import setup (`agent-final.log`: 39 import errors); the documented `ai-agent/` command passed all 363 tests (`agent-final-corrected.log`). These are test invocation/harness failures, not hidden passing application runs.

## Review and limits

Author source/contract/transaction review found no remaining Critical/High issue in this change. Cancellation audit and state share the Core transaction; commit/discard share the draft lock. Origin/session/version and payload checks keep model input outside trusted action authority. Lost-response replay does not repeat cancellation/audit, and failed verification does not clear a saved UI draft. Pre-existing unrelated changes and historical evidence were preserved.

Owner/independent review and owner browser acceptance remain pending. No live Kaushik draft was changed; a synthetic disposable draft with that name was used for the test. The current app's in-memory session lifetime/restart limitation remains; this change does not add durable cross-session draft recovery. The pending discard target is held in the current page, not a new durable browser receipt. Existing AI/voice quality and human evaluation gates remain unchanged. Escape-before-dispatch and assistive-technology behavior follow the native dialog implementation; a separate manual accessibility review was not performed.

## Load and owner retest

1. Resolve any pending/uncertain customer confirmation through its original recovery controls before restarting the agent.
2. Restart rebuilt **Core CRM** and the **AI agent** with your existing settings, then refresh `/poc3`. No migration is needed. Owner services were not restarted by this work.
3. Prepare an unfinished synthetic registration in AI Assistance. Click **Discard registration**. The modal must identify the customer and offer Keep/Discard. Keep preserves the form; confirmed Discard removes it and displays a notice.
4. Ask another customer/product question and refresh. The discarded registration must not reappear. Explicitly requesting a new registration can start a new draft.
5. With a saved active draft, reload first, open New customer, then discard. The modal must identify and cancel the saved draft rather than only clear a blank screen.
