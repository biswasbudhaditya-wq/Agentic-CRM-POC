# P3-M14 — Analytics implementation, verification and handoff

**Date:** 16 December 2026. **Status:** all authorized M14 implementation tasks complete; owner acceptance, live activation and independent human review pending. M15 has not started.

## Baseline and scope

Branch `poc3-development`, tracking `origin/poc3-development`, remains at `e048c5cbbd2aad5b00426ddadfcf403fd6e32bf2`. M14 source, contracts and evidence are local/uncommitted. No branch, tag, commit or push was created. The owner authorized all remaining tasks after accepting tasks 1–2. This completes the M14 dashboard scope in the implementation plan, without changing the five approved architecture decisions, dependencies, models or deferred business gates.

| Work | Delivered |
|---|---|
| Tasks 1–2 | Versioned trace policy and explicit development-dataset metadata; original historical replay preserved; [separate evidence](P3_M14_TASKS_1_2_VERIFICATION.md) |
| Persistent measured records | Additive V010_1, immutable batch/reporting-version archive and sanitized trial projection; replay-before-import, exact database confirmation, idempotence/conflict handling and atomic rollback |
| Read services | Separate SELECT-only Core evaluation connection, ordinary service authorization, five bounded GET APIs, session/origin-protected FastAPI gateway; no AI tool or gateway DB access |
| Dashboard and exploration | Existing Ink Wash shell at `/poc3/analytics`; provenance/freshness, filters, sample sizes, formal/raw quality, safety/unknown, failures/fallback, distributions, scenario/trial drill-down and pagination |
| Export and safeguards | Complete filtered JSON/CSV with source/model/fixture/version/filter qualifiers; sanitized rows; formula escaping, no silent truncation; stale-read/download guards and session clearing |
| Verification and handoff | Independent arithmetic/reporter reconciliation, role/auth/isolation checks, desktop/390px browser checks, targeted legacy regressions, API/OpenAPI/data/UI/evaluation documentation, README and memory updates |

## Components and ownership

- `database/migrations/V010_1__evaluation_analytics_archive.sql` creates only `poc3_eval.analytics_batches` and `analytics_trials` with scoped keys/checks/indexes and append-only writer/SELECT-only reader grants. V001, V002 and V010 are unchanged.
- `integration-tests/poc3-m14-import.mjs` is an offline operator command. Completed files must pass `reportingV4` replay against registered manifests; raw supplied scores are not imported without verification. Invalid/aborted artifacts require explicit metadata-only import and remain unscored. There is no public import route. Optional model freeze bytes must match the batch freeze hash.
- `EvaluationDatabase.java` owns the optional pool and bounded enforced read-only repeatable-read transactions. Every read verifies archive SELECT privileges, absence of archive INSERT/UPDATE/DELETE, and absence of CRM customer/account SELECT. All three settings blank disables analytics without blocking legacy Core startup; partial/shared-login configuration is rejected.
- `EvaluationController.java` owns strict filters, provenance, SQL aggregation, nearest-rank percentiles, histogram, pagination, scoped sanitized traces and the bounded JSON export.
- `ai-agent/agent/evaluation_client.py` validates fixed-destination read responses, maps dependency failures and serializes CSV. `main.py` adds session-protected reads and downloads; no model registry changes.
- `AnalyticsDashboard.tsx`, `analyticsApi.ts` and `analytics.css` implement UI-16. Existing `TraditionalCrmLive.tsx` adds navigation. No new package/dependency or application-domain refactor.

## Results and interpretation

EVAL-3 batch `edacf8b1-876c-4d12-87c7-d1b66bf37296` has 500 starts/terminal rows and **500/500 complete traces under reporting policy 4**. Its frozen policy-3 result remains 480/500. Correctness, elapsed values and failed outcomes remain unchanged.

| Workflow | Rules formal quality | AI formal quality | Qualification |
|---|---:|---:|---|
| Product Advisor | 100/100 | 99/100 | One ModelUnavailable/manual fallback remains failed |
| Billing | 75/75 | Unavailable, n=0 | AI raw 70/75 is provisional, excluded pending revision consistency |
| Order diagnosis | 75/75 | 75/75 | Measured local synthetic cases |

The histogram reconciles to all 500 known elapsed values, including failures. It contains 173 under 10ms, 97 in [10,100), 31 in [100,1000), 160 in [1000,5000), and 39 at least 5000ms. UI/API latency describes API processing, never actual CSR handling time. Four timeouts from the older original full batch remain failed with unknown safety; its maximum 942934.86ms is retained. The inspected development dataset is never labeled an independent holdout. Historical catalog revision is not explicitly present in the source artifact and is unavailable; model name is supplied only with verified matching freeze evidence.

Human AHT, navigation reduction, cost per interaction and ROI remain unavailable/null. No human trial or new model panel was run for M14. Historical Gemma priority 0/5 and G05/G06/G09–G12 remain deferred. G07/G08 reporting and metadata behavior is verified through the new API/UI/exports for EVAL-3; older incomplete telemetry remains visible as incomplete/unknown.

## Actual verification

Environment: local macOS, JDK 17, existing Maven cache, Node 24, agent's existing Python virtual environment, PostgreSQL 17.12, existing headless Chrome. Integration binds random loopback ports; the M14 model endpoint is deliberately unavailable. No dependency installation.

| Command / check | Observed result |
|---|---|
| `JAVA_HOME=/Library/Java/JavaVirtualMachines/openjdk-17.jdk/Contents/Home mvn -o -q -DskipTests package` in `crm-backend` | PASS, Core JAR built; this command skips Maven tests |
| `npm run build` in `chatbot-ui` | PASS, TypeScript and Vite production build |
| `.venv/bin/python -m unittest discover -s tests` in `ai-agent` | PASS, 99 tests |
| `node --test integration-tests/poc3-m13-evaluator.test.mjs integration-tests/poc3-m13-report.test.mjs integration-tests/poc3-m14-reporting.test.mjs integration-tests/poc3-m14-import.test.mjs` | PASS, 17 tests |
| `JAVA_HOME=... PGHOST=127.0.0.1 PGPORT=5432 node integration-tests/run-m4.mjs --poc3-m14-analytics` | PASS, 429 API assertions plus empty/populated browser runs |
| Same environment, `node integration-tests/run-m4.mjs --poc3-m1` | PASS, legacy customer read/confirmation and account scope/idempotence/concurrency/rollback checks; analytics disabled |
| Same environment, `node integration-tests/run-m4.mjs --poc3-m12-invoices` | PASS, invoice API, rules analysis and desktop/narrow browser checks; analytics disabled |
| Standard Ruby YAML parsing and recursive local `$ref` resolution | PASS, five evaluation paths and all 656 OpenAPI references resolve |
| `git diff --check` and historical M13 evidence comparison to HEAD | PASS; historical source artifacts/freeze unchanged |

`JAVA_HOME=...` means the JDK 17 path in the first row. Disposable operator privileges are required as documented in README; these commands must not be repointed to the demo database.

M14 starts from verified `50|50|50|0|0|0` CRM fixture counts. Actual Core, billing and evaluation pool bindings and separate reader logins are verified in `pg_stat_activity` before imports. Two completed 500-row batches and two unscored metadata batches are imported. Identical reimport retains 1000 total scored rows; conflicting same-version import and a mid-transaction constraint failure roll back. Reader grants that become excessive make API reads fail closed with 503, then recover after revocation. Reader/writer lack CRM reads; application/billing roles lack archive reads. Direct Core token/session, gateway origin/session, invalid/duplicate query, unknown batch/version/trial, filtered-detail scope, zero/date/version selection, pagination, exports and sanitized payloads are checked. SQL percentiles and bins match independently calculated values and the saved reporter. CRM counts and customer/account/audit content digests remain unchanged.

All assistant-started M14/M1/M12 services, headless browser profiles, temporary databases and reader logins were removed. M14 evaluation roles created for the run were removed when absent before it; pre-existing roles were preserved. Owner demo processes/configuration/data were untouched. Historical M12 screenshots generated by its regression were restored to their original committed bytes.

Browser verification covers 1280px/390px, active navigation, no body overflow, internal table scrolling, actual API filters/zero results, fallback detail by Enter, heading focus and return focus, pagination, delayed stale-response suppression, real full JSON/CSV download, incomplete-batch labels, unavailable metrics, archive failure/retry and expired-session clearing. No uncaught runtime exception. An archive-outage response is deliberately injected in the browser test; successful flows use real disposable API/database records. Native browser zoom, screen-reader, other browsers and actual human usability trials were not run.

## Durable evidence

- [API assertions](../../integration-tests/evidence/poc3-m14-api-verification-2026-12-16.json)
- [Measured browser checks](../../integration-tests/evidence/poc3-m14-browser-verification-2026-12-16.json)
- [Empty archive browser checks](../../integration-tests/evidence/poc3-m14-browser-empty-verification-2026-12-16.json)
- [Desktop screenshot](../../integration-tests/evidence/poc3-m14-analytics-desktop.png)
- [390px screenshot](../../integration-tests/evidence/poc3-m14-analytics-390px.png)
- [Sanitized trace screenshot](../../integration-tests/evidence/poc3-m14-analytics-trace.png)
- [Incomplete archive screenshot](../../integration-tests/evidence/poc3-m14-analytics-incomplete.png)
- [Empty archive screenshot](../../integration-tests/evidence/poc3-m14-analytics-empty.png)
- [Author code review and remaining gaps](P3_M14_CODE_REVIEW.md)

Traceability: P3-R28/R30, P3-T73–75 and the applicable desktop/narrow/keyboard portions of T65–66. T76 concerns TMF adapter parity and is not claimed as passed by M14. T78 actual human trials remains M15.

## Live activation — pending separate approval

This section is a prepared runbook, not a record of actions already taken. AGENTS.md requires: “Apply database migrations and any write-path test only to independently verified disposable JDBC bindings unless an explicit separate demo migration is authorized.” It also reserves live server control to the owner. Authorization to build M14 did not apply V010/V010_1 or import into the demo.

1. Obtain explicit demo migration/import approval. Inspect the target database and existing migration/schema state; verify its identity and take a verified backup. Apply V010 only if absent, then V010_1 once in a transaction. Preserve existing CRM records and original migrations. Both scripts were tested on a disposable database; a production-scale migration or restore rehearsal was not performed.
2. As the database operator, create a dedicated login inheriting the evaluation reader. The existing README demo setup revokes public CONNECT, so grant CONNECT explicitly. In an interactive `psql` session on the approved target:

   ```sql
   CREATE ROLE agentic_crm_analytics_read LOGIN IN ROLE agentic_crm_eval_reader;
   GRANT CONNECT ON DATABASE agentic_crm_poc TO agentic_crm_analytics_read;
   \password agentic_crm_analytics_read
   ```

   Do not grant business-schema reads, archive writes or reuse the application/operator login. If a login already exists, inspect it instead of recreating it. Password entry is interactive and must not appear in shell history or reports.
3. Configure the Core CRM terminal environment with `CRM_EVAL_DB_URL=jdbc:postgresql://127.0.0.1:5432/agentic_crm_poc?ApplicationName=crm_evaluation_read`, `CRM_EVAL_DB_USER=agentic_crm_analytics_read` and the securely entered `CRM_EVAL_DB_PASSWORD`. FastAPI/UI need no evaluation DB credentials. This is the third restricted logical connection alongside Core and billing.
4. With the approved operator's libpq connection settings, import the verified EVAL-3 artifact, explicitly confirming the target twice:

   ```bash
   node integration-tests/poc3-m14-import.mjs \
     --artifact integration-tests/evidence/poc3-m13-panel-2026-12-16T033303862Z.jsonl \
     --freeze integration-tests/evidence/poc3-m13-eval3-freeze-2026-12-16.json \
     --database agentic_crm_poc --confirm-database agentic_crm_poc
   ```

   The operator must be able to `SET ROLE agentic_crm_eval_writer`. The command verifies `current_database()` and writes only the evaluation archive. Do not reimport a different view over an existing batch/version. Optional historical invalid/aborted metadata imports require `--metadata-only` and remain unscored.
5. The owner restarts rebuilt Core CRM, FastAPI and UI from terminal, retaining existing worker/configuration settings. Verify the evaluation pool binding and reader privileges, open `http://127.0.0.1:3000/poc3/analytics`, check EVAL-3/500 rows, sample sizes, billing provisional label, unavailable human metrics and downloads. Do not run write smoke tests against demo CRM records.

## Exit and next gate

Authorized M14 implementation and author verification are complete. Owner acceptance, independent review and live activation remain separate actions. A future M15 instruction should specify final regression and deferred defect disposition; actual human business trials need real participants. No M15 work, model replacement, formal TM Forum conformance claim or Git publication is implied by this handoff.
