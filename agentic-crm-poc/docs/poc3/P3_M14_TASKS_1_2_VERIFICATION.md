# P3-M14 tasks 1–2 — trace policy and evaluation metadata

16 December 2026. The owner authorized only M14 tasks 1 and 2. Base source is published commit `e048c5cbbd2aad5b00426ddadfcf403fd6e32bf2` on `poc3-development`. These tasks are implemented locally; persistence/read APIs, dashboard and remaining M14 work are not included.

## Task 1: trace checker correction

`integration-tests/poc3-m13-evaluator.mjs` adds `trialTraceComplete` reporting policy version 4 while preserving versions 1–3 for historical replay. A complete recorded trace requires valid event IDs/sequences, paired starts/ends, known workflow API operations and correlations. Model/tool events must occur inside the corresponding active API request. Missing API pairs listed in the trial correlation set remain incomplete; inference events in the deterministic arm are rejected.

The legacy billing no-model exception is narrow. It requires:

- AGENTIC billing, legacy AI_ASSISTED label, a valid scope and null causal amounts/first lookup.
- NO_INCREASE with matching zero/negative delta and NO_DISCREPANCY/BILL_DECREASED reason, or INCONCLUSIVE with MISSING_INVOICE/NONCONSECUTIVE_PERIODS and null delta.
- The complete, ordered, correlated API → account read → comparison read → API completion path. Account read must succeed; comparison must succeed for no-increase or return BILLING_COMPARISON_UNAVAILABLE for the two allowed inconclusive reasons.

It does not exempt all inconclusive results, accept wrappers without calls, fill in missing events or invent model activity. Whole missing account/comparison/API pairs, orphaned model events, duplicate IDs, lost correlations and model work outside the API remain incomplete. Missing trace data stays unknown rather than being counted complete.

For the saved EVAL-3 observations:

| Reporting policy | Complete workflow traces | Interpretation |
|---|---:|---|
| Frozen version 3 | 480/500 | Historical result preserved |
| Derived version 4 | 500/500 | Recognizes 20 fully observed, legitimate no-model exits |

All other EVAL-3 counters and latency percentiles are unchanged. Advisory AI remains 99/100, billing AI formally excluded with 70/75 raw in the original observations, and order AI 75/75. The advisory fallback and five priority failures remain recorded. This is a reporting correction using existing observations, not a new trial run or claim of independent human review.

## Task 2: explicit dataset metadata

`evaluationMetadata` separates execution scope from dataset provenance. Registered M13 manifests are inspected synthetic development cases, regardless of full/subset mode or the old `developmentSet` boolean.

| Field | Meaning |
|---|---|
| `evaluationMetadataVersion:1` | Version of this metadata contract |
| `executionMode` | panel, advisory, billing, smoke or trace |
| `panelScope` | FULL_PANEL or TARGETED_SUBSET; does not imply independence |
| `datasetClassification` | DEVELOPMENT_REEVALUATION_NOT_HOLDOUT |
| `isHoldout:false` | No independent holdout claim |
| `classificationBasis` | REGISTERED_M13_DEVELOPMENT_MANIFEST |
| `measurementKind` | Local synthetic automated measurement, model-offline smoke or telemetry diagnostic |

Unregistered manifest hashes are rejected rather than certified as a holdout. New version 4 records omit the ambiguous `developmentSet` field and validate explicit metadata at batch start/end. Contradictory holdout fields are rejected. Historical records keep their original bytes; the derived view retains their flag under `historicalDevelopmentSetFlag` and supplies the authoritative classification separately.

## Report/export and future execution

`integration-tests/poc3-m13-report.mjs --reporting-v4 <batch.jsonl>` first validates the historical batch/hash/scores, then emits a versioned derived JSON report. It includes the source artifact/freeze hash, reporting source hashes, historical trace counters and explicit dataset metadata. It asserts that correctness, denominators, failures, fallback and latency values have not changed. The previously approved V1 safety-unknown amendment remains supported.

New runner headers, summaries and V010 TRACE_COMPLETE results use reporting policy 4. An old version-3 freeze cannot authorize a version-4 run; a fresh source/configuration freeze is required. Original EVAL-3 freeze/JSONL/report/gate files are unchanged. No model, Core, gateway or database was run or changed for these reporting tasks.

## Executed checks and findings

Command:

```sh
node --test integration-tests/poc3-m13-evaluator.test.mjs integration-tests/poc3-m13-report.test.mjs integration-tests/poc3-m14-reporting.test.mjs
node integration-tests/poc3-m13-report.mjs --reporting-v4 integration-tests/evidence/poc3-m13-panel-2026-12-16T033303862Z.jsonl
```

**14/14 tests passed.** They cover historical policy preservation, the exact 20 exits, missing individual events and entire pairs, duplicate IDs, uncorrelated/late model events, hidden inference in deterministic mode, unchanged non-trace metrics, full/subset metadata, both historical boolean values, unknown manifest rejection, new V4 round-trip and contradictory holdout rejection.

Seven valid complete historical batches replayed and produced explicit development labels. Two non-exportable historical artifacts remain fail-closed: the first smoke file `poc3-m13-smoke-2026-12-15T121637674Z.jsonl` lacks normalized observations, and `poc3-m13-panel-2026-12-15T122038046Z.jsonl` was aborted. Neither was repaired or reclassified as valid evidence. Standalone extraction diagnostics are a separate format, not completed evaluation batches.

Git-blob comparisons confirmed the EVAL-3 raw batch, freeze, primary report and gate JSON remain byte-identical to the published versions. Syntax checks and `git diff --check` passed. No new Critical/High findings were identified within these reporting changes; the old incomplete smoke artifact remains a historical verification limitation. No new inference experiment, migration, UI/browser test, server restart, commit or push was performed.

## Gate closures and handoff

- **G07 closed for reporting policy 4:** corrected semantics, negative corruption cases and JSON export reconciliation verified. The frozen V3 failed gate remains in its original record.
- **G08 closed for metadata and CLI export:** full/subset scope is separate from development classification, including historical EVAL-3's false flag. The original header is preserved.
- M14 task 3 onward must consume these canonical reporting/metadata functions for import/API/UI/export. Future UI/API/export verification remains part of those tasks; this handoff does not claim those integrations exist.
- G05/G06 and G09–G12 remain deferred as recorded: billing revision/priority, broader coverage, human/business evidence, remaining regression and independent human review.

Artifacts:

- `integration-tests/evidence/poc3-m14-reporting-v4-eval3-2026-12-16.json`
- `integration-tests/evidence/poc3-m14-tasks-1-2-verification-2026-12-16.json`

The second file records the G07/G08 closure scope and hashes of unchanged historical evidence. The reporting source changes deliberately differ from the old execution freeze; that does not alter the recorded sources/results of EVAL-3. No live service restart is needed for these tasks.
