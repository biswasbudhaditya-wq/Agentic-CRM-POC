# P3-M7 tasks 4–5 — Product Advisor capability and gateway

**Date:** 13 December 2026. **Authority:** the project owner explicitly directed tasks 4 and 5 after reviewing the [iteration-3 standalone result](P3_M7_ROOT_CAUSE_RERUN.md). This is the Gate A disposition for bounded integration. Tasks 6–8, a wizard UI and independent human code review remain pending. No Git commit/push or live demo database change was authorized or performed.

## Implemented

- [ProductAdvisor](../../ai-agent/agent/product_advisor.py) is an isolated, read-only capability. Ollama receives one exact `submit_needs` tool and a bounded untrusted utterance. It cannot select a product or call quote/order/inventory actions. Malformed, repeated or unauthorized tool proposals become inconclusive. A model suggestion stays unconfirmed until the CSR sends structured needs. Clarification questions prioritize missing type, line data, budget, family consent/quota and roaming details. The runtime records actual `AI_ASSISTED`, `DETERMINISTIC` or `MANUAL_FALLBACK` mode.
- [The session](../../ai-agent/agent/sessions.py) owns one advisory run, needs version, selected customer/account context version, current Core candidate aliases, 15-minute idle expiry, active-time and call budgets. Account/customer changes clear it. In-flight model/CRM results are discarded after a context change. Answers increment the version, clear candidates and clear any active quote summary. Eight model calls, eight CRM reads, 30 seconds active, 8 seconds per model request, 3 seconds per CRM request and a conservative 6,000-byte input cap are enforced.
- [The gateway](../../ai-agent/agent/main.py) now exposes start, answer, recommend and read routes under `/api/product-advisories`. It uses the existing demo cookie, origin protection and error envelope. Structured needs are strictly checked against the selected account; Core CRM supplies revision, deterministic qualification/rank, `CND-` aliases, benefits and exact gross prices. The gateway rejects malformed candidates and any hard-budget excess. Evidence maps aliases to Core benefit text, charge codes and gross totals. No model text is used as authoritative product or price content.
- Explicit `/api/quotes` may bind to the current advisory run/version and one offered configuration. Core still requalifies and reprices. A later needs correction or scope change makes the advisory-bound quote unavailable through the gateway (`409 STALE_QUOTE`). The persisted Core quote row is not revoked; M8 order acceptance must enforce the same binding. Legacy M5 quote requests without advisory fields continue to work.

## Verification

| Check | Observed |
|---|---|
| Full agent tests | 84/84 passed, including 12 new Advisor tests for schema, no trusted tool, outage fallback, late reply, stale scope, correction, quote-summary invalidation, hard/soft budget labeling, foreign alias and Core failure. |
| Model-offline gateway on verified disposable PostgreSQL/Core | Passed session ownership, stale version, current quote binding, revisioned Core match, real model outage, deterministic fallback and business-table no-write checks. One quote row appeared only after the explicit quote POST. Advisory audit count stayed unchanged after the legacy customer lookup. [Evidence](../../integration-tests/evidence/poc3-m7-task45-gateway-20261213.log). |
| Warm local Gemma + gateway on verified disposable PostgreSQL/Core | Passed one live need extraction, explicit structured confirmation, Core-ranked POST-499 with ₹588.82 recurring gross, and no advisory business write. [Evidence](../../integration-tests/evidence/poc3-m7-task45-live-chat-warm-20261213.log). |
| M3 workspace regression | Passed customer/account selection, stale context, session isolation and switch reset. |
| M5 quote gateway/browser regression | Passed existing deterministic match, quote preview/create/read, desktop and 390 px checks. |
| Source/syntax | Python compilation, Node syntax and `git diff --check` passed. |

Each integration mode verified the disposable Core JDBC binding before tests, used the existing V001–V006 sequence and fictional CAT-DEMO-1 seed, and removed the database and stopped services. No live demo record was changed.

## Findings and next gates

| Severity | Finding and impact | Disposition |
|---|---|---|
| Medium | Two initial live gateway attempts returned safe `MODEL_UNAVAILABLE` at the 8-second ceiling. An ordinary generate warm-up also failed to prevent this once; a chat warm-up with the runtime's 8192-token context preceded a successful 3.6-second integrated inference. [Cold failure](../../integration-tests/evidence/poc3-m7-task45-live-cold-failure-20261213.log), [generate warm-up failure](../../integration-tests/evidence/poc3-m7-task45-live-generate-warm-failure-20261213.log). Cold-start/queue latency remains a measurable suitability risk; the runtime limit was not raised. | Keep explicit fallback and measure cold/warm latency in task 7. Do not claim an always-available AI path. |
| Medium | The demo session cookie is not authenticated CSR identity. Advisory quote staleness is enforced in this gateway, while the persisted Core quote remains `OPEN` and the existing manual M5 quote route is separate. | M8 must enforce exact quote/needs binding at order submission. Production authentication remains outside this PoC slice. |
| Low | Message-based corrections intentionally return unconfirmed suggested needs and require a structured confirmation; the new wizard is not built yet. | Implement the review/confirmation form and user-facing error states in task 6. |

The gateway is implemented and locally verified for tasks 4–5. This is not completion of P3-M7; task 6 UI, task 7 broad regression/comparative verification, task 8 handoff and independent review remain. The original 36-case standalone result is preserved and is not re-scored by the single live gateway check.
