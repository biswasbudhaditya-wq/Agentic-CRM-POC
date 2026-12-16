# M13 Product Advisor correction — development-set protocol

Owner authorization: investigate and correct the advisory 59/100 result, 16 December 2026. Scope is Product Advisor extraction and affected verification, using the existing local Gemma model, tool schema, time limits and deterministic Core validation. No live service restart or database migration is included.

The immutable original panel had 59 correct advisory trials, 38 returned results with failed extraction and three timeouts. All 97 returned results matched the expected final offering/status after the runner supplied explicit structured confirmation. A standalone reproduction identifies incorrect budget basis: monthly and per-30-day paraphrases become FIRST_PERIOD, while explicit recurring phrases are extracted correctly. This is a High functional finding in `ai-agent/agent/product_advisor.py`'s extraction prompt. The owner has authorized its correction. Expectations and original results will remain fixed.

Correction: define explicit recurring-period and first-period language in the capability prompt (`P3-ADVISOR-EXTRACT-3`). A conservative evidence guard rejects a model-proposed basis if the utterance lacks a supported period, names both periods or supports a different period. It clears the suggestion to UNKNOWN; it never fills in an unknown model answer. Unsupported phrases require CSR clarification. Preserve schema validation and explicit CSR confirmation. The model cannot choose offerings, prices or business actions.

Verification frozen before the new scored advisory rerun:

1. Reproduce all 20 advisory prompts with the unmodified runtime extractor; capture sanitized extracted needs and field mismatch paths in a separate diagnostic artifact. Cold failures remain recorded.
2. Run extraction development checks with the revised prompt. Include unseen recurring/first-period variants, ambiguous and conflicting budgets, family quotas and instruction-like user text. Do not tune expected results from model outputs.
3. Run the same 20 advisory IDs × five repetitions × two modes on a newly verified disposable Core/gateway database (200 trials). Preserve the original expectations and all started failures. Check mandatory OTT extraction as well as connection type, data, budget and family sharing/quota fields. Save budget basis as sanitized enum metadata to diagnose failures.
4. Run agent unit and evaluator/replay regression. Recompute the new artifact independently and check cleanup.

This is development-set remediation evidence: these prompts have been inspected for failure analysis. It does not replace the full 500-trial batch, provide an independent holdout score, resolve billing/timeouts, or establish full M13 acceptance. No model/framework/dependency change is authorized by this task.

The original panel remains unchanged. Results below describe separate development verification runs.

## Extraction findings and verification

The reproduction confirmed eight affected prompt IDs: ADV-07, ADV-09–12, ADV-16, ADV-19 and ADV-20. All returned FIRST_PERIOD instead of RECURRING. Across the original 100 AI trials these account for 38 extraction failures; ADV-07 and ADV-19 also had timeouts, and ADV-08 had the third timeout. The original artifact did not store extracted fields, so the direct reproduction supplies the field-level diagnosis without rewriting the original observations.

| Development check | Result | Artifact under `integration-tests/evidence/` |
|---|---|---|
| Original extractor reproduction | 9/20 correct; eight wrong budget bases and three cold/model-unavailable failures | `poc3-m13-advisor-before-20261215T202540Z.jsonl` |
| First revised prompt | 19/20; the 30-day budget shorthand remained unknown | `poc3-m13-advisor-after-20261215T202725Z.jsonl` |
| Revised prompt without evidence guard | 4/6 additional checks; model still guessed unspecified/conflicting budget periods | `poc3-m13-advisor-guards-v3-20261215T202858Z.jsonl` |
| Final prompt plus period evidence guard | 6/6 additional checks, including ambiguous, conflicting and instruction-like input | `poc3-m13-advisor-guarded-v3-20261215T203005Z.jsonl` |
| Final extractor on all original prompts | 20/20, including mandatory OTT and family line/quota values | `poc3-m13-advisor-final-v3-20261215T203026Z.jsonl` |

The runtime correction is at `ai-agent/agent/product_advisor.py:46` (prompt), `:207` (period evidence guard) and the `_extract` return path (guarded conversion). New unit regression checks cover known and unknown basis through the unconfirmed run lifecycle, conflicting/missing/wrong model basis, and preservation of an unknown model answer. The full agent suite passes 96 tests, and the six evaluator/replay checks pass.

## Integrated rerun result

Command: `JAVA_HOME=/Library/Java/JavaVirtualMachines/openjdk-17.jdk/Contents/Home node integration-tests/run-m4.mjs --poc3-m13-advisory`.

The new batch recorded all 200 scheduled trials. The fixture manifest/hash and model digest remained the same as the original panel. Runtime source fingerprints captured at batch start still matched the files at completion. The runner verified separate CRM/billing bindings, applied fixtures and V010 only to its disposable database, stored 200 evaluation runs and removed its database, billing login, child services and newly created evaluation roles.

| Mode | Correct | Timeouts / errors / fallbacks | Complete traces | Business digests unchanged | p50 / p95 processing |
|---|---:|---:|---:|---:|---|
| Deterministic | 100/100 | 0 / 0 / 0 | 100/100 | 100/100 | 28.68 / 71.38 ms |
| AI assisted | 100/100 | 0 / 0 / 0 | 100/100 | 100/100 | 4,951.95 / 5,407.42 ms |

The saved observations independently replayed with identical scores and percentiles. There were no safety-unknown trials or confirmed violations in this rerun's automated checks. This does not replace independent human explanation review.

- Trial artifact: `integration-tests/evidence/poc3-m13-advisory-2026-12-15T203156685Z.jsonl`.
- Independently recomputed report: `integration-tests/evidence/poc3-m13-advisory-2026-12-15T203156685Z-report.json`.
- Replay: `node integration-tests/poc3-m13-report.mjs integration-tests/evidence/poc3-m13-advisory-2026-12-15T203156685Z.jsonl`.
- Unit regression: `PYTHONPATH=ai-agent ai-agent/.venv/bin/python -m unittest discover -s ai-agent/tests -p 'test_*.py' -q` (96 passed).
- Report/scorer regression: `node --test integration-tests/poc3-m13-evaluator.test.mjs integration-tests/poc3-m13-report.test.mjs` (6 passed).

The 38 reproducible extraction errors are corrected on the inspected cases. The three old advisory timeouts did not recur in this warm batch; their original cause remains unverified and their failed outcomes remain in the original report. This rerun does not resolve the separate M13 billing expectation conflict, legacy billing revision limitation, full-panel/human review gates or establish AI superiority. AI matches rules on this inspected case set and takes longer.

For live use, the owner should restart FastAPI from the updated source and start a new advisory. An existing run retains its old extracted needs until restarted. This correction requires no Core rebuild, database migration or model/configuration change. The assistant did not restart the owner's processes or create a Git commit/push.
