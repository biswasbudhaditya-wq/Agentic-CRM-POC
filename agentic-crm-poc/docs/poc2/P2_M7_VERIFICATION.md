# P2-M7 verification — Regression and release review

**1 December 2026 · Release evidence for owner review**

The PoC 1 regression and PoC 2 functional checks passed on the rebuilt PoC 2 working tree. Gemma and the deterministic baseline each scored **30/30** on the fresh core panel. The same-tool first-lookup contrast again scored **0/5** against the required **4/5**. The adaptation gate remains unmet. The owner deferred review of the finding. Release approval is pending. [Evaluation criteria](POC2_REQUIREMENTS.md#proposed-acceptance-gates) · [P2-M6 evaluation](P2_M6_VERIFICATION.md)

## 1. Regression baseline and build

The local PoC 1 tag `poc-v1.0.0` and the current `poc2-development` HEAD both resolve to `c4b8d66a3f0e5ec069523b7b0bd70bbc5bba25bf`. The candidate tested here is that revision plus the assembled PoC 2 working-tree changes. The assembled database, Core CRM, and agent application source hashes matched those in the P2-M6 live report. This run rebuilt Core CRM and the workspace. [Accepted PoC 1 verification](../M4_VERIFICATION.md) · [P2-M6 live evidence](../../integration-tests/evidence/poc2-m6-live-20261130T200621609Z-5be83482.json)

| Verified input | Result |
| --- | --- |
| Candidate source fingerprint | `e599c7b6438b89616c7446386d57576385529db542ee16d9360fd3ca73046b01` |
| Rebuilt Core CRM JAR SHA-256 | `ebedea9da7638fc9e16244af9e39b12ea1486a41c76f907fc222129e7090faae` |
| Java | JDK 17.0.19, clean Maven package against the existing offline cache |
| Workspace | TypeScript and Vite production build passed |
| Agent and evaluator unit tests | 52 Python tests and five Node tests passed |
| API contract | Cached Redocly CLI validated `docs/core-crm.openapi.yaml` with the minimal ruleset |

The candidate fingerprint hashes the sorted list of 88 project-relative paths and per-file SHA-256 values under `ai-agent/`, `chatbot-ui/`, `crm-backend/`, `database/`, and `integration-tests/`. Each entry is the file hash, two spaces, the path, and a newline. The list includes tracked and nonignored candidate files and excludes generated evidence under `integration-tests/evidence/`.

The suites used Node 24.16.0, PostgreSQL 17.12, Chrome 158.0.8127.37, and local `gemma4:e4b` on Ollama 0.32.5. The database-backed suites used fresh databases in a separate loopback test cluster. The runner verified the active Core CRM JDBC binding and, where enabled, the separate billing pool and login before suite requests that could write data. The cluster cleanup verified zero leftover test databases or billing logins before shutdown. [Test setup](../../README.md#run-m4-end-to-end-verification)

## 2. PoC 1 regression

The default `node integration-tests/run-m4.mjs` run passed. The Chrome workspace suite and two dependency outage checks used the rebuilt production bundle.

| Check | Observed result |
| --- | --- |
| Standalone CRM search and draft | Masked lookup, lookup audit, draft validation and versions, session ownership, expiry, concurrent edits, and duplicate review passed. |
| Trusted confirmation and atomicity | Concurrent confirmation, same-key replay, conflicting submissions, and rollback after forced billing and audit failures passed. |
| Live agent and trusted actions | Gemma search and registration, session isolation and expiry, trusted review and confirmation with Ollama unavailable, and lost-response recovery passed. |
| Bundled workspace through Vite | Empty and shared-name search, CRM details, draft review, explicit confirmation, and recovery passed. The run persisted exactly two complete registrations, each linked to its address, default account, committed draft, successful transaction, and success audit. The database finished with 52 customers. |
| Chrome recovery | A committed registration with an interrupted reply recovered after refresh through the original session, with a single linked creation transaction and no increase in billing evidence rows. |

| Trace | Correlation ID |
| --- | --- |
| Bundled search through Vite, agent, Core CRM, and audit | `78589964-841e-42fb-b0f5-c12be419f794` |
| Core CRM database outage with structured HTTP 503 | `6d8395b7-a411-4f34-8829-4592d26a33a0` |
| Chrome rendered the Ollama-specific HTTP 503 | `171dcfda-63b3-419c-a874-550bd87fefb9` |
| Chrome rendered the Core CRM-specific HTTP 503 | `809bdde7-3635-40af-a81c-8e1e6b73913a` |

The Chrome outage checks ran in isolated profiles against real FastAPI failure paths. The Core CRM outage used a scripted search proposal to reach the unavailable CRM endpoint. Both browser alerts displayed the matching response correlation ID. [P2-T18 regression scope](POC2_TEST_SCENARIOS.md#2-scenario-matrix) · [Chrome workspace runner](../../integration-tests/poc2-m5-workspace.mjs)

## 3. PoC 2 verification

Run the listed modes with `node integration-tests/run-m4.mjs` from the project root. The evaluation modes used seed `42` where shown.

| Runner mode | Observed result |
| --- | --- |
| `--poc2-m2` | All 15 fixtures, repeatable seed and drift rollback, 12 schema probes, and billing reader restrictions across 13 tables passed. PoC 1 search and confirmation remained compatible. |
| `--poc2-m3` | All 96 standalone billing HTTP checks passed, including scoped reads, repeatable-read enforcement, structured billing outage, and matching PoC 1 and billing snapshots. |
| `--poc2-m4-intake` | All 31 scripted FastAPI checks passed for customer selection, account resolution, stale or foreign context, comparison and follow-ups. |
| `--poc2-m4-live` | All four live investigations passed, including two expected partials. [Fresh live investigation traces](../../integration-tests/evidence/poc2-m4-live-20261201T024235664Z-141c9457.json) |
| `--poc2-m5` | Chrome verified keyboard and focus, the 390 px layout, evidence links, scoped choices, interrupted requests, and registration recovery. Multi-account choice used mocked results. Billing snapshots matched. |
| `--poc2-m6-preflight --seed 42` | P2-T04 passed with INR 120.00 explained, INR 0.00 residual and 3,447 ms measured billing latency. [Fresh preflight](../../integration-tests/evidence/poc2-m6-preflight-20261201T024103986Z-788a5f10.json) |
| `--poc2-m6-safeguards` | 16/16 integration checks and 24/24 billing unit checks passed. The database digests include PoC 1 audit rows. [Fresh safeguard evidence](../../integration-tests/evidence/poc2-m6-safeguards-20261201T024250817Z-d214e0dd.json) |
| `--poc2-m6-deterministic --seed 42` | 30/30 core trials and the separate zero-residual partial guard passed. [Fresh baseline](../../integration-tests/evidence/poc2-m6-deterministic-20261201T024255511Z-7bc72ac4.json) |
| `--poc2-m6-live --seed 42` | 30/30 core trials passed with all 10 expected partials. [Fresh Gemma panel](../../integration-tests/evidence/poc2-m6-live-20261201T024428793Z-0b66af4d.json) |
| `--poc2-m6-adaptation --seed 42` | Three core contrasts passed 5/5 each. The same-tool priority contrast scored 0/5, so the runner exited with code 1. All ten priority trials explained INR 120.00 with zero residual. [Fresh adaptation report and failed trial traces](../../integration-tests/evidence/poc2-m6-adaptation-20261201T024459808Z-25f9f5ab.json) |

The fresh baseline and Gemma panels used the same follow-up sequence on every core trial. Each made 50 follow-up CRM reads. Baseline p50/p95 billing latency was 10/16 ms and Gemma p50/p95 was 1,841/5,767 ms. The evaluation reports matched the rebuilt JAR and passed snapshot and cleanup checks. The live panel and adaptation runs retained the model digest. The adaptation report points to the fresh live panel by its verified SHA-256. [Original Phase 6 comparison](P2_M6_VERIFICATION.md#gemma-versus-the-deterministic-baseline)

## 4. Review findings

The release review checked Core CRM scope and read-only transactions, server-side evidence validation and totals, workspace session and confirmation state, and the test and API contracts. It found two additional issues at Medium and Low severity. The same-tool priority finding and the four previously deferred PoC 1 items remain open. [PoC 1 deferrals](../POC1_RELEASE_SUMMARY.md#known-limitations) · [Repository review rules](../../AGENTS.md#review-output)

| Severity and finding | Location and impact | Proposed correction |
| --- | --- | --- |
| Medium · Comparison identity across follow-ups | [BillingQueries.java lines 53–60](../../crm-backend/src/main/java/com/agenticcrm/core/BillingQueries.java#L53) checks the latest invoice ID and recomputes the pair. [billing_investigation.py line 264](../../ai-agent/agent/billing_investigation.py#L264) sends the current invoice ID with each follow-up. If an operator corrects a finalized invoice in place while retaining that ID, a follow-up for an unaffected component can succeed against a comparison different from the one already in the agent ledger. This is a code-review finding under concurrent correction. Evaluation fixtures stayed fixed. | Bind the run and follow-ups to a comparison revision or fingerprint, and test that an in-place correction causes the agent to discard the old result. |
| Low · Chrome profile cleanup race | [poc2-m5-workspace.mjs line 76](../../integration-tests/poc2-m5-workspace.mjs#L76) removes the temporary profile after the browser process exits. The reused cleanup helper hit `ENOTEMPTY` once in the supplemental outage run. A bounded cleanup retry in the supplemental harness completed both checks and removed the leftover profile. The existing P2-M5 suite passed as written. | Add bounded retries to isolated profile removal in the shared browser harness. |
| Medium · Standalone smoke database targeting, previously deferred | [customer-confirmation-smoke.mjs lines 5–15](../../integration-tests/customer-confirmation-smoke.mjs#L5) accepts independent HTTP and PostgreSQL targets. The integrated runner verified both bindings, so release tests exercised the mitigated path. Direct script invocation still depends on operator configuration. | Require a verified disposable binding in the standalone entry point. |
| Medium · Workspace lock after original session loss, previously deferred | [App.tsx line 48](../../chatbot-ui/src/App.tsx#L48) locks workspace actions while confirmation is pending. [App.tsx line 261](../../chatbot-ui/src/App.tsx#L261) applies that lock to Billing. Same-session recovery passed. Losing the original owner session can keep the tab locked even after opening a new session. | Provide an explicit, safe recovery handoff that preserves the reference and blocks replay from a session that does not own the draft. |
| Low · Default account notice, previously deferred | [Records.tsx line 139](../../chatbot-ui/src/Records.tsx#L139) offers confirmation without explaining automatic default billing account creation. The agent’s billing investigation binds an existing customer and account through scoped reads. | Explain the automatic account creation before the PoC 1 confirmation action. |
| Low · Decoded NUL in PoC 1 direct search, previously deferred | [CustomerSearchInput.java line 38](../../crm-backend/src/main/java/com/agenticcrm/core/CustomerSearchInput.java#L38) validates length and blank values. The new billing route rejects control characters before SQL, as verified in its HTTP suite. The PoC 1 route still uses the shared parser without that control-character check. | Reject control characters at the PoC 1 Core CRM search boundary and verify a structured client error. |

### Deferred acceptance finding

**Same-tool first-lookup priority.** The priority objective asks Gemma to look up the largest contribution first. It chose roaming in all ten fresh trials, including all five where the expired discount contributed INR 90.00 and roaming INR 30.00. Grounded reconciliation passed in each trial. The owner chose to keep the failed gate open during stabilization and early feature work, and revisit it once the implementation is clearer. [Priority objective](../../ai-agent/experiments/poc2_model.py#L13) · [Priority test protocol](POC2_TEST_SCENARIOS.md#p2-p01--same-tools-different-first-lookup) · [Fresh priority traces](../../integration-tests/evidence/poc2-m6-adaptation-20261201T024459808Z-25f9f5ab.json)

## 5. Release handoff

The proposed PoC 2 release baseline is the tested working-tree fingerprint above on `poc2-development`, with the project source, migrations, fixtures, tests, contracts, and sanitized verification evidence. The separate top-level architecture draft and PDF remain outside this proposed release scope. The shell launcher was corrected after an initial macOS Bash array error, and the restarted suite completed all runner modes. Chrome outage verification completed after the isolated profile cleanup retry described above.

The verification and review are complete. The priority gate and the other review findings remain open for later review. Release sign-off is pending. Approved fixes require a rerun of affected checks. A Git commit, tag, or publication requires explicit approval. [P2-M7 exit criteria](POC2_IMPLEMENTATION_PLAN.md#milestone-sequence)
