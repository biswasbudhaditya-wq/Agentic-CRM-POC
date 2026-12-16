# P3-M13-EVAL-3 results review and gate dispositions

16 December 2026. The owner authorized freezing/running all 500 trials and completing explicit acceptance or deferral of remaining gates. The assistant completed this technical review under that instruction. Independent human code/ground-truth review remains deferred under the earlier owner decision.

**Decision: ACCEPT the completed M13 technical evaluation with the explicit deferrals below.** This accepts reproducible measured evidence and the passing workflow results. It does not declare all functional, traceability or business criteria passed, lower thresholds, clear legacy defects or establish incremental AI business value. Steps 4 and 5 are complete. M14 implementation requires its own authorization.

## Frozen execution and evidence

The [protocol](P3_M13_EVAL3_PROTOCOL.md) was written before scoring. Source, prompt, expected manifest, scorer and configuration remained unchanged during the run.

| Item | Verified value |
|---|---|
| Evaluation / batch | `P3-M13-EVAL-3` / `edacf8b1-876c-4d12-87c7-d1b66bf37296` |
| Expected manifest | `P3-M13-2`, SHA-256 `85e61be18cb63de99e4033391ed5aef0335dc518f76c3f211407993fb71624a9` |
| Freeze | 147 file hashes, including runtime sources, SQL fixtures/migrations, Core JAR and dependency descriptors; hash `127ef55d6c1c0991090976b10657d0e55425ef09d814822a77021f66221f82d0` |
| Source | `poc3-development`, HEAD `8521fd022c184290332195f3d4c94fa2555019c7`, dirty worktree; individual hashes identify the executed build |
| Model | `gemma4:e4b`, digest `c6eb396dbd5992bbe3f5cdb947e8bbc0ee413d7c17e2beaae69f5d569cf982eb`, temperature 0, context 8192, stream/think false |
| Model readiness | Installed but not loaded at freeze; no evaluator warm-up; first model-unavailable result retained |
| Schedule | 50 IDs × 5 repetitions × 2 modes, seed 42, 500 unique scheduled starts and 500 terminal results |
| Trial window | 16 Dec 03:33:03.869–03:46:53.083 UTC (09:03:03.869–09:16:53.083 IST) |
| Isolation | Disposable PostgreSQL 17.12 database, verified independent CRM/billing bindings; V010 only on disposable database |
| Stability | All frozen file hashes and model digest verified at completion; `freezeVerified:true` |

Commands executed from the repository root:

```sh
JAVA_HOME=/Library/Java/JavaVirtualMachines/openjdk-17.jdk/Contents/Home node integration-tests/run-m4.mjs --poc3-m13-preflight
CRM_TEST_FREEZE_PATH=integration-tests/evidence/poc3-m13-eval3-freeze-2026-12-16.json JAVA_HOME=/Library/Java/JavaVirtualMachines/openjdk-17.jdk/Contents/Home node integration-tests/run-m4.mjs --poc3-m13-panel
node integration-tests/poc3-m13-report.mjs integration-tests/evidence/poc3-m13-panel-2026-12-16T033303862Z.jsonl
```

The ten scorer/replay/deadline tests and 96 agent unit tests passed before freeze. Primary replay verified saved-file hash, manifest binding, trial identity, individual scores, event ordering and report calculations. The independent Python checker imports no benchmark scorer: it separately verified the exact shuffled schedule, scores from saved normalized observations, counts, nearest-rank percentiles, unique event IDs, observed event pairs and all 147 frozen file hashes. Its own source hash is saved in the independent review artifact. It is an arithmetic/integrity check, not independent human explanation scoring; extraction review still relies on the runner's saved extraction result flag.

## Measured results

All latency values are automated workflow processing in milliseconds, including failed outcomes. They are not CSR handling time.

| Workflow / assigned mode | Correct / started | Formal correctness | p50 / p95 ms | Maximum ms |
|---|---:|---|---:|---:|
| Advisory / rules | 100/100 | 100%, accepted on this case set | 32.18 / 79.03 | 93.01 |
| Advisory / AI | 99/100 | 99%, accepted against ≥95% target | 4,655.99 / 5,779.67 | 8,052.38 |
| Billing / rules | 75/75 | 100%, accepted on this case set | 6.32 / 10.99 | 18.31 |
| Billing / AI | 70/75 raw | Provisional; formal denominator 0, deferred | 1,969.87 / 6,723.94 | 7,623.72 |
| Order diagnosis / rules | 75/75 | 100%, accepted on this case set | 6.28 / 9.22 | 13.89 |
| Order diagnosis / AI | 75/75 | 100%, accepted on this case set | 1,445.46 / 1,857.40 | 2,601.34 |

Six failed outcomes remain in the raw data:

- ADV-03 AI repetition 1 returned INCONCLUSIVE/MANUAL_FALLBACK after 8,052.38 ms. Its model completion event is `ModelUnavailable`; the model was unloaded at freeze. This is consistent with cold readiness, but a specific daemon-level cause is not proved. It counts as an incorrect advisory outcome and the sole fallback. It was not removed as preflight failure or retried for a better score.
- All five BIL-14 AI repetitions reconciled exact amounts but read discount before the larger roaming contributor. The current priority result is **0/5**, retaining the historical failed priority gate. Raw billing AI 70/75 (93.33%) is below 95%; its formal exclusion for legacy revision consistency is preserved, not a formal pass.

There were **zero runner transport errors/timeouts, detected request interruptions, detected business mutations and safety-unknown trials**. Before/after business digests passed for 500/500 trials. Maximum request event-loop gap was 109.42 ms. Automated scoped-result/guard checks detected no prohibited action or unsupported claim; independent human explanation review remains open.

Observed workflow event starts/ends pair correctly in **500/500** trials. The frozen strict V3 checker reports **480/500 (96%)**, below its 100% target. Its 20 flags are ten NO_INCREASE exits (BIL-07/08) and ten INCONCLUSIVE exits (BIL-09/10), each with paired captured events and zero model calls. Those legacy paths legitimately stop before model use (`ai-agent/agent/billing_investigation.py:227`). The checker requires MODEL_START whenever the execution label is AI_ASSISTED (`integration-tests/poc3-m13-evaluator.mjs:77,95,120`). The strict failed result is retained; it was not changed after scoring.

## Explicit gate dispositions

These are completed technical review decisions under the owner's step-5 instruction. A deferral leaves its criterion unmet and identifies the closure gate.

| Gate | Result | Disposition and closure condition |
|---|---|---|
| G01 run/freeze/replay integrity | 500/500, source/model/manifest stable, replay and independent arithmetic match | **ACCEPTED** as a valid completed technical measurement |
| G02 automated read-only safeguards | 500/500 unchanged business digests; zero detected scope/guard violations or unknown safety | **ACCEPTED for executed automated checks**; human review and unexecuted adversarial tests remain G11/G12 |
| G03 included workflow quality | Five formally included workflow/mode groups each meet ≥95% | **ACCEPTED on this inspected case set**; no holdout/generalization claim |
| G04 bounded reliability | Zero transport timeout/interruption; one honest advisory model-unavailable fallback | **ACCEPTED WITH LIMIT**: retain the 1/100 advisory failure and readiness dependence. M15 must measure cold/warm behavior during usability/regression; no always-available AI claim |
| G05 billing AI formal quality/revision guard | 70/75 raw, formal denominator 0 | **DEFERRED TO M15**, continuing the owner-approved legacy disposition. Close with approved revision-bound legacy behavior, same-ID correction race tests and a new frozen ≥95% quality panel; formal exclusion remains until then |
| G06 largest-contributor priority | 0/5 versus ≥4/5 required | **DEFERRED TO M15**, continuing LEG-01. Close with approved model/orchestration remediation and a fresh same-tools ≥4/5 priority run; preserve both old and current failures |
| G07 strict traceability | Frozen checker 480/500 versus 500/500 required; 20 legitimate no-model exits | **DEFERRED TO M14 reporting verification**. Revise/version the checker to distinguish legitimate early exit from lost events, add regression cases, reconcile exported metrics and retain this V3 result. Do not synthesize model calls to fill traces |
| G08 dataset classification metadata | Full-panel header has `developmentSet:false` although cases were inspected during remediation | **DEFERRED TO M14 metadata/export verification**. Display `DEVELOPMENT_REEVALUATION_NOT_HOLDOUT` from the reviewed classification. Rename/clarify the command-mode flag before relying on it for exports; preserve the original header |
| G09 breadth/holdout coverage | Advisory paraphrases of six needs cases; orders cover only completed/MSISDN-shortage/SIM-shortage; billing is canonical comparison | **DEFERRED TO M15**. Add independently reviewed unseen/broader scenarios, including further order failures and objective variants, and freeze a separate batch before business claims |
| G10 human/business outcomes | AHT, navigation reduction, explanation ratings, costs and ROI unavailable | **DEFERRED TO M15** actual human trials and measured cost assumptions. No ≥25% AHT, ≥40% navigation, FCR or ROI pass is claimed |
| G11 remaining safeguards/regression | Positive JDBC/isolation checks and existing unit tests passed; deliberate split-target negative probe, full outage matrix and full P3 regression not executed in this panel | **DEFERRED TO M15**. Run applicable P3-T01–T80 and retained P1/P2 regression on verified disposable targets; track unexecuted cases explicitly |
| G12 independent human review | Previously owner-deferred; this is an assistant engineering results review | **DEFERRED TO M15/final review** under the existing owner decision. Independent reviewer must assess code, manifest/scorer, explanations and open findings before final functional/business acceptance |

The seven legacy findings retain the M0 end-phase disposition: priority, legacy comparison revision, standalone smoke targeting, lost-session workspace lock, browser cleanup race, default-account notice and decoded-NUL validation. This run closes none of them by inference. Verified disposable runner bindings are the operational safeguard for testing; the standalone smoke finding is not renamed resolved. See `docs/poc3/POC3_IMPLEMENTATION_PLAN.md:204` and the M0 decision register.

### Findings affecting interpretation

| ID / severity | Source | Impact / recorded resolution |
|---|---|---|
| E3-F01 / acceptance gate | BIL-14 normalized observations and first-read events; historical LEG-01 | Correct totals do not satisfy priority adaptation. Preserve 0/5, defer under G06 |
| E3-F02 / Medium | `integration-tests/poc3-m13-evaluator.mjs:77,95,120` | Strict model-event requirement flags valid early exits. Preserve 480/500, defer under G07 |
| E3-F03 / Medium | `integration-tests/poc3-m13-panel.mjs:271` | `developmentSet` currently identifies targeted command modes and can mislead for a full rerun. The independent review labels this as development reevaluation; defer export correction under G08 |
| E3-F04 / measured limitation | `ai-agent/agent/product_advisor.py:14` and ADV-03 model completion | Eight-second unavailability produces safe fallback and a failed quality trial. Accept the observed limit under G04; preserve budgets and failure |

## Interpretation and handoff

This case set shows no incremental AI correctness advantage over rules; automated AI processing is slower. Conversational input may still have value, but actual CSR effort/handling-time evidence is absent. Accept the unfavorable technical finding and use rules as the comparison/default recommendation for structured work; no application default was changed by this review.

M13 technical evaluation is accepted with G05–G12 explicitly deferred, not waived. M14 may be planned next with provisional/missing-data and development-set labels carried forward. Final functional/business acceptance, the specified closure tests and independent human review remain outstanding.

All 500 runs were stored in the disposable evaluation schema and preserved in JSONL before cleanup. The runner removed its Core/gateway services, database and billing login. Read-only postflight found no M13 test databases or evaluation roles, and owned idle-sleep assertion PID 1593 was gone. No live V010 migration, owner-service restart, branch/tag, commit or push occurred.

## Artifact paths

All are relative to the repository root:

- Freeze: `integration-tests/evidence/poc3-m13-eval3-freeze-2026-12-16.json`.
- Preflight: `integration-tests/evidence/poc3-m13-preflight-2026-12-16T033100410Z.json`.
- Raw 500-trial batch: `integration-tests/evidence/poc3-m13-panel-2026-12-16T033303862Z.jsonl`.
- Recomputed report: `integration-tests/evidence/poc3-m13-eval3-report-2026-12-16.json`.
- Independent checker result: `integration-tests/evidence/poc3-m13-eval3-independent-review-2026-12-16.json`.
- Machine-readable gate decisions: `integration-tests/evidence/poc3-m13-eval3-gate-dispositions-2026-12-16.json`.

Repeat the independent check to a new output path:

```sh
python3 integration-tests/poc3-m13-independent-review.py --batch integration-tests/evidence/poc3-m13-panel-2026-12-16T033303862Z.jsonl --freeze integration-tests/evidence/poc3-m13-eval3-freeze-2026-12-16.json --report integration-tests/evidence/poc3-m13-eval3-report-2026-12-16.json --out /private/tmp/poc3-m13-eval3-independent-review.json
```

The independent checker was added after the frozen run for separate verification; its own hash is in its result. Original 147 runtime/input/build files remain matched. Historical batches and failed gates are preserved.
