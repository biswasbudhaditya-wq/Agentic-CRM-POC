# Contextual assistance tasks 3–5 — implementation and verification

17 December 2026 | Locally implemented and author-verified. Independent human review and owner acceptance pending. No commit/push or live server restart.

## 1. Delivered behaviour and boundary

**Task 3:** session-owned versioned run controller, strict additive start/read/turn/action routes, bounded worker queue, read deadlines/counters, cancellation, expiry, original-request replay and sanitized lifecycle telemetry.

**Task 4:** deterministic scope preparation, inline explicit customer/account choices, same-context reuse, exact-reference/name conflicts, account pagination, Core revalidation, changed-account-version review, stale-choice/session/context rejection and a prepared scope that future billing integration can reuse without asking again.

**Task 5:** common green-glass assistant panel with retained original request, scope indicator, typed scope-choice/limitation cards, loading/error/retry/cancel states, guarded scope changes, pending-order recovery-key protection and desktop/390px presentation. Existing customer search/registration composer remains accessible in a labelled disclosure; `/api/chat` semantics remain unchanged.

**This slice prepares scope; it does not answer product, invoice, billing or order questions inline.** The UI truthfully directs the CSR to existing workspace tools after scope preparation. Domain results, inline needs confirmation/matching and domain-specific cards/actions remain tasks 6–10; linked-task conversation remains task 11. The Task 1 isolated preview still demonstrates those future states with fictional data. No fabricated product, invoice or order data was added to the runtime.

The Task 2 Gemma/rules quality failures remain failed and the frozen experiment files remain unchanged. The experimental classifier is not imported into runtime. The foundation uses narrow deterministic recognition plus explicit workflow choices for ambiguous/multiple objectives, with zero inference and a three-method read allowlist. Unsupported financial/order-action wording cannot invoke a business tool. This is not a new broad-language quality benchmark or a waiver of the failed gates.

## 2. Implementation and contracts

| Source | Responsibility |
|---|---|
| `ai-agent/agent/contextual_assistance.py` | Bounded per-session runs/receipts, conservative intake, inline offers, customer/account revalidation and cooperative cancellation |
| `ai-agent/agent/main.py` | Strict request DTOs, 32 KiB streamed ingress limit, duplicate JSON/control/surrogate rejection, session/origin checks, correlation/no-store and worker lifespan cleanup |
| `ai-agent/agent/crm_client.py` | Optional per-call timeout on the existing three customer/account reads; legacy default remains five seconds |
| `ai-agent/agent/sessions.py` | Session-local run storage; no business database/table |
| `ai-agent/agent/interaction_telemetry.py` | Sanitized contextual request category; no raw message/customer payload logging |
| `chatbot-ui/src/ContextualAssistant.tsx`, `contextualApi.ts`, `contextualAssistant.css` | Validated scope-card UI, bounded polling, original-read recovery, late-response/context guards and approved theme |
| `chatbot-ui/src/TraditionalCrmLive.tsx` | Common panel integration, existing customer composer retained, versioned workspace refresh and manual-control locking during explicit scope changes |

The original [CA-CONTRACT-1](contextual-assistance.openapi.json) remains preserved. [CA-CONTRACT-2](contextual-assistance-v2.openapi.json) records implemented scope actions, `originalMessage`, asynchronous RUNNING responses and limits. The 14 planned domain-card variants remain contract design; runtime currently publishes only CUSTOMER_CHOICES, ACCOUNT_CHOICES and LIMITATION. Runtime validation fails closed for unsupported result/action kinds.

Limits: two worker threads; at most four running/queued operations; one conflicting contextual operation per session; 32 runs/session; eight turns/run; 24 retained request receipts/run; eight Core reads/turn, each at most three seconds, within 30 seconds including queue time; 15-minute logical idle expiry. Invalid queue requests do not consume a new start identifier. No automatic eviction/replay of pending trusted transactions. Expiry is checked on access; data remains bounded session-local memory under the existing session lifecycle, not a background physical-erasure guarantee.

Scope choices are opaque offered IDs bound to session/run/context/version. Each choice is revalidated against Core before selection. An exact replay uses the original stored outcome before fresh version checks; subsequent GET retrieves current run state. A reused key with different input is rejected. No model-supplied ID, URL or arbitrary tool name is accepted.

Core reads do not hold the session lock. Stop suppresses late publication and further reads; an already-issued Core HTTP read can finish within its deadline. If the initial response was lost, the browser retains its request ID and offers recovery of that original read, rather than submitting a fresh task blindly. Refresh discards browser conversation state; it does not automatically replay a business action. Existing trusted registration/order recovery identifiers are not removed.

Explicit scope changes use existing quote-review invalidation, clear dependent workspace selections through the established lifecycle and synchronize the parent UI. Unsaved edits keep Stay/Discard protection. Manual controls are paused while an inline scope change is running. Terminal cards are published only after an authoritative workspace-version check. Normal reads do not reselect the customer/account or increment context.

Customer search pagination uses the existing API's `hasMore` and asks for refinement; account pages use opaque server-held cursors and explicit Load more. Out-of-page selected accounts are searched within the bounded read budget and reused only if the verified snapshot still agrees. A changed account snapshot requires explicit review. Very large/deep account collections may reach the read/turn limit and require a narrower/manual workflow; the assistant reports a limit/failure rather than claiming an unverified account is valid.

## 3. Executed verification

| Check | Result |
|---|---|
| Agent unit/ASGI suite from `ai-agent/`: `.venv/bin/python3 -m unittest discover -s tests -q` | **129 passed**, including 26 controller and four HTTP tests plus 99 existing tests |
| Frozen intake/contract/replay tests | **20 passed**; Task 1–2 artifacts and scored failures preserved |
| Customer route tests | **3 passed** |
| `npm run build` from `chatbot-ui/` | TypeScript and production Vite build passed |
| `node integration-tests/run-m4.mjs --poc3-contextual` with documented JDK17/PG paths | Real disposable Core/gateway/PostgreSQL and browser passed with Ollama unreachable |
| Gateway assertions | **62 HTTP assertions** in the final saved evidence, including unique/duplicate customer choices, explicit account selection, account reuse, replay, foreign run/forged choice, stale context, conflict and strict ingress |
| Browser | Actual production React UI, desktop/390px, inline account pagination, selected account on page 2, no redundant context version change, workflow choice, legacy composer, stale server context, keyboard focus and pending-order key preservation passed |
| Database effects | Customer/address/account/draft/creation-transaction counts unchanged after fixture setup and test execution; normal authorized lookup audit intentionally remains enabled |
| Cleanup | Owned Core/gateway/Vite/Chrome stopped, owned profile removed and disposable database removal verified by runner |

Controller tests exercise cancellation while a read is in flight, session-lock availability, stale context publication rejection, unexpected late exception after cancellation, exact replay without a second selection, changed upstream customer/account snapshots, closed read capability, invalid Core data, no-match, queue saturation and expiry. HTTP tests cover real ASGI request parsing, cookie/origin, strict schemas, invalid UUID/control/surrogate, duplicate JSON and byte limits. These are foundation tests, not claims that all 76 planned domain acceptance specifications have passed.

During development, the first integration run exposed a false compound classification when a customer name and product request contained “and”; contextual customer naming is now separated from an explicit second customer-search objective, with the original Hindol wording covered by a regression test. A later duplicate-name test initially polled with the wrong session cookie and correctly received 404; the harness now uses its owner cookie. Early TypeScript narrowing and FastAPI lifecycle API mismatches were corrected before the final pass. Initial failed runs also cleaned their disposable resources. No failed model experiment was overwritten or retuned.

The final changed-account-version guard is covered by its targeted controller test; it does not alter the successful unchanged-account path exercised by the saved integration run. Full P3-M15 regression, live Gemma quality rerun, human handling-time measurement, cross-browser/screen-reader audit and independent human review were not performed.

## 4. Evidence and review

- [Gateway evidence](../../integration-tests/evidence/ca-tasks-3-5-gateway.json)
- [Browser evidence](../../integration-tests/evidence/ca-tasks-3-5-browser.json)
- [Actual desktop panel](../../integration-tests/evidence/ca-tasks-3-5-desktop.png)
- [Actual 390px panel](../../integration-tests/evidence/ca-tasks-3-5-390px.png)

Author review: no unresolved Critical/High finding identified in the delivered scope-preparation slice after the targeted fixes and checks. Verification gaps above remain explicit. This is author review, not independent human review. Domain answer safety and the failed Task 2 intake quality gates are not declared passed by these foundation tests. All seven deferred legacy findings and unrelated M14/customer-workspace/M15 gates retain their previous status.

## 5. Deployment and next action

No migration or Core rebuild is required for this slice. To use it in the live demo, restart the owner's FastAPI agent and refresh/restart the UI using the rebuilt frontend. Those live processes were not controlled during this work. Core CRM can continue on its existing build for these unchanged customer/account APIs.

Owner acceptance and independent review remain pending. The next planned package is tasks 6–8: customer workflow adaptation, deterministic invoice answers and actual inline Product Advisor needs confirmation/matching. Task 9–10 add billing/order investigations. Do not start them automatically. Voice remains parked. No Git branch, commit or push was performed.
