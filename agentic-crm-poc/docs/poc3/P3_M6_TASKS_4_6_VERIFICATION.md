# P3-M6 tasks 4–6 verification

13 December 2026. Local implementation on `poc3-development`; no commit or push in this task.

## Delivered

- V006 keeps operational assignment dates and fixed-two-decimal agreed prices on each product instance. Core reads those snapshots and their catalog revision without recomputing them from the current catalog. A disposable test publishes a later catalog revision and verifies the existing subscription still reports its earlier revision and ₹554.60 agreed base-plan charge.
- Core CRM serves ordinary-token, account-scoped subscription list and detail reads. The list has limit 1–50 and a customer/account-bound cursor. Detail returns the parent, current base, all assigned children including terminated historical base plans, account, intervals and agreed prices. A read transaction uses a consistent snapshot.
- The FastAPI gateway requires the selected customer and an offered account in the demo session before forwarding either read. React Customer 360 shows subscriptions under each account; `/poc3/subscriptions` shows the selected account's list and detail. These paths make no model call or business write.

## Executed checks

- `npm run build` in `chatbot-ui` and offline Java 17 `mvn -o -DskipTests package -q` in `crm-backend`: passed.
- `node integration-tests/run-m4.mjs --poc3-m6-read` with `PGHOST=127.0.0.1`, `PGPORT=5432`, Java 17: passed against a verified disposable PostgreSQL 17.12 database. The runner applied V004–V006 and synthetic inventory only in that database, then removed it and stopped its services.
- Core test: two subscriptions on one account, one on another, empty customer, pagination, foreign-account/detail denial, ordinary/trusted credential separation, history and price stability after catalog revision. Gateway test: customer/account selection, cross-account and foreign-session denial with Ollama unavailable. Browser test: live Customer 360 and subscription detail at desktop and 390 px without horizontal overflow. Screenshots: [Customer 360](../../integration-tests/evidence/poc3-m6-customer360-desktop.png), [desktop detail](../../integration-tests/evidence/poc3-m6-subscription-detail-desktop.png), [390 px detail](../../integration-tests/evidence/poc3-m6-subscription-detail-390px.png).
- OpenAPI YAML parsed; `git diff --check` passed. The existing 58 agent unit tests passed before the final UI date-label edit; no agent code changed afterward.

## Open scope

M6 tasks 7–8 and independent human review remain pending. V006 is not applied to the user's demo database, so the currently running application cannot show this inventory until an authorized migration and rebuilt service deployment. The synthetic inventory fixture is test-only. No live subscription was activated or changed.
