# Product readiness and budget retention — 21 December 2026

Owner authorized fixing the Avisek request failure after a read-only reproduction confirmed that `budget is within 899` was lost by fallback extraction. Tracked as SNAG-009.

## Corrections

- `ai-agent/agent/explicit_needs.py`: version 2 recognizes explicit budget ceilings (within/up to/not more than/no more than/at most), preserving the exact amount, recurring basis and mandatory ceiling. Negative/malformed precision, ambiguous ranges, conflicting amounts and unsupported currencies remain unknown. A tax-inclusive interpretation still requires explicit review.
- `product_advisor.py`: managed-model preparation waits at most 12 seconds within the existing 30-second active budget, preserving inference/read allowance and checking session/context/advisory version. Locks are released during waits. The same handling covers direct Advisor start/message answers. Failed follow-up extraction now retains explicit fallback needs instead of replacing them with an empty object. Late results beyond the active limit are still discarded.
- `contextual_commercial.py`: loading progress, clearer fallback title/explanation, full needs review and an explicit read-only preparation retry. Retry requires the current unconfirmed MODEL_LOADING advisory and exact binding. Existing owned actions/context/run/advisory versions and receipt replay prevent stale/foreign or duplicate execution. Cancellation/context changes suppress new inference and stale publication. Confirmation remains mandatory before Core matching; no quote/order action is added.
- `contextual_assistance.py` dispatches the new offered action; `contextualApi.ts` validates it. The generic UI loading message covers product and registration. Direct Advisor transport allows 35 seconds for the existing 30-second server allowance, avoiding a premature 20-second frontend timeout after cold preparation. [CA-CONTRACT-9](contextual-assistance-v9.openapi.json) is additive; V1–V8 remain unchanged.

## Executed verification

| Check | Observed result |
|---|---|
| `cd ai-agent && PYTHONDONTWRITEBYTECODE=1 .venv/bin/python -m unittest discover -s tests` | 334 PASS, including 14 new budget/readiness/HTTP tests |
| `cd chatbot-ui && npm run build` | TypeScript/Vite PASS; existing bundle-size advisory remains |
| Existing navigation/route tests | 10 PASS |
| Contract JSON/action-enum consistency | PASS |
| Real naturally cold Ollama, synthetic in-memory CRM | Initially unloaded; visible loading progress; 15305.58ms; AI_ASSISTED / CONFIRM_NEEDS; exact POSTPAID, one line, 45GB, BASIC, 899.00 RECURRING; unconfirmed; PASS |
| Real warm Ollama, same isolated request | Initially loaded; 3473.29ms; same exact needs and confirmation requirement; PASS |

The real-model command was `PYTHONDONTWRITEBYTECODE=1 PYTHONPATH=ai-agent ai-agent/.venv/bin/python ai-agent/experiments/product_readiness_probe.py`. Each probe used only two in-memory fake customer/account reads. Zero live CRM calls/database writes, matching attempts, quote saves or orders. Model/configuration/prompt/options were unchanged; no model unload/service restart was used to force a cold condition. These two targeted trials do not close earlier broad model-quality gates.

[Sanitized evidence and source hashes](../../integration-tests/evidence/product-readiness-20261221.json). Contract verification compares the additive V9 action delta against V8; V8 already contains three schema-only proposed actions absent from its implemented-action metadata, and those historical proposals remain unchanged. An initial over-strict equality check exposed that existing difference; the additive-delta checks pass.

New unit/HTTP coverage checks the owner's wording and ceiling variants, malformed/ranged/conflicting/non-INR budgets, initial/follow-up retention, cold/warm preparation, loading progress and lock availability, explicit retry/replay, stale advisory/foreign/context rejection, cancellation and deterministic confirmation without inference. The first full run caught a late-result discard regression caused by prefilled needs; the active-limit branch was corrected and the full suite rerun. One new stale-context test initially expected a readable stale run; it was corrected to assert the existing 409 and suppressed cards. Final tests pass without weakening those guards.

## Rendered UI check

CUA native Chrome operated a separate loopback frontend with every API mocked. With a valid synthetic fallback response, the pane showed a clear loading title, POSTPAID, one line, recurring budget 899.00, data 45 and At least Basic, an unchecked review acknowledgment, disabled confirmation and visible **Retry AI product preparation**. Native focus/screenshot verified the budget/data fields. No dash-only result appeared in this fixture. Initial preview setup omitted manual customer/account reads and used a non-UUID unit-test trace; those fixture issues were corrected before the successful check. They were not live application failures.

The added preview tab was closed and the owned preview server stopped. Owner browser context/services were not deliberately changed or restarted; frontend hot reload may apply source changes naturally. Backend retry behavior was verified by unit/ASGI checks; the static UI fixture did not execute retry against live services. Owner live acceptance and independent review remain pending.

## Owner deployment and retest

1. Resolve any pending/uncertain CRM confirmation. Restart the AI agent with its usual environment, including the voice flag if required, and refresh the rebuilt frontend. Core restart and database migration are unnecessary.
2. Select the verified Avisek customer and active postpaid account. Submit the original request unchanged.
3. A cold model may briefly show loading; successful extraction reaches needs review with 899.00 recurring, one postpaid line, 45GB and Basic OTT. If still loading, those explicit needs remain and retry is offered.
4. Confirm whether 899 includes tax and 45GB is a minimum, correct fields if needed, then explicitly confirm needs to match. Preparation alone must not match, save a quote or create an order.
5. Test Stop/context change during preparation and explicit retry/repeated click; old context/results must not execute in a new scope.

The separate `Find the customer name of the Avisek` lookup-phrase gap and SNAG-007 general family catalog routing were not remediated here. All earlier AI/voice/evaluation/human and release limitations retain their prior status. No Git commit/push or M15 work was performed.
