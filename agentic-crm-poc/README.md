# Agentic Telecom CRM PoC 1

PoC 1 demonstrates local customer search and registration with one primary address and one default billing account. See the [release summary](docs/POC1_RELEASE_SUMMARY.md), [implemented architecture](docs/ARCHITECTURE.md), and [final verification](docs/M4_VERIFICATION.md).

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

### Run the 10-user customer search load test

With the same prerequisites, run `node integration-tests/run-m4.mjs --search-load`. The test opens 10 independent CSR sessions and submits randomized searches by name, mobile, or customer reference for 30 seconds. Each session waits for its response before sending another request. In-flight searches can finish after the submission window. The agent uses live local Gemma, and the runner provisions its own Core CRM database.

The runner prints the location of a timestamped JSON Lines log under `integration-tests/evidence/`. The log records each request outcome, correlation ID, latency, model and CRM tool timing, and PostgreSQL audit match. Its final summary includes latency percentiles and verifies that the load created zero customer registrations.
