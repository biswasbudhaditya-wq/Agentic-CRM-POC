# P3-M3 verification — 11 December 2026

## Scope and implementation

The owner authorized P3-M3 tasks 1–7 in three requests. The FastAPI session now owns versioned customer/account/draft workspace context; selected customer/account must come from a current offered result. A changed scope invalidates in-flight assistant work and dependent UI state. `/poc3` reads that context, shows a context bar, offers manual and optional contextual assistant paths, aborts superseded reads and discards late replies. The original `/` chatbot and billing mode remain available. Subscription/order/quote selections remain unavailable until later milestones.

For task 5, the UI clears displayed customer/account/draft data on a 401 session expiry while retaining saved pending confirmation/account transaction references. Restart opens a demo session without automatic write replay. An original-session requirement is shown for uncertain outcomes. Model failure leaves manual controls available; CRM and stale-context failures have separate messages. LEG-04 session-loss workspace lock remains open under the owner's end-phase deferral and is not claimed fixed.

For task 6, `ai-agent/agent/interaction_telemetry.py` emits structured STARTED and COMPLETED gateway events with fixed operation name, method, route-derived assigned/actual mode, status, duration and correlation ID. It excludes raw path parameters, request bodies, customer/account identifiers, prompts and credentials. The route-derived mode is an operational label, not a randomized human-trial assignment. Duration is API processing time, not CSR handling time. Persistent evaluation storage and business outcome scoring remain later milestones.

## Verification executed

All database-backed integration modes used the integrated runner with independently verified disposable PostgreSQL 17.12 bindings and cleanup. No M3 business write was made to the demo database.

| Check | Result |
|---|---|
| `chatbot-ui: npm run build` | TypeScript and Vite passed. |
| `ai-agent: .venv/bin/python -m unittest discover -s tests -p 'test_*.py'` | 58 passed, including account-switch stale assistant output and sanitized telemetry fields. |
| `node integration-tests/run-m4.mjs --poc3-m3-session` | Passed: one-second session expiry removed context; fresh session could not use the prior offered customer. |
| `node integration-tests/run-m4.mjs --poc3-m3-workspace` | Passed: session scope, stale versions, customer/account selection, switch reset and model-offline context preservation. |
| `node integration-tests/run-m4.mjs --poc3-m2-manual` | Passed: manual registration/account/replay and lost frontend response recovery. |
| `node integration-tests/run-m4.mjs --poc2-m3` | Passed 117 billing HTTP checks, 15 fixture cases, read-only snapshot and PoC 1 compatibility. |
| `node integration-tests/run-m4.mjs --poc2-m4-intake` | Passed 31 agent HTTP intake/follow-up checks with scripted model and unchanged billing business data. |
| `git diff --check`, Node syntax and Python compilation | Passed. |
| `chatbot-ui: npm run build`; Vite preview on loopback; `node integration-tests/poc3-m3-ui-check.mjs` | Passed against mocked gateway responses: desktop and 390 px screenshots, no horizontal overflow, visible context, keyboard focus on assistant action, model-outage message with manual controls still enabled, and mobile menu state. No database or model was involved. |

The browser check used a built Vite bundle, headless Chrome and intercepted `/api/session`, `/api/workspace` and `/api/chat` responses. Its empty workspace and model-outage responses are contract-shaped fixtures. Screenshots: [desktop](../../integration-tests/evidence/poc3-m3-desktop.png), [390 px closed menu](../../integration-tests/evidence/poc3-m3-390px-closed.png), [390 px open menu](../../integration-tests/evidence/poc3-m3-390px.png). PostgreSQL and the live services were stopped during this check, so it does not replace a live end-to-end browser run. The ChatGPT browser-control host was also unavailable after desktop and VS Code restarts; local headless Chrome was used instead.

## Review and remaining gates

Focused diff review checked session ownership, stale-version rejection, independent manual path, model-offline behavior, retained pending identifiers, log sanitization and legacy regression exposure. No new Critical or High finding was identified in this pass. The mocked browser check covers the M3 hybrid panel at desktop and 390 px, including assistant keyboard focus and manual fallback. A subsequent live disposable-stack browser check covers actual customer/account switching, as recorded below. Live Gemma interaction was not repeated; the model-offline and scripted-model paths were verified. Independent human review remains separate from the owner's hands-on acceptance reported below. The seven deferred PoC 2 findings, including LEG-04 and LEG-06, remain open. No commit, push, P3-M4 or demo migration was performed in this milestone.

Low finding for owner review: the live hybrid screen still says “M2 manual workflow” in the navigation footer (`chatbot-ui/src/TraditionalCrmLive.tsx:455`), which is stale milestone wording on an M3 screen. This follow-up records the finding without changing the application.

## Live browser follow-up — 11 December 2026

The isolated PostgreSQL 17.12 cluster used port 55433. JDK 17 `mvn -o -DskipTests package` and the UI `npm run build` passed. `PGHOST=127.0.0.1 PGPORT=55433 JAVA_HOME=… node integration-tests/run-m4.mjs --poc3-m2-browser` started Core CRM, FastAPI and Vite on a disposable database and verified the running CRM JDBC binding. The runner reported `50|50|50|0|0|0` for seeded customers, addresses, accounts, drafts, customer transactions and audit events. The printed browser origin was supplied as `CRM_TEST_UI_ORIGIN` to `node integration-tests/poc3-m3-live-browser.mjs`.

Headless Chrome passed real gateway/CRM search and explicit selection of `CRM-000001`, account selection of `BA-000001`, and a switch to `CRM-000002` that removed the old customer and account from the shared context. Customer 360 rendered the selected records at desktop and 390 px without horizontal overflow. Screenshots: [live desktop customer](../../integration-tests/evidence/poc3-m3-live-customer.png), [live 390 px second customer](../../integration-tests/evidence/poc3-m3-live-390px.png). A direct disposable-DB read after the browser run showed `50|50|0|0|0` customers, accounts, registration drafts, account creation transactions and customer creation transactions. Customer search may write its authorized lookup audit; no business record was created. The runner exited normally, removed its database (zero matching test databases remained), and the temporary PostgreSQL cluster was stopped and removed. The demo database was untouched.

This read-only browser run did not exercise a pending confirmation after session loss. The existing scripted session/recovery checks remain the evidence for that behavior; LEG-04 stays open.

## Owner hands-on acceptance — 11 December 2026

After the stale agent process was restarted, the live UI proxy returned 200 for both `POST /api/session` and cookie-scoped `GET /api/workspace`; the latter returned context version 0 with no selected customer/account. The project owner then reported that all steps and test cases in the P3-M3 hands-on checklist passed, including the model-offline/manual fallback exercise. This is an owner-reported result, not an independently witnessed run or a new automated test result. It closes the owner's hands-on UI acceptance check. Independent human code review, review findings disposition and the previously deferred LEG-04/LEG-06 issues remain separate. At that point, P3-M4 had not been authorized; the following decision changes that gate.

## Review deferral and next milestone authorization — 11 December 2026

The owner explicitly chose to perform the independent manual review later and authorized proceeding to P3-M4. This supersedes the prior M3 review timing gate for starting M4; it does not record a completed independent review, close LEG-04/LEG-06, approve the Low footer-label finding, or authorize a commit or push. Preserve the review as an open handoff item while beginning M4 in the approved milestone sequence.
