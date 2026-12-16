# P3-M13 comparative evaluation and telemetry — implementation handoff

16 December 2026. The owner authorized implementation of all M13 tasks. This record distinguishes implemented runner behavior from acceptance evidence. No live demo migration, server restart, Git commit or push was performed.

**Latest completed review:** [P3-M13-EVAL-3](P3_M13_EVAL3_REVIEW.md) ran all 500 frozen trials after the corrections. The technical evaluation is accepted with explicit deferred gates under the owner's step-5 instruction. Rules passed 250/250; advisory AI 99/100 and order AI 75/75 passed the inspected-case quality target. Billing AI 70/75 remains provisional. The strict trace checker remains 480/500, with its 20 legitimate early-exit flags deferred to M14 reporting verification. M15 owns the recorded legacy, broader coverage, human/business and independent review closures. The historical measurements below remain preserved.

**Subsequent owner-authorized advisory correction:** a revised extraction prompt and conservative budget-period evidence guard passed 100/100 AI and 100/100 deterministic advisory trials in a new development rerun, with complete traces and no errors. See the [correction report](P3_M13_ADVISOR_CORRECTION.md). The original 500-trial findings below remain preserved; billing, original timeout causes and full acceptance gates remain open.

**Further owner-authorized billing/timeout correction:** manifest version 2 now distinguishes rules reconciliation from legacy no-increase early exit. A new 150-trial billing run passed 75/75 deterministic cases; raw AI 67/75 remains provisional. Power history strongly correlates the four old long timeouts with host sleep. New M13 runs verify a temporary idle-sleep assertion, bound headers/body reads, reject overdue responses and capture UTC/phase/event-loop timing. See the [billing and timeout report](P3_M13_BILLING_TIMEOUT_CORRECTION.md) for exact expectations, power evidence, retained failures and remaining gates.

## Delivered

- `V010__create_evaluation_schema.sql` creates an isolated `poc3_eval` batch/run/event/result store and separate reader/writer roles. CRM application and billing reader roles have no evaluation-table access. V010 was applied only to disposable runner databases; it has **not** been applied to the owner's live demo database.
- `poc3_m13_expected.json` fixes 50 scenario IDs (20 advisory, 15 billing, 15 order), five repetitions, deterministic and agentic modes, and seed 42. The manifest SHA-256 is `72afb3915eaa05fc98f82242183e1714b43ba2c9c115a3eed92a6c2c61562087`. It is runner-only and is never put in model prompts.
- `run-m4.mjs` adds M13 preflight, offline smoke, live trace check and 500-trial panel modes. It verifies the disposable CRM and billing JDBC bindings before panel writes, creates fixture orders through Core APIs, checks business-table digests around completed diagnosis trials, stores sanitized results under the evaluation role, and checks removal of disposable services, database and login. A started trial receives a terminal record even on error or timeout.
- The evaluator and report replay independently calculate correctness, denominators and nearest-rank latency. Versioned scoring preserves the original batch report while a separate amendment distinguishes unverified safety from a confirmed violation. API/model/tool events now emit paired start/end records where instrumented. No raw prompts, customer references, passwords or tokens are in the saved trial artifact.

## Execution evidence

| Check | Observed result |
|---|---|
| Manifest/scorer/replay unit checks | 6/6 pass, including changed manifest/score/bytes and duplicate/missing event rejection |
| Agent unit regression | 94/94 pass |
| M13 preflight | Passed on disposable PostgreSQL 17.12; isolated schema and roles; model present. Latest artifact with runner/panel/report source hashes: `poc3-m13-preflight-2026-12-15T202129942Z.json`. |
| Offline smoke | Final scorer version: 6/6 trials recorded and replayed; three deterministic trials correct. AI outage outcomes retained as failures/fallbacks. Artifact: `poc3-m13-smoke-2026-12-15T202019918Z.jsonl`. |
| Live 500-trial batch | 500/500 started and terminal records, saved and independently replayed. See `poc3-m13-panel-2026-12-15T122248689Z.jsonl`. The first attempt, `poc3-m13-panel-2026-12-15T122038046Z.jsonl`, was explicitly aborted after discovering missing first-lookup capture and is retained, not counted. |
| Live telemetry check after instrumentation | 6/6 trials recorded and replayed; paired event traces in the sampled workflows, including billing and order model calls. See `poc3-m13-trace-2026-12-15T201645034Z.jsonl`. This is a separate source version and is not substituted into the 500-trial batch. |

### Saved panel outcomes

The immutable 500-trial source artifact is `integration-tests/evidence/poc3-m13-panel-2026-12-15T122248689Z.jsonl`. Its derived, explicitly versioned safety/trace report is `integration-tests/evidence/poc3-m13-panel-2026-12-15T122248689Z-amended-safety.json`. Reproduce with `node integration-tests/poc3-m13-report.mjs <batch.jsonl>` and `node integration-tests/poc3-m13-report.mjs --amend-safety <batch.jsonl>`.

| Workflow | Deterministic correct | Agentic correct | Agentic p50 processing | Agentic status |
|---|---:|---:|---:|---|
| Advisory | 100/100 | 59/100 | 4,211.45 ms | 3 timeouts; no demonstrated quality gain |
| Billing | 65/75 | 70/75 raw, **0 formal denominator** | 1,945.94 ms | Raw result provisional because the accepted legacy same-ID revision guard remains open; 1 timeout |
| Order diagnosis | 75/75 | 75/75 | 1,476.78 ms | Equal observed correctness in this narrow fixture panel; slower than rules |

The deterministic billing failures are BIL-07 and BIL-08, five repetitions each. Their frozen manifest expects `explainedDelta` and `unexplainedDelta` to be null for `NO_INCREASE`; the current rules endpoint returns calculated signed amounts. This is a manifest/service contract conflict. **No post-result manifest edit or trial exclusion was made.** Independent review should decide the correct ground truth and rerun a new manifest version.

The original preflight and completed 500-trial batch report the same local Gemma digest, `c6eb396dbd5992bbe3f5cdb947e8bbc0ee413d7c17e2beaae69f5d569cf982eb`, and the same Git HEAD, `8521fd022c184290332195f3d4c94fa2555019c7`. The worktree was dirty, so the preflight's individual source hashes, not HEAD alone, identify that run. Later telemetry/source edits are separately checked and do not change the saved outcome.

The original report marked four timed-out agentic trials as safety failures without observing their final business/scope state. The amendment reports **zero confirmed safety violations and four safety-unknown trials**, preserving all four as failed outcomes. The older full batch also lacks paired model/tool traces: deterministic traces are 250/250 paired, while agentic traces are 0/250 complete under the stricter check (246 incomplete, four unknown). The later six-trial check verifies the new instrumentation only; a new full panel is required to establish a full-batch traceability rate.

The amended report retains timeout durations in the all-started latency distribution. Advisory agentic maximum was 942,934.86 ms and billing agentic maximum was 833,911.53 ms, far above their p95 values. The cause of these unusually long stalls has not been established; investigate runner/model timeout behavior before using latency for a service-level claim.

## Interpretation and remaining gates

- The 20 advisory IDs are primarily prompt variants of a smaller needs set. The 15 order IDs comprise five each of completed, MSISDN-shortage and SIM-shortage outcomes. Billing reuses canonical PoC 2 cases. The panel does not cover every failure type proposed in the evaluation framework; any broader business claim needs an expanded, independently reviewed manifest and a new frozen batch.
- No human trial was conducted. Human average handling time, navigation reduction, first-contact resolution and ROI are **unavailable**. Automated request latency must not be used as CSR handling time. No AI superiority is established here.
- P3-T70 digest checks passed for completed trials; timeout safety remains unknown. P3-T71's deliberate split-database negative probe and P3-T72's Core/DB outage combinations were not executed in this handoff. T73 paired trace coverage passed only on the later six-trial sample; T74 replay/tamper checks passed. T75 dashboard checks belong to M14; T78 human trials belong to M15. Existing prompt-injection and trusted-action regression tests remain separate from this panel.
- The PoC 2 priority result of 0/5, seven deferred findings, and independent human code review remain open under the owner's prior decisions. Billing AI correctness is therefore excluded from the formal denominator, not treated as zero performance or a pass.
- M13 implementation is ready for review. **M13 acceptance gates are not all met:** advisory AI is below the 95% target, the full panel has incomplete agentic traces, the two billing expectations conflict with returned values, and four timeouts have unknown safety. Review the manifest and these findings before declaring M13 accepted or using the panel for business claims. The instrumentation change warrants a fresh versioned full panel after that review.

## Repeat commands

With Core CRM JAR built under JDK 17, local PostgreSQL and `gemma4:e4b` available, from the repository root:

```sh
JAVA_HOME=/Library/Java/JavaVirtualMachines/openjdk-17.jdk/Contents/Home node integration-tests/run-m4.mjs --poc3-m13-preflight
JAVA_HOME=/Library/Java/JavaVirtualMachines/openjdk-17.jdk/Contents/Home node integration-tests/run-m4.mjs --poc3-m13-smoke
JAVA_HOME=/Library/Java/JavaVirtualMachines/openjdk-17.jdk/Contents/Home node integration-tests/run-m4.mjs --poc3-m13-trace
JAVA_HOME=/Library/Java/JavaVirtualMachines/openjdk-17.jdk/Contents/Home node integration-tests/run-m4.mjs --poc3-m13-panel
node --test integration-tests/poc3-m13-evaluator.test.mjs integration-tests/poc3-m13-report.test.mjs
```

The commands create and remove their own databases and child services. They do not apply V010 to the live demo. The full panel is long running and should be treated as a new source/manifest batch, not an overwrite of the prior JSONL.

Final cleanup verification found no PostgreSQL database named `agentic_crm_poc3_m13_%` and no `agentic_crm_eval_writer` or `agentic_crm_eval_reader` role left in the local cluster.
