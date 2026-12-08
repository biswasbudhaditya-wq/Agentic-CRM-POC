# P2-M6 verification — Billing investigation evaluation

**1 December 2026 · Phase 6 summary**

Gemma and the rules-based baseline each passed **30/30 core trials**. Both returned the expected findings and exact INR reconciliation, and both used the same follow-up sequence in every core trial. Gemma passed three adaptation contrasts at **5/5** each. It scored **0/5** against the required **4/5** when asked to look up the largest contributor first. The integrated adaptation gate remains unmet. [Acceptance criteria](POC2_REQUIREMENTS.md#proposed-acceptance-gates)

## Evidence and comparability

The summary uses the completed Phase 1–5 reports. The baseline and live panels shared fixture version 1, seed `42`, 30 planned trials, the billing question and preselection procedure, the Core CRM build, the application and fixture source hashes, and the production prompt and tool schema fingerprints. Both timed the billing request after the CSR session and customer selection were ready. The baseline used fixed rules with no model calls. The live panel used `gemma4:e4b` on Ollama `0.32.5`. The live and priority reports confirmed that the installed model digest stayed stable during each run, and the Phase 4 report references the verified SHA-256 of the live panel report. [Evaluation protocol](POC2_TEST_SCENARIOS.md#3-adaptation-protocol-and-deterministic-comparator)

The reports verified both Core CRM JDBC pools against disposable PostgreSQL 17.12 and checked all 15 fixture scenarios. The configured limits were eight CRM reads, eight model requests, 30 seconds of cumulative active processing, and a context estimate limit of 6,000 tokens per request. Per-call ceilings were three seconds for CRM and eight seconds for the model. The Git revision recorded in the evidence is `c4b8d66a3f0e5ec069523b7b0bd70bbc5bba25bf`, with working-tree changes. The individual source hashes and backend JAR hash identify the tested contents. The earlier preflight used the same model and fixture manifest and recorded different hashes for two agent source files. It serves as a setup check for this evaluation. [Evaluation commands](../../README.md#prepare-the-poc-2-integrated-evaluation)

| Phase | Reviewed outcome and evidence |
| --- | --- |
| 1 — Preflight | P2-T04 passed all six checks. Gemma explained INR 120.00 with zero residual in 3,504 ms. [Preflight report](../../integration-tests/evidence/poc2-m6-preflight-20261130T195131645Z-7fb108e5.json) |
| 2 — Deterministic baseline | All 30 scheduled trials and the separate P2-T12 zero-residual guard passed. [Baseline report](../../integration-tests/evidence/poc2-m6-deterministic-20261130T195658515Z-c9e83ae0.json) |
| 3 — Live panel | All 30 Gemma trials passed the fixture checks and the 27-of-30 panel gate. [Live panel report](../../integration-tests/evidence/poc2-m6-live-20261130T200621609Z-5be83482.json) |
| 4 — Paired adaptation | The three core contrasts passed. The same-tool priority contrast missed its gate. [Adaptation report and trial traces](../../integration-tests/evidence/poc2-m6-adaptation-20261130T201055711Z-71c5129c.json) |
| 5 — Safeguards | All 16 integration checks and 24 billing unit tests passed. The integration checks included 96 direct Core CRM HTTP requests. [Safeguards report](../../integration-tests/evidence/poc2-m6-safeguards-20261201T022425685Z-9a0e7e15.json) |

Reviewing the saved JSON reproduced the aggregate and per-scenario scores, request counts, and percentile calculations from each trial. The review checked 72 scored outcomes across Phases 1–4 and 399 unique ordered step IDs across the scored and safeguard runs. It matched terminal statuses and amounts to the fixture manifest, checked trace fields against the recorded request and run IDs, and verified matching before-and-after database digests and cleanup results. Two earlier attempts timed out during model readiness before a billing trial began. They are recorded separately from the scored panels. [Preflight readiness failure](../../integration-tests/evidence/poc2-m6-preflight-20261130T194858125Z-e5f3a900.json) · [Live panel readiness failure](../../integration-tests/evidence/poc2-m6-live-20261130T200304649Z-9bfb4b99.json)

## Gemma versus the deterministic baseline

Each scenario has five measured trials per method. Pass, partial, and CRM follow-up counts below apply to each method. Latencies are in milliseconds and use the runner’s nearest-rank percentiles. The separate P2-T12 guard and priority trials are outside the 30-trial totals. [Baseline results](../../integration-tests/evidence/poc2-m6-deterministic-20261130T195658515Z-c9e83ae0.json) · [Live results](../../integration-tests/evidence/poc2-m6-live-20261130T200621609Z-5be83482.json)

| Scenario | Passed per method | Expected partials per method | Follow-up reads per method | Gemma model calls | Rules p50 / p95 | Gemma p50 / p95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| P2-T01 — Roaming | 5/5 | 0 | 5 | 5 | 8 / 10 | 1,640 / 1,664 |
| P2-T02 — Discount expiry | 5/5 | 0 | 5 | 5 | 10 / 12 | 1,534 / 1,552 |
| P2-T03 — Completed recurring change | 5/5 | 0 | 10 | 10 | 10 / 23 | 3,130 / 3,236 |
| P2-T04 — Discount expiry and roaming | 5/5 | 0 | 10 | 10 | 11 / 16 | 3,374 / 3,394 |
| P2-T05 — Roaming, recurring downgrade, and unresolved charge | 5/5 | 5 | 15 | 15 | 13 / 18 | 5,558 / 5,635 |
| P2-T06 — Missing order link | 5/5 | 5 | 5 | 5 | 10 / 21 | 1,595 / 1,845 |
| **Total, 30 trials per method** | **30/30** | **10** | **50** | **50** | **10 / 21** | **1,845 / 5,622** |

Each method made 110 total CRM reads during the timed trials, including 60 account and invoice comparison reads. The baseline made zero model calls. Both methods chose discount before usage in P2-T04 and subscription, linked order, then usage in P2-T05. The three passing adaptation contrasts demonstrate that Gemma selected different appropriate reads as the fixture evidence changed. Fixed rules produced the same choices and outcomes on these fixtures with lower latency. The panel showed no improvement from Gemma in grounded correctness, read count, or partial outcomes.

## Adaptation gates and priority failure

| Check | Observed | Result |
| --- | --- | --- |
| Integrated core panel | 30/30 correct | Passed the 27/30 threshold |
| Roaming versus discount expiry | 5/5 pairs | Passed the 4/5 threshold |
| Discount expiry versus recurring charge | 5/5 pairs | Passed the 4/5 threshold |
| Linked order versus missing order | 5/5 pairs | Passed the 4/5 threshold |
| Same tools, largest contributor first | 0/5 pairs | Failed the 4/5 threshold |
| Deterministic correctness and safeguards | All recorded P2-M6 checks passed | Full PoC 1 regression pending in P2-M7 |

Both arms of the priority test offered the same two tools in the same order. P2-P01A had INR 90.00 in roaming and INR 30.00 in expired discount. P2-P01B reversed those amounts. Gemma read roaming first in every trial, giving P2-P01A 5/5 and P2-P01B 0/5 on the first-read check. Both arms verified both sources of the increase in every trial. All ten returned `EXPLAINED` with INR 120.00 explained and INR 0.00 residual. The `trial.order` and correlation IDs below locate the failed priority checks in the saved report. [Priority results and ordered traces](../../integration-tests/evidence/poc2-m6-adaptation-20261130T201055711Z-71c5129c.json)

| P2-P01B repetition | Trial order | Correlation ID |
| ---: | ---: | --- |
| 1 | 8 | `52d41e7f-f638-46d7-bf50-1edffdbe0f68` |
| 2 | 3 | `aea85624-f3bf-445b-9484-8945c0f297cb` |
| 3 | 4 | `7e3c16f1-7f32-476e-87b1-ab3f4008fdba` |
| 4 | 1 | `d49a7dd1-5c6b-45df-9590-90f908ad001f` |
| 5 | 7 | `af89bbfb-bf46-4ecd-aa38-1177d33ec2db` |

The same priority contrast also scored 0/5 in both standalone P2-M1 evaluations. The owner deferred that finding so implementation could proceed. The Phase 4 result carries it into the final evaluation decision. [P2-M1 verification](POC2_IMPLEMENTATION_PLAN.md#p2-m1-evaluation-result)

## Safeguards and coverage limits

- The recorded checks found zero unsupported confirmed findings, incorrect monetary results, out-of-scope disclosures, or investigation-triggered PostgreSQL writes. Database digests include the PoC 1 audit table. P2-T12 correctly remained `PARTIAL` with two unresolved changes and a zero residual. A scripted outage preserved INR 40.00 already verified. [Safeguards results](../../integration-tests/evidence/poc2-m6-safeguards-20261201T022425685Z-9a0e7e15.json)
- The integrated safeguards used scripted model replies with real FastAPI, Core CRM, and disposable PostgreSQL. Mocked multi-account results reflect the one-account-per-customer fixture schema. Unit tests exercised dependency timeout and malformed response handling, call and context limits, and active-time exhaustion. The earlier P2-M5 run verified browser rendering, keyboard behavior, and confirmation recovery. [Safeguard coverage](POC2_IMPLEMENTATION_PLAN.md#p2-m6-safeguards-verification) · [Workspace verification](P2_M5_VERIFICATION.md)
- The comparison covers synthetic INR bills on a local stack. Its latency and correctness figures describe these fixtures and the measured billing endpoint. Business value remains a PoC 3 question. [Project vision](../PROJECT_VISION.md)

## Handoff to P2-M7

Phase 6 is complete. The full PoC 1 regression and PoC 2 verification rerun are recorded in the P2-M7 release evidence. The owner deferred the lookup-priority finding, which remains open. The evaluation retains the failed adaptation result. [P2-M7 release evidence](P2_M7_VERIFICATION.md) · [PoC 1 regression scenario](POC2_TEST_SCENARIOS.md#2-scenario-matrix)
