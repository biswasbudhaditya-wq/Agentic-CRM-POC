# Registration readiness correction — 20 December 2026

## Result and scope

The owner authorized correcting repeated `REGISTRATION_UNAVAILABLE` for `Register a new customer named Lionel Messi.` The gateway now waits for model readiness before registration inference, publishes loading progress, and preserves the request. Readiness waits at most 12 seconds, reduced when necessary to reserve 11 seconds for the existing inference/draft-call budgets inside the 30-second turn deadline. The eight-second inference limit is unchanged.

If preparation does not finish, the run becomes `NEEDS_DETAILS` with `MODEL_LOADING` and **Retry AI registration preparation**. This action is offered only before draft-write dispatch. It is bound to the run/version, original request, mode and session snapshot. Readiness does not replay inference or save a draft. A later explicit retry is rejected if the context/draft changed. Duplicate action receipt replay cannot perform a second save. Draft creation/update still uses the existing explicit registration-review and trusted-confirmation workflow.

Uncertain writes expose only the existing registration-review recovery. `OPEN_REGISTRATION` remains a UI-only action. Loading progress is the only card allowed to publish while its registration worker is busy; incomplete/final draft results still wait for finalization. Preparation polls recheck cancellation, session/scope validity and deadline without holding the session lock across network waits.

Errors now preserve `MODEL_READINESS_UNAVAILABLE`, `MODEL_TIMEOUT`, `INVALID_MODEL_RESPONSE` and `INVALID_REGISTRATION_PROPOSAL` rather than collapsing them into a generic registration error. Poll responses retain the processing turn's correlation ID; separate HTTP GET response headers still identify their own transport request. The processing log preserves the loading/failure reason. Logs do not include the request, transcript, proposal or identity fields.

## Root-cause evidence

The owner's failed run `f61034fa-ad80-4077-bbee-520491847c09` finished in 23.63 ms with one attempted model call and `REGISTRATION_UNAVAILABLE`. Background readiness then reported READY in 7273.89 ms. The managed adapter explicitly raises `MODEL_LOADING` when it starts preparation; the prior registration handler mapped this to the generic failure. Voice transcription for that attempt had already succeeded in 481.35 ms.

## Verification

| Check | Result |
|---|---|
| Agent regression: `PYTHONDONTWRITEBYTECODE=1 .venv/bin/python -m unittest discover -s tests` from `ai-agent/` | **320 tests PASS**, 306 prior plus 14 new readiness/recovery/HTTP tests |
| Frontend: `npm run build` from `chatbot-ui/` | TypeScript and Vite PASS. Existing large-chunk advisory remains (approximately 507 kB). |
| Customer-route/navigation regression: `node --experimental-strip-types --test integration-tests/customer-workspace-routes.test.mjs integration-tests/contextual-customer-navigation.test.mjs` | **10 tests PASS** |
| Additive OpenAPI contract | CA-CONTRACT-8 parses and includes the new retry action in metadata and action enum; V1–V7 files preserved. |
| Real local model, initially unloaded, fake CRM | **PASS**, 11184.32 ms, loading progress observed, one correct name-only proposal, `NEEDS_REVIEW` / `INCOMPLETE`, processing reference retained |
| Real local model, already loaded, fake CRM | **PASS**, 912.66 ms, no loading progress needed, one correct name-only proposal, `NEEDS_REVIEW` / `INCOMPLETE`, processing reference retained |

The 14 new tests cover cold/warm readiness, bounded loading timeout and readiness transport failure, visible progress, session-lock availability, cancellation, precise failures/logging, readiness-to-inference loading race, stale draft/context, foreign session, explicit retry, duplicate receipt replay, and uncertain-write recovery. HTTP tests exercise actual ASGI start/poll/action endpoints with mocked dependencies and verify that the displayed processing reference survives polling.

The actual-model probes run `PYTHONDONTWRITEBYTECODE=1 PYTHONPATH=ai-agent ai-agent/.venv/bin/python ai-agent/experiments/registration_readiness_probe.py` from the project root. The probe uses real configured local Ollama and an in-memory fake CRM with no Core/database credentials or endpoints. It records every proposal and requires exactly `fullName: Lionel Messi`, with no invented non-null details. Both recorded probes had **zero live CRM calls and zero database writes**. No model unload, owner service restart or configuration change was performed to obtain these results. The cold state was observed naturally.

Initial loopback execution was sandbox-denied; the approved diagnostic execution succeeded. A first attempt to read the full V7 specification exceeded the output limit; reading its minified representation allowed creating the additive V8 contract without changing V7. Neither issue was counted as a functional pass.

Browser verification remains pending: browser discovery reports `browser access host is unavailable`. Native apps are discoverable, but no claim of rendered UI, keyboard or responsive verification is made. Independent review and owner acceptance remain pending. These two local-model probes do not replace frozen AI-quality or voice-accuracy panels.

## Owner restart and retest

1. Resolve any pending registration/account/order confirmation before restarting the in-memory agent session.
2. Restart the AI agent from the usual configured terminal. Keep `CRM_VOICE_ENABLED=true` if voice testing is required. No Core restart, database migration, model/configuration change or dependency installation is needed.
3. Refresh the frontend or serve the rebuilt `chatbot-ui/dist`. The new frontend recognizes the additive retry action, so deploy/refresh it together with the gateway.
4. Enter `Register a new customer named Lionel Messi.` A cold model should show loading progress, then an incomplete draft requesting the missing mobile, synthetic identity and address. No customer is created by draft preparation.
5. If loading exceeds the bounded wait, use **Retry AI registration preparation** once readiness completes. Repeated clicks must not create duplicate drafts.
6. For an uncertain save, inspect **Open registration review** or reload the owned draft. The preparation-retry action must not be offered for that case.

SNAG-001/002/005 and the parked stale-advisory issue retain their separate status. No Git commit/push, release acceptance or M15 work was performed.
