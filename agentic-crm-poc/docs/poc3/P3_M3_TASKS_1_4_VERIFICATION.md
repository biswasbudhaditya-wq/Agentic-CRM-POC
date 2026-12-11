# P3-M3 tasks 1–4 verification — 11 December 2026

## Scope

The owner requested tasks 3–4 after tasks 1–2. The server session now includes selected account and context version in the assistant's execution snapshot. Changing customer/account scope invalidates a model reply that was started under an earlier context. The live `/poc3` workspace reads authoritative context, uses versioned customer/account selection, clears dependent local displays after scope changes, aborts superseded reads, and discards late assistant output. Its optional assistant uses the same session and existing bounded chat handler. Structured customer search can be selected; customer detail and registration draft results feed the manual screens. The original `/` chatbot and PoC 2 billing mode remain available. No catalog, subscription, quote or order behavior was introduced.

## Verification

| Check | Observed result |
|---|---|
| `chatbot-ui: npm run build` | TypeScript and Vite passed. |
| `ai-agent: .venv/bin/python -m unittest discover -s tests -p 'test_*.py'` | 56 passed, including an in-flight assistant reply discarded after account scope changed. |
| `node integration-tests/run-m4.mjs --poc3-m3-workspace` with JDK 17 | Passed on an independently verified disposable PostgreSQL 17.12 database. Session isolation, offered scope, stale version, customer-switch reset and model-offline context preservation passed. Database and temporary services removed. |
| `node integration-tests/run-m4.mjs --poc3-m2-manual` with JDK 17 | Passed manual search, registration, account creation/replay and frontend response-loss recovery on a separate disposable database. |
| `git diff --check` | Passed. |

## Review and limits

Reviewed the session snapshot, workspace endpoints, manual UI selection flow, assistant result handling and read abort behavior. No new Critical or High finding was identified in this focused pass. Aborting a browser read does not cancel a submitted write; pending confirmation/account recovery remains separate from ordinary context. The assistant can prepare drafts through the existing legacy handler but cannot invoke trusted confirmation. Model-offline fallback leaves manual controls available. A live Gemma conversation and rendered desktop/390 px browser inspection were not repeated for this slice because the browser access host was unavailable. The earlier M2 browser evidence does not verify this new panel. Formal independent human review and the owner's deferred LEG-04/LEG-06 disposition remain open. Tasks 5–7 were not started; no commit or push was made.
