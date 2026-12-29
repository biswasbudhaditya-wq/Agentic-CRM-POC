# Agentic Telecom CRM

**Registration discard — 29 December 2026:** New-customer forms, including inline AI registration, now offer **Discard registration** → **Keep registration / Discard registration** confirmation. Confirmed discard cancels the saved draft and clears the form and its assistance references; subsequent queries/reloads do not restore it. Pending registration confirmations retain their recovery path and block discard. Restart rebuilt **Core CRM and the AI agent**, then refresh `/poc3`; resolve pending confirmations before restarting the agent. No migration is needed. Owner services and existing demo records were left untouched. [Verification and retest](docs/poc3/P3_REGISTRATION_DISCARD_VERIFICATION.md).

**Voice composer update — 29 December 2026:** AI Assistance now has a microphone icon inside its textbox; click to record and click the red stop icon to finish. Review/insert the transcript, then Ask separately. Refresh `/poc3` to load this frontend change; no Core/agent restart or migration is required. [Verification and screenshots](docs/voice/VOICE_MICROPHONE_VERIFICATION.md).

**Module-boundary corrections delivered — 28 December 2026:** Analytics now uses controller → service → repository with the existing restricted reporting transaction. Fulfilment delegates resource, synthetic billing/service and product inventory mutations to their owners inside its existing atomic transaction. Builds, analytics/API/browser parity, eight fulfilment scenario groups, claim/restart/race, legacy registration/accounts, billing/order diagnosis and subscription-journey checks pass on disposable fixtures. [Verification, source mapping and evidence](docs/poc3/P3_MODULE_BOUNDARY_VERIFICATION.md). Restart rebuilt **Core CRM** to load this extraction; it needs no migration, new settings or AI-agent restart. Earlier pending SNAG-001/002 agent/UI deployment instructions below still apply if those changes have not yet been loaded. Owner live services were left untouched; independent review/owner acceptance remain pending.

**Latest targeted fixes — SNAG-001/002:** Mobile customer search now requires exactly ten digits in the textbox, gateway and Core. New-customer registration shows neutral context and clearly labels any retained AI Assistance workspace as belonging to other tasks. Registration mobile rules are unchanged. Core has been rebuilt; restart Core CRM and the AI agent with your existing settings, then refresh `/poc3` to load these fixes. Resolve pending confirmations before an agent restart. No migration is needed. Owner services were left running untouched. [Verification and retest steps](docs/poc3/P3_MOBILE_SEARCH_REGISTRATION_CONTEXT_VERIFICATION.md).

**Current live UI — Cobalt & Navy (17 December 2026):** The owner-approved palette is implemented across all live PoC 3 screens: navy navigation, cobalt actions, white cards/light gray canvas and cyan assistance accents. Refresh `/poc3` to load it. This frontend delivery needs no Core/agent restart or database migration. UI build, route tests and disposable workspace/voice browser checks passed. [Verification and screenshots](docs/poc3/P3_COBALT_THEME_VERIFICATION.md). This supersedes the earlier green/yellow appearance described in historical handoffs below; existing AI/voice/human acceptance gates remain unchanged.

PoC 1 demonstrates local customer search and registration. PoC 2 adds billing investigation. PoC 3 now includes multi-account Customer 360, a hybrid workspace, catalog and rate plans, deterministic/AI-assisted plan matching, quotes, subscription inventory, trusted ordering, synthetic resources and deterministic simulated fulfilment, order/billing diagnosis and measured evaluation analytics. The M14 dashboard is implemented and author-verified; its live archive setup and owner acceptance remain pending. See the [PoC 1 release summary](docs/POC1_RELEASE_SUMMARY.md), [implemented architecture](docs/ARCHITECTURE.md), [PoC 3 plan](docs/poc3/POC3_IMPLEMENTATION_PLAN.md) and [M14 handoff](docs/poc3/P3_M14_VERIFICATION.md).

**Latest local quality delivery (17 December):** [AI quality verification and gate dispositions](docs/poc3/P3_AI_QUALITY_VERIFICATION.md). Original extraction now10/10,60/60; new eight-case author panel8/8; inspected broader panel still has one invalid reply. General LLM intake is rejected; deterministic scope/choice guards remain. Billing uses revision-bound evidence and a deterministic largest-first read before subsequent AI; hybrid74/75 versus rules75/75, with failed raw-model priority retained. **V011 was subsequently authorized and applied to the live local database on17December2026:58account revisions, seven enabled triggers, backup and unchanged billing rows verified. Restart the rebuilt Core/agent if they are running older code; no services were restarted by the migration.** [Live migration evidence](integration-tests/evidence/v011-live-migration-2026-12-17.json). This supersedes earlier feature-specific “no new migration” notes for the combined updated build. The quality implementation did not change live services; the subsequent V011 migration added revision metadata only. Independent/human acceptance remains pending.

Run the commands below from inside `agentic-crm-poc/` in the checkout. The verified environment used JDK 17, Maven 3.9.16, Python 3.14.6, Node.js 24.16.0, npm 12.2.3, PostgreSQL 17.12, and Ollama 0.32.5. Use separate terminals for the long-running services.

## Local Core CRM database

Start PostgreSQL on `127.0.0.1:5432`. On a fresh PostgreSQL instance, connect to the `postgres` maintenance database as a local administrator and run the following once. The `\password` command prompts for the application password.

```sql
SET password_encryption = 'scram-sha-256';
CREATE ROLE agentic_crm_app LOGIN;
\password agentic_crm_app
CREATE DATABASE agentic_crm_poc;
REVOKE CONNECT ON DATABASE agentic_crm_poc FROM PUBLIC;
GRANT CONNECT ON DATABASE agentic_crm_poc TO agentic_crm_app;
```

For password-authenticated local runs, configure PostgreSQL's loopback rule in `pg_hba.conf` for `agentic_crm_poc` and `agentic_crm_app` to use `scram-sha-256`, then reload PostgreSQL.

Create two files outside the checkout in `$HOME/.config/agentic-crm-poc/`, each with permissions `0600`. In `db.env`, set `CRM_DB_URL` to `jdbc:postgresql://127.0.0.1:5432/agentic_crm_poc`, `CRM_DB_USER` to `agentic_crm_app`, and `CRM_DB_PASSWORD` to the password entered above. In `service.env`, set distinct `CRM_TOOL_TOKEN` and `CRM_TRUSTED_ACTION_TOKEN` values, each generated with `openssl rand -hex 32`. Use shell assignment syntax and quote values where needed. Load both files in the Core CRM terminal.

```sh
set -a
. "$HOME/.config/agentic-crm-poc/db.env"
. "$HOME/.config/agentic-crm-poc/service.env"
set +a
```

[Spring Boot configuration](crm-backend/src/main/resources/application.yml) reads the database variables. The agent uses only the service tokens and its API configuration.

## Initialize the PoC schema

For a fresh local `agentic_crm_poc` database, run from the project root as the local database owner. The migration grants the existing `agentic_crm_app` role the required table privileges. Add the local PostgreSQL tools to PATH before running these commands.

```sh
psql -X -h 127.0.0.1 -d agentic_crm_poc \
  -v ON_ERROR_STOP=1 --single-transaction \
  -f database/migrations/V001__create_crm_tables.sql \
  -f database/seed/seed_demo_customers.sql
```

Apply V001 once per database. To reseed, run only the seed file with `--single-transaction`. It adds missing fixture rows and preserves existing fixture rows. The expected initial dataset is 50 customers, 50 primary addresses, and 50 default billing accounts. Registration drafts, creation transactions, and audit events start empty.

The current Core CRM build requires `database/migrations/V003__extend_billing_accounts.sql` followed by `database/migrations/V003_1__number_public_references.sql` before startup. In a **new disposable database**, apply V001, V002 when billing evidence is needed, V003, then V003_1; seed before V003_1 so its reserved `CRM-000001`–`CRM-000050` and `BA-000001`–`BA-000050` references initialize the counters. Apply each migration once with `psql --single-transaction`. V003_1 converts any existing nonnumbered customer/account references and stores the old-to-new mapping. On 11 December 2026, the verified `agentic_crm_poc` demo database was backed up and upgraded atomically through V003_1; do not reapply those migrations there.

## Run Core CRM

After loading the database settings above, run this from the project root:

```sh
cd crm-backend
export JAVA_HOME="$(/usr/libexec/java_home -v 17)"
mvn package
"$JAVA_HOME/bin/java" -jar target/crm-backend-0.1.0-SNAPSHOT.jar
```

In another terminal, run `curl -i http://127.0.0.1:8080/api/health`. The endpoint returns HTTP 200 with `{"status":"UP"}` when the application can query PostgreSQL. A failed connection returns HTTP 503 with code `DATABASE_UNAVAILABLE`.

Customer search and details require the backend's `CRM_TOOL_TOKEN` in the Authorization bearer header and an `X-CSR-Session` header. Use the same token in an authorized local caller's environment. From the project root, run `node integration-tests/customer-read-smoke.mjs` against a running backend with the fictional fixtures and the same token.

To load all Core CRM requests into Apidog, import [core-crm.openapi.yaml](docs/core-crm.openapi.yaml) via **Settings → Import Data**. Use the included local server URL. Configure the tool and trusted action bearer tokens locally, and reuse the same `X-CSR-Session` value across draft, confirmation, and transaction requests.

## Registration drafts

Use the tool bearer token and one CSR session reference for `POST /api/customers/validate`, `GET /api/drafts/{id}`, and `PATCH /api/drafts/{id}`. The smallest draft request is `{"attributes":{}}`. Read the returned version before editing. Use the separate `CRM_TRUSTED_ACTION_TOKEN` for `POST /api/drafts/{id}/duplicate-review`, with the same CSR session reference and the current candidate IDs. See the [API contracts](docs/API_CONTRACTS.md), Sections 2.2 and 2.3, for request shapes.

The [draft smoke test](integration-tests/registration-draft-smoke.mjs) requires a disposable, seeded database named `agentic_crm_phase4_test_*`. Configure the running backend to use that database. Run the test with `CRM_TEST_DB`, both service tokens, and optionally `CRM_API_URL` and `CRM_TEST_PSQL`. The test operator needs database-owner access to change expiry and candidate fixtures.

## Confirm registrations and recover a result

Use the trusted action bearer token and owning `X-CSR-Session` to call `POST /api/customers` with the reviewed `draftId` and `version`, a caller-generated UUID `transactionId`, and a separate UUID in the `Idempotency-Key` header. Save the two UUIDs before sending. A successful confirmation returns HTTP 201 with both the customer and default billing account identifiers.

If the response is lost, use the tool bearer token and the same session to call `GET /api/transactions/{transactionId}`. If no result is visible, retry the original confirmation with the same body and key. An identical successful replay returns the original HTTP 201 result.

Run the [confirmation smoke test](integration-tests/customer-confirmation-smoke.mjs) against a disposable, seeded database named `agentic_crm_phase5_test_*`. Configure the running backend for that database and set `CRM_TEST_DB`, both service tokens, and optionally `CRM_API_URL` and `CRM_TEST_PSQL`. The test operator needs database-owner access to simulate expiry, candidate changes, and failed writes.

## Run Ollama and the agent

Start `ollama serve` if Ollama is idle. In another terminal, run `ollama pull gemma4:e4b`. In the agent terminal, run from the project root:

```sh
set -a
. "$HOME/.config/agentic-crm-poc/service.env"
set +a
cd ai-agent
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python -m uvicorn agent.main:app --host 127.0.0.1 --port 8000
```

Send `GET http://127.0.0.1:8000/api/health` to check the agent process. It returns HTTP 200 with `{"status":"UP"}` and an `X-Correlation-Id` response header. This liveness check succeeds independently of Core CRM and Ollama.

Override the local service URLs with `CORE_CRM_BASE_URL` (default `http://127.0.0.1:8080/api`) and `OLLAMA_BASE_URL` (default `http://127.0.0.1:11434`) before starting the agent.

### Test CSR sessions and reads

Start the agent with the same `CRM_TOOL_TOKEN` configured on Core CRM. Send `POST /api/session` with an empty body. Keep the returned `crm_session` cookie for `GET /api/drafts/{id}` and `GET /api/transactions/{id}`. The demo session lasts 3,600 seconds from creation by default. Use `CRM_SESSION_TTL_SECONDS` to change the lifetime and `CRM_UI_ORIGIN` to change the accepted browser origin (default `http://127.0.0.1:3000`). Browser traffic uses the UI's same-origin proxy.

Run [agent-session-smoke.mjs](integration-tests/agent-session-smoke.mjs) with both services running against a disposable Core CRM database. Use a test port for Core CRM, such as 18080. Set `CORE_CRM_BASE_URL`, both fixture service tokens, and optionally `AGENT_TEST_BASE_URL`. Set the same short `CRM_SESSION_TTL_SECONDS` for the agent and test process to exercise expiry. The test creates its draft and transaction fixtures directly through the disposable Core CRM instance.

### Test agent chat

With the agent, Core CRM, and local Ollama running, open a session and send `POST /api/chat` with the session cookie and a JSON body such as `{"message":"Search for existing customers named Priya Sen."}`. The response includes a message and structured results from Core CRM. Use a returned customer ID with `GET /api/customers/{id}` and the same cookie to select that customer. The default model is `gemma4:e4b`. Set `OLLAMA_MODEL` before starting the agent to use a different installed model.

Run `.venv/bin/python -m unittest discover -s tests -v` from `ai-agent/` for tool validation and session guards. Run [agent-chat-smoke.mjs](integration-tests/agent-chat-smoke.mjs) against a seeded disposable Core CRM instance on a test port, with `CORE_CRM_BASE_URL` and optionally `AGENT_TEST_BASE_URL` set. The smoke test exercises search, selection, and draft registration through live Gemma.

### Test trusted agent actions

Start the agent with the same `CRM_TRUSTED_ACTION_TOKEN` configured on Core CRM, alongside the distinct `CRM_TOOL_TOKEN`. Send `POST /api/drafts/{id}/duplicate-review` or `POST /api/drafts/{id}/confirm` to the agent using the owning `crm_session` cookie. For confirmation, send the reviewed `version` and a UUID `transactionId` in the body, and a separate UUID in the `Idempotency-Key` header. Keep both UUIDs for recovery. The agent attaches the trusted token when calling Core CRM.

Run [agent-trusted-actions-smoke.mjs](integration-tests/agent-trusted-actions-smoke.mjs) with a disposable Core CRM on a test port and the agent's `OLLAMA_BASE_URL` pointing to an unavailable local endpoint. Use the same `CORE_CRM_BASE_URL` and `CRM_TOOL_TOKEN` for the test process. Set `AGENT_TEST_BASE_URL` if the agent is on a different test port.

### Test confirmation recovery

The [agent recovery smoke test](integration-tests/agent-recovery-smoke.mjs) starts its own agent and loopback fault simulators. Point `CORE_CRM_BASE_URL` at a fresh, seeded, disposable Core CRM database served on a test port and export both Core CRM service tokens. From the project root, run `node integration-tests/agent-recovery-smoke.mjs`. The test drops a successful response after Core CRM commits, then checks that lookup and an explicit same-key retry return the original customer and billing account.

## Run the CSR chat workspace

Start Core CRM, Ollama, and the agent using the instructions above. The default agent address is `127.0.0.1:8000`. From the project root, run:

```sh
cd chatbot-ui
npm ci
npm run dev
```

Open `http://127.0.0.1:3000`. The workspace opens a CSR session automatically. Once it shows **Session active**, send a message such as `Find Priya Sen` to search the seeded demo data. If the session expires, **Start new session** clears the transcript and opens a fresh session.

The PoC 3 manual customer workspace is at `http://127.0.0.1:3000/poc3`. With Core CRM and the agent running, it can search and select customers, show Customer 360 with billing accounts, create/edit/review/confirm registration drafts, and create another billing account from the selected customer's **Accounts** screen. Its gateway calls do not invoke Ollama. Use only fictional customer details and `DEMO-` identity references. Registration confirmation writes a customer and its default account; a lost response is checked by transaction ID and retried only with the saved key in the original session. Additional account creation is a separate trusted action: review the type, confirm once, and on an uncertain response explicitly retry only the saved request. It does not change the default account or create a subscription. Subscription and order panels indicate unavailable domains. The workspace currently opens an anonymous demo CSR session, so it is for loopback PoC use and does not authenticate a real user.

P3-M3 tasks 1–4 add a server-owned context bar and optional contextual assistant to `/poc3`. Customer/account selections use `/api/workspace` and versioned `/api/workspace/selection`; a new search clears dependent scope. The Accounts screen can explicitly select an account. The assistant uses the same demo session and may search customers or prepare a draft through the existing bounded chat handler; it cannot confirm a registration or create an account. Manual actions remain available when Ollama is offline. Restart the FastAPI agent from current source before trying these new routes. The original `/` chatbot and billing mode remain available.

P3-M3 also clears displayed customer/account context when the demo session expires while preserving pending transaction references for explicit recovery in the original session. Request lifecycle events are logged with fixed operation names, assigned/actual route mode, status, duration and correlation ID; no customer identifier, raw request body, conversation or credential is logged by this event recorder. These are machine interaction timings, not measured CSR handling time. Run `node integration-tests/run-m4.mjs --poc3-m3-workspace` and `--poc3-m3-session` with the documented disposable PostgreSQL prerequisites to verify scope and expiry.

For M3 browser checks, build the UI and start the disposable `--poc3-m2-browser` runner described below. Pass its printed origin to `CRM_TEST_UI_ORIGIN=http://127.0.0.1:<printed-port> node integration-tests/poc3-m3-live-browser.mjs` for live customer/account scope and narrow-layout checks. `node integration-tests/poc3-m3-ui-check.mjs` checks the built preview at port 4173 with mocked gateway responses, including assistant keyboard focus and model-outage fallback. Both scripts launch local headless Chrome and save synthetic screenshots under `integration-tests/evidence/`.

The static layout preview remains at `http://127.0.0.1:3000/poc3-preview`; it makes no CRM or model calls and cannot create records. Its accounts page is only a layout preview. The existing chatbot remains at `/`.

P3-M4 catalog browsing is at `http://127.0.0.1:3000/poc3/catalog` when Core CRM and the agent are running the current source. Browse active or retired definitions, effective dates, net charge periods and explicit compatible add-ons. Catalog browsing cannot buy or activate a service. The static screen preview is at `/poc3-catalog-preview` and needs no CRM session. On an isolated PostgreSQL test cluster, `node integration-tests/run-m4.mjs --poc3-m4-browser` verifies the live gateway and browser with Ollama offline; see [M4 verification](docs/poc3/P3_M4_VERIFICATION.md). The owner-authorized V004 and `CAT-DEMO-1` seed were applied to the local `agentic_crm_poc` demo database on 12 December 2026 after a backup; do not reapply V004 there.

P3-M5 deterministic plan matching is at `http://127.0.0.1:3000/poc3/match` with the rebuilt Core CRM, agent and UI plus V005 on the target database. Select a customer and billing account, enter a gross budget and confirmed line needs, review the exact recurring/first-period breakdown, then explicitly save a draft quote. Quote detail is `/poc3/quotes/:id`; M8 adds explicit trusted order confirmation there. Saving a quote alone does not submit an order or activate service. Matching and price preview work with Ollama offline. `/poc3-quote-preview` is a static layout preview without a CRM session. For disposable database verification, set `PGHOST`, `PGPORT` and Java 17 `JAVA_HOME`, then run `node integration-tests/run-m4.mjs --poc3-m5-api` and `node integration-tests/run-m4.mjs --poc3-m5-browser` separately. These modes apply V005 only to their verified temporary databases, clean them afterward and save synthetic browser images under `integration-tests/evidence/`. See [M5 verification](docs/poc3/P3_M5_VERIFICATION.md). The separately authorized V005 migration was applied to the user demo database on 12 December 2026 after a backup; do not reapply it there. Rebuild/restart Core CRM, the agent and UI to use the M5 routes in the live workspace.

P3-M7 standalone Product Advisor experiments are documented in the [original failed gate](docs/poc3/P3_M7_STANDALONE_GATE.md) (16/30 business, 5/6 safety), [guarded iteration 2](docs/poc3/P3_M7_GUARDED_RERUN.md) (19/30, 6/6 with an unconfirmed preference leak), and [root-cause iteration 3](docs/poc3/P3_M7_ROOT_CAUSE_RERUN.md) (30/30, 6/6 in the combined guarded workflow). Run iteration 3 on a verified disposable database with `node integration-tests/run-m4.mjs --poc3-m7-v3-mock` or `--poc3-m7-v3-live` after building Core CRM and setting `JAVA_HOME`, `PGHOST=127.0.0.1` and `PGPORT=5432`. The owner authorized M7 tasks 4–5: the bounded Advisor and session-scoped gateway now exist, with model suggestions requiring structured CSR confirmation and Core CRM retaining match/price authority. Verify with `node integration-tests/run-m4.mjs --poc3-m7-gateway` (model offline) and `--poc3-m7-gateway-live` (local Gemma). See [tasks 4–5 verification](docs/poc3/P3_M7_TASKS_4_5_VERIFICATION.md). The separate AI wizard is now at `/poc3/advisor`; verify its model-offline browser flow with `node integration-tests/run-m4.mjs --poc3-m7-wizard`. See [task 6 verification](docs/poc3/P3_M7_TASK_6_VERIFICATION.md). Deterministic M5 matching remains at `/poc3/match`. Task 7 integrated verification passed six paired Advisor/Core cases, one warmed live Gemma gateway case and M2–M6/PoC 1/2 regressions on disposable services; run `node integration-tests/run-m4.mjs --poc3-m7-integrated` to repeat the parity panel. See [task 7 verification](docs/poc3/P3_M7_TASK_7_VERIFICATION.md). Task 8 handoff and author-side findings are in the [M7 handoff](docs/poc3/P3_M7_TASK_8_HANDOFF.md). Independent human review and owner acceptance remain pending. The [M8 execution plan](docs/poc3/P3_M8_EXECUTION_PLAN.md) has tasks 1–8 implemented and author-verified. Run `--poc3-m8-capture`, `--poc3-m8-gateway` and `--poc3-m8-browser` through `integration-tests/run-m4.mjs` on disposable PostgreSQL after building Core CRM and UI. See [integrated verification](docs/poc3/P3_M8_TASK_7_VERIFICATION.md) and [handoff](docs/poc3/P3_M8_TASK_8_HANDOFF.md). The separately authorized V007 migration was applied to the local demo on 14 December 2026 after a backup; do not reapply it there. Core CRM and FastAPI were restarted with the rebuilt source after V007; both health routes and the M8 route registration were verified. Keep those local service sessions running for manual use. The owner accepted M8; independent human review and M8-R01–R03 follow-up remain deferred.

P3-M6 tasks 1–8 add the common operational inventory model and scoped reads. `product_inventory` holds subscription parents and base-plan/add-on children; family membership and agreed prices are separate scoped records. The application role can read but cannot insert or activate inventory in this slice. With `PGHOST`, `PGPORT` and Java 17 `JAVA_HOME` set as above, `node integration-tests/run-m4.mjs --poc3-m6-schema` checks V006 constraints, and `node integration-tests/run-m4.mjs --poc3-m6-read` checks history, account-scoped Core and gateway reads, and the live Customer 360 and `/poc3/subscriptions` browser views on verified disposable databases. See [full M6 verification](docs/poc3/P3_M6_VERIFICATION.md), including family inventory and legacy regression evidence. The owner-authorized V006 migration was applied to the user demo database on 13 December 2026 after a verified backup; do not reapply it there. The current Core CRM and agent include the M6 read routes, so no restart is needed for this migration. Live inventory has zero rows: `/poc3/subscriptions` can show the empty state, while populated example subscriptions remain in the disposable M6 runner and screenshots.

Run `node integration-tests/run-m4.mjs --poc3-m2-manual` with the documented disposable PostgreSQL test prerequisites to verify the model-offline gateway flow, lost account response replay, and database effects. For an isolated browser check, build the UI, run `node integration-tests/run-m4.mjs --poc3-m2-browser`, open the printed URL, and press Enter in the runner terminal to stop services and remove its verified disposable database.

Choose **View** on a search result to see the primary address and default billing account. To try registration, ask the agent to prepare a draft for a fictional customer with a full name, mobile number, synthetic `DEMO-` identity reference, and complete primary address. Supply corrections through chat. If the draft reports possible duplicates, review each candidate. Use **Record distinct customer** only after verifying that the draft describes someone else. An identity match blocks creation.

Review the displayed draft version and address, then click **Confirm registration** to create the customer. If the response is lost, **Check status** looks up the saved transaction reference. When Core CRM has no recorded result and the original session still owns the draft, **Retry confirmation** reuses the saved identifiers. The workspace preserves a pending reference across a refresh or session loss. Recovery requires the original session.

Set `AGENT_PROXY_TARGET` before starting Vite to use a different agent address. Run `npm run build` for TypeScript checking and a production bundle.

### Verify the chatbot workflow

Use a fresh migrated and seeded disposable Core CRM database on a test port. Point the local agent at that Core CRM instance and start Vite with its proxy targeting that agent. From the project root, run `node integration-tests/chatbot-workflow-smoke.mjs` with the test `CORE_CRM_BASE_URL`, `CRM_TOOL_TOKEN`, and optional `CRM_UI_ORIGIN`. The check exercises the frontend request functions through Vite with live Gemma and verifies the rendered card markup, stored recovery references, and CRM records. Verify keyboard and responsive behavior separately in a browser.

## Run M4 end-to-end verification

Build Core CRM with JDK 17 and run `npm run build` in `chatbot-ui`. Install the agent's virtual environment as shown above. Start local PostgreSQL and Ollama with `gemma4:e4b` installed. Use a local PostgreSQL operator login with `CREATEDB` and authority to assume `agentic_crm_app`. An administrator can grant those rights to a dedicated local test operator. Set its libpq connection variables in the runner terminal. The runner passes `PGPASSWORD` to the test JDBC process if password authentication is required. Set `CRM_TEST_PG_BIN` if `psql`, `createdb`, and `dropdb` are outside your PATH.

From the project root, with `JAVA_HOME` pointing to JDK 17, run:

```sh
node integration-tests/run-m4.mjs
```

The runner launches local test services, seeds disposable databases, and verifies the database used by each running Core CRM instance before any smoke-test writes. It runs the standalone CRM, agent, and bundled chatbot API suites, prints elapsed times and trace references, then stops its services and drops its test databases. The [M4 verification record](docs/M4_VERIFICATION.md) includes the separate Chrome run and sign-off evidence.

### Capture one synthetic customer search

With the same prerequisites, run `node integration-tests/run-m4.mjs --search-trace`. This mode submits one fixed Priya Sen fixture search through Vite and the real agent, Ollama, and Core CRM on an independently verified disposable database.

Open the `customer-search-trace-*.json` file printed by the command under `integration-tests/evidence/`. Read its numbered `steps` in order to see the initial chat text, exact Ollama request and response JSON, Core CRM query and result, and final agent reply. Each step names the relevant source files and functions. Browser handlers are source references because this mode sends the request through Vite without opening the browser. The runner writes the trace with owner-only permissions and Git ignores it. The capture is restricted to the synthetic scenario, and regular service logs still contain timing and outcome metadata.

### Run the 10-user customer search load test

With the same prerequisites, run `node integration-tests/run-m4.mjs --search-load`. The test opens 10 independent CSR sessions and submits randomized searches by name, mobile, or customer reference for 30 seconds. Each session waits for its response before sending another request. In-flight searches can finish after the submission window. The agent uses live local Gemma, and the runner provisions its own Core CRM database.

The runner prints the location of a timestamped JSON Lines log under `integration-tests/evidence/`. The log records each request outcome, correlation ID, latency, model and CRM tool timing, and PostgreSQL audit match. Its final summary includes latency percentiles and verifies that the load created zero customer registrations.

## Run one PoC 2 model experiment fixture

From `ai-agent/`, with local Ollama running and `gemma4:e4b` installed:

```sh
.venv/bin/python -m experiments.poc2_model P2-T03
```

Choose `P2-T01` through `P2-T06` from the [scenario matrix](docs/poc2/POC2_TEST_SCENARIOS.md#2-scenario-matrix). The runner sends a preselected synthetic account and bill comparison to Gemma and supplies all subsequent billing reads from in-memory fixtures. It prints tool choices, verified findings, INR amounts, timing, and a result scored against a separate expectation manifest. The CLI runs one fixture once. The full model evaluation is a separate P2-M1 task.

Run `.venv/bin/python -m experiments.poc2_model --tool-choice-pair` to run the two extra P2-P01 cases once. Both start with the same question, account, totals, and tool schemas. The JSON shows the expected and actual first lookup for each case. The pair passes only when both runs start with the larger cause and reconcile both increases.

Run `.venv/bin/python -m unittest discover -s tests -p 'test_poc2_model.py' -k Poc2SafetyTests -v` for the standalone safety checks. Scripted model replies and mock evidence exercise proposal validation, stopping limits, and partial or inconclusive outcomes without a connection to Ollama or Core CRM.

### Run the formal P2-M1 evaluation

From `ai-agent/`, run `.venv/bin/python -m experiments.poc2_evaluate --seed 42`. The evaluator checks local Ollama and the agent unit suite, then runs the 30-case panel and five extra same-tool pairs in seeded order. It prints progress and saves a timestamped JSON report under `integration-tests/evidence/` with the schedule, per-run traces, gate scores, and elapsed times. Exit code `1` indicates a failed gate or startup error. A failed gate still produces a report with every completed run.

## Verify the PoC 2 PostgreSQL schema and fixtures

Build Core CRM using JDK 17, then run from the project root against a loopback PostgreSQL test cluster. The test operator needs permission to create a disposable database and switch to the existing `agentic_crm_app` role and the billing reader role. Set `PGPORT` if the cluster uses a different port and `CRM_TEST_PG_BIN` if the PostgreSQL commands are outside `PATH`.

Create the billing permissions role once per cluster as an administrator, then run the isolated suite.

```sh
psql -X -h 127.0.0.1 -d postgres -v ON_ERROR_STOP=1 \
  -f database/roles/create_poc2_billing_reader.sql
node integration-tests/run-m4.mjs --poc2-m2
```

The suite applies `V001` through `V003`, grants billing reads, verifies the Core CRM JDBC binding, and seeds and checks the billing fixtures. It reruns PoC 1 customer search and registration confirmation against the upgraded database, then drops the database it created. Ollama and the agent are optional for this database milestone.

To provision a separate local PoC 2 database, first apply `V001` and the PoC 1 demo seed. As its owner, apply `V002`, `database/roles/grant_poc2_billing_read.sql`, and `database/seed/seed_poc2_billing.sql` with `psql -X -v ON_ERROR_STOP=1 --single-transaction`. Apply `V002` once per database. Rerun the billing seed on its own to check or restore the canonical fixtures. The billing group has no login. A dedicated Core CRM billing login can inherit it once the billing API is configured. [P2-M2 verification](docs/poc2/P2_M2_VERIFICATION.md)

## Run the standalone PoC 2 billing API

Provision a dedicated PostgreSQL login that inherits `agentic_crm_billing_reader`. Use SCRAM on the CRM database's loopback connections and restrict the login to that database. Set its default transactions to read-only. Store `CRM_BILLING_DB_URL`, `CRM_BILLING_DB_USER`, `CRM_BILLING_DB_PASSWORD`, and a distinct `CRM_BILLING_READ_TOKEN` in `$HOME/.config/agentic-crm-poc/billing.env` with permissions `0600`.

Load `billing.env` alongside `db.env` and `service.env` before starting Core CRM. The billing token enables the routes and requires the separate database configuration. In Apidog, use `BillingReadBearer` and `X-CSR-Session` from the Core CRM OpenAPI spec. Start with `GET /api/billing/customers?customerRef=CRM-000031`, then follow the returned customer and account IDs to the comparison and evidence routes.

To verify all billing routes, run `node integration-tests/run-m4.mjs --poc2-m3` with the P2-M2 test prerequisites and permission for the test operator to create and drop a temporary PostgreSQL login. The runner independently verifies both JDBC connections against the disposable database. [Core CRM OpenAPI](docs/core-crm.openapi.yaml) · [P2-M3 verification](docs/poc2/P2_M3_VERIFICATION.md)

## PoC 3 M1 billing accounts

Core CRM now exposes `GET /api/customers/{customerId}/accounts` with the ordinary tool token and `POST` on the same path with the trusted action token. The list accepts `limit` (1–50, default 20) and an opaque customer-bound `cursor`. The create body is `{ "type": "PREPAID", "transactionId": "<UUID>" }` with a separate UUID `Idempotency-Key` header and the owning `X-CSR-Session`. New accounts are nondefault, use the existing default billing address and do not create subscriptions. Save both UUIDs before sending; after an uncertain response, retry explicitly with the same body, key and session. See [the API specification](docs/core-crm.openapi.yaml) and [PoC 3 contracts](docs/poc3/POC3_API_CONTRACTS.md).

With JDK 17, a built Core CRM JAR, and a loopback PostgreSQL test cluster where the test operator can create disposable databases and a temporary billing login, run `node integration-tests/run-m4.mjs --poc3-m1`. The runner verifies Core CRM and billing JDBC bindings before writes, exercises account scope and idempotency plus legacy search/registration, and removes its database and temporary login. This does not require FastAPI or Ollama.

## Run a PoC 2 billing investigation

Give the agent the same `CRM_BILLING_READ_TOKEN` as Core CRM through its environment. For the generated local `billing.env` with an unquoted token, this command sets only the service token in the agent terminal.

```sh
export CRM_BILLING_READ_TOKEN="$(sed -n 's/^CRM_BILLING_READ_TOKEN=//p' "$HOME/.config/agentic-crm-poc/billing.env")"
```

Open a CSR session and send a billing objective to `POST /api/billing-investigations`. Use `POST /api/billing-investigations/{runId}/selection` with the returned version and choice. An explicit `useSelectedCustomer` uses the current workspace selection. The agent investigates positive comparisons with scoped billing reads and returns verified findings, unresolved changes, exact amounts, and evidence references.

Run `node integration-tests/run-m4.mjs --poc2-m4-intake` with the P2-M3 test prerequisites and the agent virtual environment. It uses scripted model replies and live disposable Core CRM and PostgreSQL. Run `node integration-tests/run-m4.mjs --poc2-m4-live` with local Ollama and `gemma4:e4b` for four representative investigations. The live runner writes sanitized outcomes and ordered steps to `integration-tests/evidence/`. [Agent API contract](docs/poc2/POC2_API_CONTRACTS.md#3-agent-interface-to-the-workspace)

## Use billing in the CSR workspace

Start Core CRM and the agent with the billing token, then open the Vite workspace. Choose **Billing investigation** and ask `Why did the bill increase for CRM-000034?`. Choose the matching customer to see the account, bill periods, charge changes, and supporting evidence. When a customer is already selected in **CRM agent**, check **Use selected customer** to investigate that account. **Start over** clears the current result and keeps the billing question available for editing. Leaving billing mode discards the local investigation view. A pending registration confirmation keeps billing mode locked until recovery completes.

For a latest bill lookup, ask `What is the latest bill amount for CRM-000039?` and choose the matching customer. The workspace displays the total, billing period, and invoice reference. CRM-000039 has one finalized invoice for INR 720.00. With **Use selected customer** checked, you can ask `What is my latest bill amount?`.

With the P2-M3 test prerequisites, the agent virtual environment, Chrome, and a built workspace, run `node integration-tests/run-m4.mjs --poc2-m5`. The test uses an isolated Chrome profile and disposable services. Set `CRM_TEST_CHROME_BIN` if the Chrome binary is outside the standard macOS application directory. [Workspace verification](docs/poc2/P2_M5_VERIFICATION.md)

## Prepare the PoC 2 integrated evaluation

Build Core CRM with JDK 17 and set up the local PostgreSQL test cluster and roles as for P2-M3. Use the agent virtual environment and start local Ollama with `gemma4:e4b` installed. From the project root, run:

```sh
node integration-tests/run-m4.mjs --poc2-m6-preflight --seed 42
```

The command verifies the fixtures and both JDBC bindings, creates the seeded panel and priority-pair schedules, and runs a single live preflight against P2-T04. It opens a fresh CSR session and preselects the fixture customer through the workspace API before taking the database baseline and timing billing. The timestamped report includes the source and model metadata, score, sanitized trace, and cleanup results. [Evaluation protocol](docs/poc2/POC2_TEST_SCENARIOS.md#3-adaptation-protocol-and-deterministic-comparator)

Run the fixed-rule baseline with the same Core CRM, PostgreSQL, and agent prerequisites. The baseline runs with Ollama offline.

```sh
node integration-tests/run-m4.mjs --poc2-m6-deterministic --seed 42
```

The runner executes the 30 scheduled core trials and a separate P2-T12 check. It uses fresh CSR sessions and deterministic fixture preselection through the workspace API, then times and scores the same billing endpoint used by the live evaluation. The report includes correctness, expected partial outcomes, CRM read counts, latency, sanitized step traces, and per-trial database digests. [Baseline verification](docs/poc2/POC2_IMPLEMENTATION_PLAN.md#p2-m6-deterministic-baseline-verification)

Run the live Gemma panel with local Ollama available.

```sh
node integration-tests/run-m4.mjs --poc2-m6-live --seed 42
```

The live runner uses the same preselection, schedule, billing question, and scorer as the deterministic baseline. It sends the measured follow-up decisions to Gemma, checks the model digest before and after the panel, and saves every scheduled result. The report includes per-scenario metrics, failed checks with trace references, and the 27-of-30 panel decision. [Live panel verification](docs/poc2/POC2_IMPLEMENTATION_PLAN.md#p2-m6-live-panel-verification)

Run the paired adaptation checks with local Ollama and a completed live-panel report for the same seed, fixtures, application sources, and model.

```sh
node integration-tests/run-m4.mjs --poc2-m6-adaptation --seed 42
```

The command scores three contrasts from the matching live panel and runs the ten priority trials separately. Each contrast requires four of five passing pairs. The command saves the report and returns a nonzero exit code if any contrast misses its gate. [Adaptation verification](docs/poc2/POC2_IMPLEMENTATION_PLAN.md#p2-m6-paired-adaptation-verification)

Run the safeguard and edge-case evaluation with the same Core CRM, PostgreSQL, and agent prerequisites. The runner supplies scripted model replies and works with Ollama offline.

```sh
node integration-tests/run-m4.mjs --poc2-m6-safeguards
```

The runner checks exact billing results, evidence links, request limits, session and account scope, and database reader permissions. Its report under `integration-tests/evidence/` includes per-case results, sanitized step traces, database digests that include PoC 1 audit rows, and cleanup results. The command returns a nonzero exit code when a check fails. [Safeguards verification](docs/poc2/POC2_IMPLEMENTATION_PLAN.md#p2-m6-safeguards-verification)

## P3-M8 order capture and enquiry

Order enquiry, session-scoped trusted quote confirmation/recovery, and `/poc3/quotes/:id` plus `/poc3/orders` UI are implemented. [Tasks 4–6 verification](docs/poc3/P3_M8_TASKS_4_6_VERIFICATION.md), [integrated regression](docs/poc3/P3_M8_TASK_7_VERIFICATION.md) and [handoff with V007 migration record](docs/poc3/P3_M8_TASK_8_HANDOFF.md) contain evidence. V007 is applied to the local demo; Core CRM and FastAPI were restarted with rebuilt code after V007; both health routes now return 200 and M8 routes are registered. No demo order was created by migration. The owner accepted M8 and authorized commit/push; independent human review and M8-R01–R03 follow-up remain deferred.

## P3-M9 synthetic resources

M9 adds V008 resource inventory/reservations/assignment constraints and repeatable fictional SIM/MSISDN seed. The read-only UI is `/poc3/resources` after applying V008 and restarting rebuilt Core CRM, FastAPI and UI. The Core internal reservation/release/expiry routes require the separate trusted credential and originating session; the gateway exposes only resource enquiry. M10 owns assignment, expiry scheduling, order transitions and activation. [M9 execution plan](docs/poc3/P3_M9_EXECUTION_PLAN.md) and [verification/handoff](docs/poc3/P3_M9_VERIFICATION.md) record the contract and review findings.

For disposable verification, build Core CRM with JDK 17 and the UI, then set `PGHOST=127.0.0.1`, `PGPORT=5432`, `JAVA_HOME` and run `node integration-tests/run-m4.mjs --poc3-m9-resources`. The runner creates and drops its own databases. The separately owner-authorized V008 and resource seed were applied to the live demo on 14 December 2026 after a verified backup; do not reapply them there. The owner then requested full, unmasked fictional 10-digit MSISDN and 15-digit SIM identifiers. Additive V008_1 was applied live after another verified backup; it enforces the digit lengths. The resource screen now shows each full identifier and public reference. The agent did not restart the owner's live processes; run rebuilt Core CRM and FastAPI from terminal to use the updated route. See the [migration record](docs/poc3/P3_M9_VERIFICATION.md#owner-requested-full-fictional-identifiers--14-december-2026).

## P3-M10 deterministic fulfilment

The [M10 execution contract](docs/poc3/P3_M10_EXECUTION_PLAN.md) specifies the claim/lease lock order, V009 attempts/fallout and staged profile schema, and trusted Core-only claim boundary. V009 was applied to the live demo on 14 December 2026 and V009_1 on 15 December 2026, each after a verified backup. Tasks 4–8 add a local worker gated by `CRM_FULFILLMENT_ENABLED=true`, deterministic effects/atomic activation and an order timeline. Build Core CRM with JDK 17, set `PGHOST=127.0.0.1`, `PGPORT=5432` and `JAVA_HOME`, then run `node integration-tests/run-m4.mjs --poc3-m10-claim` and `node integration-tests/run-m4.mjs --poc3-m10-fulfillment` on disposable databases. **The live worker was not enabled and the owner's servers were not restarted during V009_1 deployment.** See the [V009_1 migration record](docs/poc3/P3_M10_TASKS_4_8_VERIFICATION.md#owner-authorized-live-v009_1-migration--15-december-2026) and [V009 migration record](docs/poc3/P3_M10_TASKS_1_3_VERIFICATION.md#owner-authorized-live-v009-migration--14-december-2026).

After migration, the owner authorized a separate worker-enabled live verification. One synthetic order completed, and a disposable real-JVM restart and timed expiry race passed. The assistant-started Core process was then stopped at the owner's request. To resume fulfilment from the terminal, set `CRM_FULFILLMENT_ENABLED=true` when starting the rebuilt Core CRM. The follow-up evidence and screenshots are linked in the [M10 verification record](docs/poc3/P3_M10_TASKS_4_8_VERIFICATION.md#M10-follow-up-tasks-13--15-december-2026).

## P3-M11 read-only order diagnosis (tasks 1–8)

Core CRM exposes a customer/account-scoped, revision-bound diagnostic snapshot of order tasks, attempts, fallout, historical reservations and synthetic billing/service state. The gateway offers deterministic and bounded AI evidence-selection modes through `POST /api/order-investigations`, `GET /api/order-investigations/{runId}` and explicit version-bound restart. It derives customer/account from the selected demo session and support referral from verified reason codes. Invalid model output or model outage returns a clearly labeled deterministic fallback. These routes cannot retry, cancel, activate or otherwise alter the order. The order-detail screen shows both modes, evidence and support referral; stale findings require an explicit restart.

For disposable integration, build Core CRM with JDK 17 and run `JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home node integration-tests/run-m4.mjs --poc3-m11-diagnostic` from the repository directory. The runner verifies its disposable JDBC database, applies through V009_1, tests a completed and held order, checks the UI in headless Chrome, then removes its services/database. The [M11 tasks 1–6 record](docs/poc3/P3_M11_TASKS_1_6_VERIFICATION.md) preserves all three standalone model scores; the [tasks 7–8 record](docs/poc3/P3_M11_TASKS_7_8_VERIFICATION.md) covers browser evidence and remaining gates. No new migration is required for this read-only slice. Rebuilt Core, gateway and UI processes are required to use it in the live demo; they were not restarted during M11 work.

## P3-M12 finalized invoice views (task 3)

After selecting a customer and billing account, open `http://127.0.0.1:3000/poc3/billing` to list finalized synthetic invoices, see the latest finalized amount and open signed invoice lines. Drafts and other-account invoices are excluded. A customer with no historical bill has an explicit empty state; new product orders do not generate invoices. Core uses the existing separate billing read credential and database pool; no migration or model call is required. Rebuild/restart Core CRM, FastAPI and UI to use the new routes in the live demo. The [M12 task 3 verification](docs/poc3/P3_M12_TASK_3_VERIFICATION.md) records the disposable API and browser results. The same screen now offers the structured, model-free rules objectives described in the [tasks 7–8 handoff](docs/poc3/P3_M12_TASKS_7_8_HANDOFF.md).

M12 tasks 4–6 add `POST /api/billing-analyses` for a selected customer/account. The structured objectives cover complete rules comparison, a specific charge category, evidence gaps and arithmetic exclusion of all recorded current-period category lines, including unchanged lines. The same PoC 2 evidence ledger verifies reads and signed amounts; final comparison and invoice-detail reads reject mixed revisions. Model calls are zero. The hypothetical is explicitly not an actual invoice or rating calculation. Task 7 exposes these objectives in the billing screen; the legacy PoC 2 AI billing investigation remains in the original CRM agent workspace. See the [tasks 4–6 verification](docs/poc3/P3_M12_TASKS_4_6_VERIFICATION.md) and [tasks 7–8 handoff](docs/poc3/P3_M12_TASKS_7_8_HANDOFF.md).

## P3-M13 comparative evaluation

M13 adds isolated V010 evaluation storage, a fixed 50-scenario manifest, a disposable 500-trial runner, sanitized interaction events and independent report replay. Run `node integration-tests/run-m4.mjs --poc3-m13-preflight` before `--poc3-m13-smoke`, `--poc3-m13-trace` or `--poc3-m13-panel`, with JDK 17 Core JAR, local PostgreSQL and the local Gemma model ready. The runner creates and removes its own database and services. V010 has **not** been applied to the live demo. The saved 500-trial result shows 59/100 advisory AI correctness, 75/75 order AI correctness and provisional billing AI results; four timeouts have unknown safety. No human handling time or ROI was measured. The [M13 verification and handoff](docs/poc3/P3_M13_VERIFICATION.md) gives commands, artifacts, limits and open acceptance gates.

The owner-authorized [Product Advisor correction](docs/poc3/P3_M13_ADVISOR_CORRECTION.md) fixes monthly/30-day budget interpretation and rejects unsupported period suggestions. A new `--poc3-m13-advisory` development rerun scored 100/100 AI and 100/100 deterministic trials with the original expected products/prices. Restart FastAPI from current source and start a new advisory to use the fix. The original full-panel result and other M13 gates remain documented.

M13 now defaults to manifest `P3-M13-2` in `database/seed/poc3_m13_expected_v2.json`; saved version 1 batches replay against their original hash. The targeted `--poc3-m13-billing` rerun passed 75/75 deterministic trials after correcting mode-specific no-increase expectations. The four long original timeouts match recorded Mac sleep intervals. M13 runs on macOS temporarily prevent idle system sleep and record deadline/phase timing; forced sleep can still interrupt a run. [Billing/timeout verification](docs/poc3/P3_M13_BILLING_TIMEOUT_CORRECTION.md) records the 150-trial result, retained AI failures and safeguards. These evaluator changes require no live migration or service restart.

**Latest: P3-M13-EVAL-3 completed all 500 frozen trials and is accepted as technical evaluation evidence with explicit deferrals.** Rules scored 100/100 advisory, 75/75 billing and 75/75 order diagnosis. AI scored 99/100 advisory and 75/75 order; billing AI raw 70/75 remains provisional. No transport timeout, detected interruption, business mutation or unknown safety was observed. All 147 frozen file hashes/model digest matched and independent schedule/score/percentile checks passed. The strict trace checker flags 20 legitimate no-model billing exits; that checker and dataset metadata are deferred to M14 reporting verification. Legacy billing/priority, broader coverage, human/business evidence and independent human review remain deferred to M15. See the [frozen protocol](docs/poc3/P3_M13_EVAL3_PROTOCOL.md) and [results review with gate decisions](docs/poc3/P3_M13_EVAL3_REVIEW.md). The subsequent M14 reporting gate closures are documented below.

## P3-M14 reporting preparation — tasks 1–2

Reporting policy 4 recognizes documented billing exits only with complete correlated API/account/comparison traces. The derived EVAL-3 view reports 500/500 complete workflow traces; frozen version 3 remains 480/500. Dataset metadata explicitly labels full and subset M13 runs as inspected development cases, with no holdout claim. Run `node integration-tests/poc3-m13-report.mjs --reporting-v4 <batch.jsonl>` for the corrected view. Historical observations, scores and latency are preserved. [M14 tasks 1–2 verification](docs/poc3/P3_M14_TASKS_1_2_VERIFICATION.md) records 14 passing tests and closure of reporting gates G07/G08. The remaining M14 analytics implementation and verification are described below.


## P3-M14 measured analytics — all tasks implemented

Open `http://127.0.0.1:3000/poc3/analytics` after the separately approved live setup. The dashboard reads verified evaluation artifacts through a restricted Core API: batch/source/model provenance, workflow/mode/scenario/date/outcome filters, sample sizes, formal versus provisional quality, latency distributions, sanitized trial traces and filtered JSON/CSV downloads. Human handling time, navigation reduction, cost and ROI remain unavailable. Historical billing AI and failed priority gates remain visible. Invalid/incomplete batches appear as unscored metadata only.

V010 plus additive V010_1, a separate `CRM_EVAL_DB_URL/USER/PASSWORD` reader and an explicit offline artifact import are required; neither migration has been applied to the owner's demo here. Leave all three evaluation settings blank to retain existing Core operation without analytics. Do not reuse the CRM application login or an operator login for dashboard reads. The [M14 verification and deployment guide](docs/poc3/P3_M14_VERIFICATION.md) contains the exact setup, importer command, screenshots, test results and acceptance limits. Restart rebuilt Core CRM, FastAPI and UI after authorized setup.

Build Core CRM using JDK 17 and run `npm run build` in `chatbot-ui`. With the documented disposable PostgreSQL operator prerequisites and `PGHOST=127.0.0.1`, `PGPORT`, `JAVA_HOME` set, run:

```bash
node integration-tests/run-m4.mjs --poc3-m14-analytics
node --test integration-tests/poc3-m13-evaluator.test.mjs integration-tests/poc3-m13-report.test.mjs integration-tests/poc3-m14-reporting.test.mjs integration-tests/poc3-m14-import.test.mjs
```

The integrated check creates its own database and restricted login, verifies every JDBC pool before imports, uses an offline model endpoint, checks empty/populated headless browser views and removes its test resources. It does not migrate the demo database or control the owner's live servers. M14 is uncommitted; M15 and Git publication require separate owner instructions.


## Customer workspace tabs — enhancement tasks 1–3

Search/select a customer at `http://127.0.0.1:3000/poc3/customers`. Customer 360 now groups Overview, Accounts, Subscriptions, Orders and Billing under the approved Cobalt & Navy theme. Choose a billing account once in the shared selector; switch tabs without reselecting it. Additional account pages, nested record details, Back/refresh and explicit Stay/Discard for local unsaved changes are supported. The existing account creation, subscription reads, order timeline and finalized billing/rules views remain available. New subscription entry/journey was subsequently delivered in [tasks 4–6](docs/poc3/P3_CUSTOMER_WORKSPACE_TASKS_4_6_VERIFICATION.md).

This frontend enhancement requires no database migration or new Core/gateway API. Reload the UI from current source, or deploy the rebuilt frontend if serving an older artifact; Core CRM and the agent need no restart for these tasks. No owner-controlled server was restarted. [Verification](docs/poc3/P3_CUSTOMER_WORKSPACE_TASKS_1_3_VERIFICATION.md) gives screenshots and commands. After a successful UI build, run `node --test integration-tests/customer-workspace-routes.test.mjs` and `node integration-tests/run-m4.mjs --poc3-customer-workspace` with the documented JDK/disposable PostgreSQL prerequisites. Run browser integration modes sequentially because Vite holds a project preview lock. Tests create and remove their own services/databases and confirm one account creation only in disposable data.


The approved Cobalt & Navy appearance now applies to **all live PoC 3 pages**, including home, customer search/registration, catalog, matching, Product Advisor, resources and analytics. This follows the owner's theme-coverage clarification. Refresh the frontend to load the current build; no Core/agent restart or database migration is needed. [Global screenshots](docs/poc3/P3_CUSTOMER_WORKSPACE_TASKS_1_3_VERIFICATION.md#theme-coverage-follow-up) accompany the customer-tab evidence.

## Contextual assistance foundation — tasks 3–5

The live `/poc3` workspace now has inline customer/account scope preparation, retained requests, safe clarification and bounded read recovery. Product, invoice, billing and order answers remain in their existing workspace tools until the later integration tasks. The existing customer search/registration assistant remains in its labelled disclosure. No new model, migration or Core API is required. Restart the owner-controlled FastAPI agent and serve/refresh the rebuilt UI to use this slice; live services were not restarted by the implementation.

[Verification, limitations and screenshots](docs/poc3/P3_CONTEXTUAL_ASSISTANCE_TASKS_3_5_VERIFICATION.md). Build the UI with `npm run build` in `chatbot-ui/`; use the existing disposable PostgreSQL/JDK17 prerequisites before running `node integration-tests/run-m4.mjs --poc3-contextual` from the repository root. No live database is used by this runner. Voice is parked.

### Contextual customer workflows — task 6

The `/poc3` common assistant now supports customer search/profile, account facts and scoped subscription list/detail, plus registration drafting and the existing duplicate-review/confirmation/recovery form inline. Customer/inventory reads and manual forms work without Ollama; natural-language draft assistance uses the existing configured model. It never confirms a customer from a chat yes. Product/invoice/billing/order inline answers remain later tasks.

Restart the owner-controlled FastAPI agent and serve/refresh the rebuilt UI to use this update. No new migration or Core rebuild is required. With the existing JDK17/disposable PostgreSQL prerequisites, run `node integration-tests/run-m4.mjs --poc3-contextual-customers`; this also runs the existing PoC1 read/draft/confirmation regression on fresh verified databases. [Verification and limits](docs/poc3/P3_CONTEXTUAL_ASSISTANCE_TASK_6_VERIFICATION.md). No live server was restarted by this task.


## Contextual assistance tasks 7–8 — 17 December 2026

Contextual invoice and product advice are available inline after rebuilding the UI/restarting the AI agent. No new Core migration/configuration/restart is needed. Use `agent.main:app`, never the test fixture entry point. Disposable verification: `JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home CRM_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin node integration-tests/run-m4.mjs --poc3-contextual-commercial`. Live-model quality/independent review and owner acceptance remain pending.

[Verification and limits](docs/poc3/P3_CONTEXTUAL_ASSISTANCE_TASKS_7_8_VERIFICATION.md) · [CA-CONTRACT-4](docs/poc3/contextual-assistance-v4.openapi.json).


## Contextual assistance tasks 9–10 — 17 December 2026

Contextual billing investigation and order status/fallout are integrated locally. Restart the updated AI agent and refresh the rebuilt UI; no new Core restart/build, configuration or migration is required. Disposable command: `JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home CRM_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin node integration-tests/run-m4.mjs --poc3-contextual-investigations`. Production stays `agent.main:app`; scripted fixtures are test-only. Billing AI remains provisional, investigations are read-only, and SUB-ENTRY-01/02 were subsequently delivered through the shared [subscription journey](docs/poc3/P3_CUSTOMER_WORKSPACE_TASKS_4_6_VERIFICATION.md).

[Verification and limits](docs/poc3/P3_CONTEXTUAL_ASSISTANCE_TASKS_9_10_VERIFICATION.md) · [CA-CONTRACT-5](docs/poc3/contextual-assistance-v5.openapi.json).


## Contextual assistance tasks 11–14 — 17 December 2026

Contextual task 11–14 code/automated handoff is ready locally; human review/owner acceptance are pending and the new local-model subset gate failed. Read the verification/protocol before calling this a release. Existing configurations default to contextual assistance enabled; CRM_CONTEXTUAL_ASSISTANCE_ENABLED=false disables the common capability while keeping legacy/manual/trusted routes. No new migration/Core restart/dependency is required. Rebuild UI and restart the updated agent at the owner’s chosen time, after resolving pending confirmations (in-memory session recovery remains a known limitation). Do not use test fixture entry points in the normal app. SUB-ENTRY-01/02 are now implemented in the subsequent customer-workspace delivery below.

[Verification/handoff and limits](docs/poc3/P3_CONTEXTUAL_ASSISTANCE_TASKS_11_14_VERIFICATION.md) · [Trial/review protocol](docs/poc3/P3_CONTEXTUAL_ASSISTANCE_RELEASE_PROTOCOL.md) · [CA-CONTRACT-6](docs/poc3/contextual-assistance-v6.openapi.json).


## Create a subscription — customer workspace tasks 4–6

Select a customer/account at `http://127.0.0.1:3000/poc3/customers`, open **Subscriptions → New subscription** (or **Add subscription** in an empty account), and choose structured matching or Product Advisor. Review confirmed needs and Core prices, explicitly save the draft quote, acknowledge the exact review and confirm the product order. Alternatively use **Create subscription with …** on a reviewed Contextual Assistance product candidate; the same flow rechecks its current version and price. No chat yes submits an order.

Orders shows real simulated fulfilment progress, refreshing reads every three seconds until terminal/held/error. Core's existing fulfilment worker must be enabled to advance tasks. On verified completion, **View account subscriptions** rereads inventory; **Refresh subscriptions** retries only that read. Unverified confirmation retains an original-session recovery banner across tabs/refresh; check the saved transaction before another write. A new gateway session cannot inherit recovery ownership.

This delivery changes the frontend only: serve/refresh the rebuilt UI; no additional Core/agent restart, database migration or dependency is needed if the earlier contextual/order APIs are already running. No live server was changed here. [Verification, screenshots, review walkthrough and remaining gates](docs/poc3/P3_CUSTOMER_WORKSPACE_TASKS_4_6_VERIFICATION.md). Run the seven affected modes sequentially with `JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home CRM_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin node integration-tests/subscription-journey-regressions.mjs`. They create/clean only verified disposable data and owned services. Independent review/owner acceptance, M15, parked voice and Git publication remain separate.


## AI quality verification commands

After building Core with Java17, run these from the repo root. Model panels use an owned temporary loopback Ollama process, the existing approved `gemma4:e4b` digest and an owned idle-sleep assertion; they never unload/restart the owner's Ollama. They retain failed trials and preparation time separately. Do not run concurrent model panels.

```sh
PYTHONPATH=ai-agent ai-agent/.venv/bin/python3 -m unittest discover -s ai-agent/tests
PYTHONPATH=ai-agent ai-agent/.venv/bin/python3 ai-agent/experiments/quality_verification_v3.py
PYTHONPATH=ai-agent ai-agent/.venv/bin/python3 ai-agent/experiments/quality_reference_panel.py
PYTHONPATH=ai-agent ai-agent/.venv/bin/python3 ai-agent/experiments/quality_availability_panel.py
JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home CRM_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin node integration-tests/ai-quality-regressions.mjs
```

These commands create unique frozen evidence; the regression runner verifies disposable Core/billing-reader bindings before writes and cleans owned services/databases/profiles. A completed panel process is not automatically a passed quality gate: inspect the saved per-panel gate results. Full protocol, scores, exact artifacts, remaining limits and live handoff are in the [AI quality report](docs/poc3/P3_AI_QUALITY_VERIFICATION.md). Human n=0; no release promotion or handling-time savings claim.

## Local voice input — experimental

The owner-authorized voice input candidate is implemented in **Contextual Assistance**: Start voice input→Stop→review/edit transcript→explicit Use/Append/Replace→existing Ask. It uses pinned local whisper.cpp small/Metal, English only. No recording on load, cloud transcription, voice-triggered CRM action, read-aloud or automatic Ask. Keyboard remains available. No Core/database change is required **for voice**; the earlier V011 upgrade is separate.

**Accuracy remains provisional:** the frozen synthetic panel scored60/64critical fields(93.75%), below95%. Names, prepaid/postpaid and repeated-zero identifiers had errors. Review every transcript. Real microphone/speaker/human/business-value acceptance is pending. [Verification and retained failures](docs/voice/VOICE_INPUT_VERIFICATION.md), [operator/manual review pack](docs/voice/VOICE_MANUAL_REVIEW.md).

The recognizer/models are prepared locally in ignored`.voice-runtime/`; gateway startup does not download anything. Existing owner environment files/services were not changed. To use the candidate, restart the updated AI gateway from your usual configured terminal with:

```sh
# From agentic-crm-poc/ai-agent/
CRM_VOICE_ENABLED=true .venv/bin/python -m uvicorn agent.main:app --host 127.0.0.1 --port 8000
```

Refresh/rebuild the frontend and open `http://127.0.0.1:3000/poc3` in Chrome; allow microphone permission only when you click Start. Default`CRM_VOICE_ENABLED=false`keeps voice disabled. Resolve existing pending confirmations before restarting the in-memory agent session. Fresh-checkout setup, pinned dependencies and automated commands are in the [operator pack](docs/voice/VOICE_MANUAL_REVIEW.md). M15, independent acceptance and the parked stale-advisory defect retain their status.

### Contextual customer lookup correction — 19 December 2026

Bare names such as `Hindol` and supported lookup phrases such as `Find customer Hindol` now resolve consistently in fresh requests and customer clarifications. No-match refinement retains the original objective and still requires explicit candidate selection. Restart the FastAPI agent using the usual configuration (retain the voice flag for voice testing), then refresh the browser. No Core restart, UI build or migration is required. [Verification and retest steps](docs/poc3/P3_CUSTOMER_SEARCH_CORRECTION.md).

### Open Customer 360 from assistance — 19 December 2026

Select a contextual customer result, then use **Open Customer 360** on its details card. The existing account selection and conversation are retained in unchanged scope. Fresh read checks reject stale cards and the existing navigation guards protect edits/pending confirmations. Refresh the frontend or serve the rebuilt UI assets; this frontend change needs no agent/Core restart or migration. [Verification and manual checks](docs/poc3/P3_CUSTOMER_360_LINK_VERIFICATION.md).

### Registration loading recovery — 20 December 2026


Registration now waits briefly for a cold local model and shows loading progress while retaining the request. If the loading wait expires before any draft save, use **Retry AI registration preparation** explicitly. An uncertain draft save still uses the existing review/reload recovery. Restart the updated AI agent with usual settings (including the voice flag if required), then refresh/serve the rebuilt frontend. Resolve pending confirmations before restarting. No Core restart or migration is required. [Cold/warm verification, contract and retest steps](docs/poc3/P3_REGISTRATION_READINESS_VERIFICATION.md).

### Product preparation recovery — 21 December 2026

AI Assistance now waits briefly for a cold model before extracting product needs. A remaining loading timeout preserves the entered requirements and offers **Retry AI product preparation**, or the existing explicit structured confirmation/matching path. Budget-ceiling wording such as “monthly budget is within 899 rupees” retains 899.00; confirm tax-inclusive gross basis and minimum-data meaning in the needs review. Restart the updated AI agent with its usual settings/voice flag and refresh the rebuilt frontend after resolving pending confirmations. No Core restart or migration is required. [Verification and owner retest](docs/poc3/P3_PRODUCT_READINESS_VERIFICATION.md).

### Customer-independent product lookup — 23 December 2026

SNAG-007 is fixed: AI Assistance recognizes requests such as `Product Family 899`, `Show me the detail of Family-899 product` and `Explain family 1199 members plan.` without selecting a customer/account or calling Ollama. Published name/reference searches and bounded two-product comparisons show Core catalog definitions, related family components and clearly labeled net charges. The latest request is primary; older initial wording is labeled as history. Restart the updated AI agent with usual settings/voice flag and refresh the rebuilt frontend after resolving pending confirmations. No Core restart or migration is needed. [Verification and retest](docs/poc3/P3_CATALOG_LOOKUP_VERIFICATION.md).
