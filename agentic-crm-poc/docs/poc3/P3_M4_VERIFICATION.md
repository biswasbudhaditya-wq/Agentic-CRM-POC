# P3-M4 verification — catalog and commercial rules

**Date:** 12 December 2026. **Branch:** `poc3-development`. **Scope:** owner-authorized M4 Tasks 1–8. This is local implementation and verification evidence; formal independent human review and owner acceptance are pending. No commit, push, demo database migration or P3-M5 work was performed in this slice.

## Delivered

- Tasks 1–5: versioned M4 contract, V004 commercial schema, repeatable fictional `CAT-DEMO-1` seed, standalone Core CRM list/detail/compatible-add-on APIs, and read-only structural configuration qualification. Detailed results: [Task 2](P3_M4_TASK2_VERIFICATION.md), [Task 3](P3_M4_TASK3_VERIFICATION.md), [Tasks 4–5](P3_M4_TASKS_4_5_VERIFICATION.md).
- Task 6: static `/poc3-catalog-preview` list and detail screens using Ink Wash tokens. Current/historical status, half-open effective dates, net charges and periods, benefits and compatible add-ons are visible. No purchase control exists.
- Task 7: session-scoped, fixed-route FastAPI catalog read proxy and live `/poc3/catalog` list/detail navigation. The proxy uses Core CRM and bypasses model inference. The React view handles loading, no matches, service error, session expiry and catalog revision change. Existing `/`, manual CRM and workspace routes remain.
- Task 8: disposable integrated runner plus gateway and headless Chrome checks. The runner verifies the actual Core CRM JDBC database before test writes and removes its database, temporary services and role after each mode. The live catalog check verifies offering/price/audit counts are unchanged.

## Executed verification

All database-backed commands below used an isolated PostgreSQL 17.12 cluster on `127.0.0.1:55433`, `PGHOST=127.0.0.1 PGPORT=55433`, Java 17 via `JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home`, and the already built Core CRM JAR. The runner printed its actual JDBC binding and fixture counts before exercising any write. Ollama was unavailable to the catalog runner by a deliberately unused loopback port.

| Check / command | Observed result |
|---|---|
| `node integration-tests/run-m4.mjs --poc3-m4-schema` and `--poc3-m4-seed` | Passed on fresh and PoC 2 upgrade paths; invalid/overlapping commercial rows rejected, seed replay unchanged, manifest/price publication guards checked. Recorded in Task 2/3 evidence. |
| `node integration-tests/run-m4.mjs --poc3-m4-api` | Passed standalone Core CRM authorization, validation, active/historical reads, pagination and revision/cursor binding, explicit compatibility, family/individual qualification and no-write assertions. Recorded in Tasks 4–5 evidence. |
| `node integration-tests/run-m4.mjs --poc3-m4-browser` | Passed: session-scoped proxy, historical read, 21-offering pagination, desktop and 390 px live browser, compatible add-ons, keyboard focus, no overflow, no-match, simulated 503 and changed-revision warning. No model call; catalog, price and audit counts unchanged. Runner reported database/services cleanup. A final pagination-error/session-expiry handler adjustment was typechecked afterward; its specific branch was not retested in a browser. |
| `CRM_TEST_PREVIEW=1 CRM_TEST_UI_ORIGIN=http://127.0.0.1:4173 node integration-tests/poc3-m4-catalog-browser.mjs` | Passed built static preview on desktop and 390 px, retired detail, empty filter and keyboard focus; no CRM service used. |
| `node integration-tests/run-m4.mjs --poc3-m2-manual` | Passed manual customer/account flow and saved-key uncertain-response recovery. |
| `node integration-tests/run-m4.mjs --poc3-m3-workspace` | Passed workspace read/selection, version/scope and switch reset. |
| `node integration-tests/run-m4.mjs --poc3-m3-session` | Passed expired-session context removal and fresh-session isolation. |
| `node integration-tests/run-m4.mjs --poc2-m3` | Passed standalone billing API/outage plus PoC 1 customer read and confirmation smoke. Task 4–5 also ran `--poc2-m2` fixture/role/PoC 1 compatibility checks. |
| `npm run build` in `chatbot-ui`, `.venv/bin/python -m unittest discover -s tests -v`, Java 17 `mvn -o -DskipTests package`, Node syntax checks and `git diff --check` | Passed. Python suite: 58 tests. Build/check commands ran during the M4 Tasks 6–8 work; Java and Python source was unchanged after those passes. |

The focused scripts are `integration-tests/poc3-m4-catalog-api.mjs`, `poc3-m4-catalog-gateway.mjs` and `poc3-m4-catalog-browser.mjs`. Browser screenshots: [static desktop](../../integration-tests/evidence/poc3-m4-catalog-preview-desktop.png), [static 390 px](../../integration-tests/evidence/poc3-m4-catalog-preview-390px.png), [live desktop](../../integration-tests/evidence/poc3-m4-catalog-live-desktop.png), [live 390 px](../../integration-tests/evidence/poc3-m4-catalog-live-390px.png). Screenshots contain only synthetic data. The mobile static and live images were visually inspected after the final checks.

After the regression run, the dedicated PostgreSQL cluster on port 55433 was stopped and its verified temporary data directory `/private/tmp/poc3-m4-browser.ICRe3j` removed. The user demo database on port 5432 was not touched.

## Requirement and scenario disposition

| Scenario | M4 result |
|---|---|
| P3-T11 | Passed: active and retired definitions, historical `POST-OLD`, effective dates, detail and standalone reads. |
| P3-T12 | Passed applicable structural cases: account type, add-on allowlist, duplicate/quantity, retired/expired denial. |
| P3-T15 | Passed applicable family qualification structure, 3/4-line size, consent and quota refusal. Inventory activation is later. |
| P3-T20 | Passed M4 input rejection and authoritative catalog net prices. Full gross quote arithmetic belongs to M5. |
| P3-T27 | Not run as an advisory test: it measures Product Advisor exclusion of expired/incompatible offers, which is scheduled after M4. The underlying catalog exclusion/qualification rules passed in M4 checks. |

## Diff review, findings and remaining gates

The local diff was reviewed against the M4 plan, approved architecture, OpenAPI and existing UI/API boundaries. A duplicate static-preview React key and a possible stale pagination response after filter changes were corrected during the review; TypeScript build and affected browser checks passed afterward. No remaining Critical or High finding was found in this local review. No independent human review has yet been recorded. Concurrent catalog publication under load was not stress tested; the revision/cursor conflict behavior was checked by API and browser simulations.

Formal M4 closure still needs independent human code review and disposition of any findings. The owner accepted the implementation after seeing the live catalog; this is distinct from independent review. Previously deferred PoC 2 defects and M2/M3 independent reviews remain open under the owner's separate end-phase decision. The existing demo session is anonymous and suitable only for local PoC use; a login/authentication solution has not been approved or implemented. At the initial M4 verification, V004 and its seed had not been applied to the live demo database; the subsequent authorized deployment is recorded below.

## Authorized live demo migration — 12 December 2026

The owner separately authorized the live demo migration after the agent was restarted and catalog reads failed. Preflight confirmed `agentic_crm_poc` on `127.0.0.1:5432`, PostgreSQL 17.12, 55 customers, 56 billing accounts, 123 audit events, and no V004 catalog tables. A custom-format backup was created and archive-listed at `/private/tmp/agentic_crm_poc_pre_v004_20261211T191542981Z.dump` (UTC timestamp; 12 December local time). `psql -X -w -h 127.0.0.1 -p 5432 -d agentic_crm_poc -v ON_ERROR_STOP=1 --single-transaction -q -f database/migrations/V004__create_product_catalog.sql -f database/seed/seed_poc3_catalog.sql` completed successfully as one transaction.

Postflight SQL found published `CAT-DEMO-1` with a 64-character digest, eight specifications, 21 offerings, 24 prices, nine eligibility rules, 25 compatibility pairs and 21 revision links. Customer/account/audit counts remained 55/56/123. A new demo session returned HTTP 200 through the running agent for active catalog, 12 current base plans as of 2026-12-13, and the retired `POST-OLD`; `/poc3/catalog` returned HTTP 200 from the UI server. The browser access host was unavailable to the agent, so no independently witnessed live rendering check was claimed. The owner then reported that the catalog appeared and approved the implementation to date. No application code was modified for the migration.
