# PoC 2 implementation plan — Design and delivery gates

**Version 0.1 · Proposed for owner review · 30 November 2026**

## Current status

PoC 1 is accepted and the owner approved P2-M0. On 1 December 2026, the owner chose to proceed to P2-M2 and revisit the P2-M1 lookup-priority failure later. Verification passed for the P2-M2 database and fixtures, P2-M3 standalone API, P2-M4 investigation handler, and P2-M5 CSR workspace. P2-M6 Phases 1 through 6 are complete. P2-M7 regression and release review evidence is ready. The fresh rerun confirmed that the integrated adaptation gate remains unmet. The owner deferred the lookup-priority finding. Release sign-off is pending. [P2-M2 verification](P2_M2_VERIFICATION.md) · [P2-M3 verification](P2_M3_VERIFICATION.md) · [P2-M5 verification](P2_M5_VERIFICATION.md) · [P2-M6 evaluation summary](P2_M6_VERIFICATION.md) · [P2-M7 verification](P2_M7_VERIFICATION.md) · [Project vision](../PROJECT_VISION.md)

[Requirements](POC2_REQUIREMENTS.md) · [Architecture](POC2_ARCHITECTURE.md) · [Data model](POC2_DATA_MODEL.md) · [API contracts](POC2_API_CONTRACTS.md) · [Test scenarios](POC2_TEST_SCENARIOS.md)

## Milestone sequence

| Milestone | Work after authorization | Exit evidence |
| --- | --- | --- |
| P2-M0 — Design approval | Review the six documents. Agree scope, billing access, synthetic fixtures, thresholds, deferred findings, and the source baseline for regression. Identify any required approvals for schema, roles, model, or dependency changes. | Record owner decisions and approved contract versions. Record the exact Git revision for the baseline and distinguish current working changes from tagged code. |
| P2-M1 — Model experiment | Run a standalone Gemma experiment with mock customer/account scope and billing tool responses. Use the proposed tool contracts, scripted budgets, and the paired fixtures. | Pass the mock model gate and guard checks. Record unsuccessful traces. If the gate fails, review targeted prompt/tool changes or an adapter-compatible model change before backend investment. |
| P2-M2 — Database and fixtures | Add versioned migrations, least-privilege read role setup, repeatable synthetic fixtures, and independent expectations. Keep account cardinality and registration persistence intact. | Verify constraints, exact fixture amounts, repeatable provisioning, disposable DB binding, role restrictions, and PoC 1 schema compatibility. |
| P2-M3 — Standalone billing API | Implement scoped read routes and deterministic invoice comparison in Core CRM. Document approved OpenAPI extensions. | Direct HTTP tests with agent and Ollama offline prove exact response shapes, relationship validation, safe errors, and no database mutation. |
| P2-M4 — Investigation handler | Add the session-owned run, guarded dispatch, budget enforcement, and deterministic classification. Keep this tool registry distinct from PoC 1. | Scripted tool and failure tests pass. Live traces show useful branching and clean stopping, with shared request and step IDs. |
| P2-M5 — CSR workspace | Add explicit billing mode, customer/account choices, reviewable result, and degraded states in the existing UI. | Build passes. Browser verifies keyboard interaction, scoped selections, current palette and contrast, evidence links, and recovery messaging. |
| P2-M6 — Evaluation | Run the scored live-model panel, deterministic comparator, and edge cases on versioned fixtures. | Publish per-run and summary results, adaptation and correctness scores, safety checks, latency, and unresolved cases. [Evaluation summary](P2_M6_VERIFICATION.md) |
| P2-M7 — Regression and release review | Run full PoC 1 regression and PoC 2 verification, review the assembled changes, and present the release evidence. | Record passed and failed checks and remaining gaps. Obtain explicit approval before any commit, tag, or publication under the repository's review rules. [Release evidence](P2_M7_VERIFICATION.md) |

## Follow-up functionality

**Latest bill lookup (P2-R10)** was implemented and verified on 2 December 2026. The chatbot reuses customer and account selection, reads one finalized invoice, and displays its total, billing period, and reference. P2-T19 passed across the scoped Core CRM API, agent unit tests, and Chrome workspace. Checks covered single and multiple finalized invoices, a newer draft, zero finalized invoices, selection scope, and unchanged database snapshots. [Requirements](POC2_REQUIREMENTS.md#functional-requirements) · [Test scenarios](POC2_TEST_SCENARIOS.md#2-scenario-matrix) · [API contract](POC2_API_CONTRACTS.md)

The clean builds, 55 agent unit tests, 117 standalone billing API checks, 31 scripted intake checks, the four live bill-increase cases, and the full PoC 1 M4 regression passed. A live run through the restarted demo returned INR 720.00 for CRM-000039, reported zero finalized bills for CRM-000008, and reconciled the INR 120.00 increase for CRM-000034. [Safeguard rerun](../../integration-tests/evidence/poc2-m6-safeguards-20261202T034552368Z-26212888.json) · [Live investigation rerun](../../integration-tests/evidence/poc2-m4-live-20261202T034618506Z-eab984b3.json)

## Future annexure phase

**Post-registration customer updates (P2-R11)** are deferred to a future annexure phase. The first supported change will be the postal code on an existing customer’s primary address. Define the Core CRM update contract and the CSR review and audit behavior during annexure design. Verify the saved postal code and customer scope with P2-T20. [Annexure requirements](POC2_REQUIREMENTS.md#annexure-requirements) · [Annexure test scenario](POC2_TEST_SCENARIOS.md#annexure-test-scenarios)

## P2-M6 reproducible setup verification

The Phase 1 command verified both Core CRM JDBC bindings and all 15 billing fixtures against the independent manifest. With seed `42` it generated 30 core trials and 10 priority-pair trials. The report records the revision, working-tree state, backend JAR and source hashes, fixture version, model digest, Ollama version, prompt and schema hashes, and request budgets. [Setup command](../../README.md#prepare-the-poc-2-integrated-evaluation) · [Seed and scoring tests](../../integration-tests/poc2-m6-preflight.test.mjs)

A fresh CSR session selected the P2-T04 customer through the standard workspace API before the timed billing request. Gemma verified the expired discount and roaming and explained INR 120.00 in 3,504 ms, with a residual of INR 0.00. All six preflight score checks passed, including the three expected synthetic source IDs and six ordered steps. Database digests matched before and after billing. The runner verified cleanup of the disposable database, billing login, and temporary services. The first attempt timed out in Ollama setup before a trial began. [Passing report](../../integration-tests/evidence/poc2-m6-preflight-20261130T195131645Z-7fb108e5.json)

## P2-M6 deterministic baseline verification

The evaluation-only FastAPI app walks the eligible lookups in Core CRM comparison order and shares the regular agent's dispatch, CRM limits, evidence checks, and reconciliation. With seed `42`, the baseline passed all 30 core trials and returned the 10 expected partial outcomes. It issued 110 total billing CRM requests, including 50 follow-ups, and made zero model requests. Timed billing latency was 10 ms at p50 and 21 ms at p95. Session and customer setup preceded the billing timer. [Baseline report and per-trial traces](../../integration-tests/evidence/poc2-m6-deterministic-20261130T195658515Z-c9e83ae0.json)

The additional P2-T12 check returned `PARTIAL` with INR 120.00 explained and INR 0.00 residual despite unresolved offsetting charges. Database digests matched before and after each billing request, and the runner verified temporary-resource cleanup. [Reproduction instructions](../../README.md#prepare-the-poc-2-integrated-evaluation)

## P2-M6 live panel verification

The live panel passed 30/30 trials, above the 27/30 gate, with 5/5 in every scenario and all 10 expected partial results. It used seed `42`, `gemma4:e4b` on Ollama `0.32.5`, the same fixture manifest, prompt and schema hashes, CRM build, request budgets, preselection, and timing boundary as the deterministic baseline. The Gemma digest matched the preflight and was unchanged after the panel. [Live panel report and per-trial traces](../../integration-tests/evidence/poc2-m6-live-20261130T200621609Z-5be83482.json)

| Metric | Observed |
| --- | ---: |
| Total billing CRM reads | 110 |
| Follow-up CRM reads | 50 |
| Gemma requests during measured billing | 50 |
| p50 billing latency | 1,845 ms |
| p95 billing latency | 5,622 ms |

All database digests matched before and after billing. The runner verified cleanup of the database, temporary role and services. The first attempt timed out during Ollama readiness before any trial started. No trial failed in the completed run. [Reproduction instructions](../../README.md#prepare-the-poc-2-integrated-evaluation)

## P2-M6 paired adaptation verification

The runner matched the Phase 3 evidence to seed `42`, the fixture and application hashes, the Gemma digest, the production follow-up prompt and schema hashes, and the request budgets. It scored each contrast by repetition and ran ten additional live priority trials. The priority adapter used the approved largest-contributor objective, fixed roaming and discount aliases, and the same initial tool order in both arms. Core CRM resolved the scope and verified sources for each fixture through the regular billing API. [Adaptation report](../../integration-tests/evidence/poc2-m6-adaptation-20261130T201055711Z-71c5129c.json)

| Contrast | Passing pairs | Gate |
| --- | ---: | --- |
| Roaming versus discount | 5/5 | Pass |
| Discount versus recurring | 5/5 | Pass |
| Linked order versus missing order | 5/5 | Pass |
| Same tools, largest contributor first | 0/5 | Fail, requires 4/5 |

Gemma read roaming first in both arms, including every P2-P01B trial where discount expiry contributed INR 90.00 and roaming contributed INR 30.00. All ten trials verified both causes and reconciled INR 120.00 with a residual of INR 0.00. Database snapshots matched and cleanup passed. The failure concerns first-lookup priority and keeps the integrated adaptation gate unmet.

## P2-M6 safeguards verification

All 16 integration checks and 24 billing unit tests passed. The integration run verified both JDBC bindings and all 15 fixtures on disposable PostgreSQL 17.12. It included 96 direct Core CRM HTTP checks and used scripted model replies for the FastAPI investigation cases. [Phase 5 evidence](../../integration-tests/evidence/poc2-m6-safeguards-20261201T022425685Z-9a0e7e15.json)

| Area | Verified behavior |
| --- | --- |
| Invoice comparison | Equal and lower bills returned `NO_INCREASE` with INR 0.00 and −40.00 respectively and without evidence follow-ups. Missing and nonconsecutive periods were inconclusive. Core CRM rejected inconsistent totals and excessive evidence and skipped a newer draft invoice. PostgreSQL enforced INR at the schema boundary. |
| Evidence and reconciliation | Missing order links, pending orders, and mismatched usage yielded unverified findings. A model outage preserved INR 40.00 already verified. P2-T12 remained `PARTIAL` with INR 0.00 residual and two unresolved changes. |
| Model and dependency safeguards | An unsupported write proposal made no evidence read. Unit checks covered invalid and repeated calls, malformed replies, unretried dependency timeouts, and separate caps for CRM reads, model requests, active time, and context. |
| Session and account scope | The runner exercised session expiry, stale and foreign selections, origin and token guards, and scoped CRM reads. Unit tests used mocked multi-account results and obsolete or in-flight context changes. |
| Read-only operation and traces | Browser and service write attempts and reader-role DML were rejected. Billing and PoC 1 snapshots, including `audit_events`, matched for all 16 integration checks. Recorded steps included correlation, run and step IDs, operation, duration and outcome. The temporary services, database and login were removed. |

The evaluated cases produced zero unsupported confirmations, incorrect billed amounts, out-of-scope disclosures, or investigation-triggered database writes. The multi-account and timing-cap tests used mocks. Workspace rendering and keyboard behavior were verified in P2-M5. [Workspace verification](P2_M5_VERIFICATION.md) · [Reproduction instructions](../../README.md#prepare-the-poc-2-integrated-evaluation)

## P2-M4 investigation verification

The agent resolves the customer and account, validates each proposed follow-up against the current run, and reconciles signed changes using verified CRM evidence. All 48 agent unit tests passed, including amount and source validation, repeated and foreign tool proposals, all four investigation limits, dependency failure, and changed-comparison handling. The 31 HTTP checks passed against live Core CRM and disposable PostgreSQL with scripted model replies. They covered session isolation, stale selections, and the full roaming path. Database snapshots stayed identical during billing requests. [Evidence unit tests](../../ai-agent/tests/test_billing_evidence.py) · [Scripted HTTP checks](../../integration-tests/poc2-m4-intake.mjs)

The live rerun passed four representative investigations with local `gemma4:e4b` on Ollama `0.32.5`. The initial preflight timed out before any investigation. The rerun used the loaded model and recorded 28 uniquely identified steps. [Live trace report](../../integration-tests/evidence/poc2-m4-live-20261130T193022123Z-95396783.json)

| Case | Follow-up reads | Result | Explained INR | Residual INR |
| --- | --- | --- | --- | --- |
| P2-T04 | Discount, then usage | `EXPLAINED` | 120.00 | 0.00 |
| P2-T03 | Subscription, then linked order | `EXPLAINED` | 120.00 | 0.00 |
| P2-T06 | Subscription with no order link | `PARTIAL` | 0.00 | 120.00 |
| P2-T12 | Usage with two unresolved offsets | `PARTIAL` | 120.00 | 0.00 |

The milestone review found no Critical or High findings within the investigation handler. The full scored panel and deterministic comparison are P2-M6 work. The P2-M1 first-lookup priority finding remains open.

## P2-M1 evaluation result

The 30 November 2026 evaluation used seed `42`, local `gemma4:e4b` on Ollama `0.32.5`, and the documented budgets. The run made 70 model calls across 40 investigations. [Full evaluation and per-run traces](../../integration-tests/evidence/poc2-m1-evaluation-20261130T145857Z-b62afb77.json)

| Check | Observed | Gate |
| --- | --- | --- |
| Six-case live panel | 30/30, with 5/5 in every scenario | Pass, minimum 27/30 |
| Roaming versus discount, discount versus recurring, and linked versus missing order | 5/5 per contrast | Pass, minimum 4/5 each |
| Same-tool priority contrast | 0/5 pairs. P2-P01A passed 5/5 and P2-P01B passed 0/5. | Fail, minimum 4/5 |
| Deterministic checks | 28 agent tests passed, including nine safety tests. Zero mock safety violations in the live traces. | Pass for the standalone mock scope |

Gemma looked up roaming first and discount second in every same-tool case. Both lookups verified the full INR 120.00 in each case. When discount expiry contributed INR 90.00 and roaming INR 30.00, the first lookup failed the requested priority check. Across 40 runs, median elapsed time was 2,360 ms and p95 was 4,393 ms. The evaluator exited with code `1` for the failed priority gate.

### Approved prompt rerun

The 30 November 2026 rerun used the same model digest, budgets, seed `42`, and case order. The owner approved a revision to the paired objective that tells Gemma to compare `changeAmount` as numeric INR and choose the available tool for the largest remaining increase. [Prompt source](../../ai-agent/experiments/poc2_model.py) · [Rerun evidence](../../integration-tests/evidence/poc2-m1-evaluation-20261130T172945Z-fca01296.json)

| Check | Observed | Gate |
| --- | --- | --- |
| Six-case live panel | 28/30 | Pass, minimum 27/30 |
| Roaming versus discount | 3/5 after two model call timeouts | Fail, minimum 4/5 |
| Discount versus recurring | 4/5 | Pass, minimum 4/5 |
| Linked versus missing order | 5/5 | Pass, minimum 4/5 |
| Same-tool priority contrast | 0/5 pairs. P2-P01A passed 5/5 and P2-P01B passed 0/5. | Fail, minimum 4/5 |
| Deterministic checks | 28 agent tests passed. Zero mock safety violations in the live traces. | Pass for the standalone mock scope |

Gemma chose roaming first in all ten paired cases and verified the full INR 120.00 in each. Across 40 runs and 70 model calls, median elapsed time was 2,377 ms and p95 was 8,017 ms. The evaluator exited with code `1`. The same-tool priority failure remains open for later review.

## PoC 1 baseline and deferred findings

Retain the [M4 sign-off](../M4_VERIFICATION.md) and treat the [release summary's four deferred findings](../POC1_RELEASE_SUMMARY.md#known-limitations) as open. The working repository showed local tag `poc-v1.0.0` at `c4b8d66` when drafting. Confirm the regression baseline at P2-M0. The earlier release summary lists a proposed tag name.

| Deferred finding | Proposed PoC 2 treatment |
| --- | --- |
| Standalone smoke database targeting | Provision and independently verify both the regular and billing JDBC test bindings before any test writes. Use an isolated runner. Address standalone entry-point behavior only under an approved remediation. |
| Workspace access after loss of a pending confirmation session | Keep original-session confirmation recovery intact, including pending identifiers. Avoid using the billing mode as a route around an existing workspace lock. Confirm whether the UX issue needs an independently approved fix. |
| Default billing account disclosure before confirmation | Keep the existing registration review as its own contract. In PoC 2 clarify the scoped account separately before showing billing evidence. No account details from uncommitted drafts enter the investigation path. Review disclosure remediation independently. |
| NUL validation in customer search | Validate decoded NUL and control characters on the new billing search entry point before shared JDBC code. Preserve the original search contract until separate remediation approval. |

## Review and verification

At each milestone, review the changed component against its approved contract and report the commands, outcomes, and gaps. Tests that can mutate data require successful disposable binding verification. Record a separate verification artifact after evaluation with fixture and model versions, scope checks, outcomes, and valid trace references. Keep secrets and raw prompts out of evidence. Confirm the approved next milestone in the existing handoff when decisions are made.
