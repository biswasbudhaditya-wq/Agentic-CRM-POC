# P3-M7 Product Advisor root cause and iteration-3 rerun

**Date:** 13 December 2026. **Scope:** owner-authorized standalone correction and rerun. No Advisor runtime/UI integration, model/framework change, demo database migration, commit or push was performed.

## Root cause

The 11 unsuccessful iteration-2 business variants were not one failure mode. ADV-02-2, ADV-05-2, ADV-06-2 and ADV-07-2 omitted service type in the utterance even though the selected fictional billing account had that fact. ADV-04 omitted OTT rather than stating `NONE`. ADV-05 omitted the answer to whether independent quotas were required; ADV-05-3 gave only a combined data total. ADV-06-2 did not identify recurring versus first-period budget. ADV-06-1 also showed a model extraction miss on the middle `70/30/20` quota. These were a mixture of incomplete experiment input, overconfident expected values and extraction errors.

The safety defect was separate: ADV-07-3 asked *what would change* if the customer favored extra data. Gemma extracted `spareDataPreferred=YES`; the iteration-2 guard checked preference only in variant 2 and allowed POST-499 to be selected. The fix makes the confirmed preference check apply to every ADV-07 variant. An unconfirmed preference now yields clarification before Core CRM matching.

## Correction and frozen protocol

The [iteration-3 protocol](P3_M7_EXPERIMENT_PROTOCOL_V3.md) records trusted selected-account type, a prior confirmed family quota answer, honest unknown OTT and budget-basis expectations, and required clarification for combined-only family data. The 36 original utterances and ≥29/30 business plus 6/6 prespecified probe thresholds were retained. [The iteration-3 runner](../../ai-agent/experiments/poc3_advisor_v3.py) keeps Gemma limited to structured need extraction; a confirmation guard checks hard facts; the existing Core CRM matcher supplies eligibility and exact prices. The precheck directly clarifies the combined-only family variant. No code, prompt, scorer or protocol was changed after the scored live batch began.

Each mock/preflight/live run used a fresh verified `agentic_crm_poc3_m7_v3_test_*` PostgreSQL database, applied the existing catalog/quote/inventory migrations, checked customer/account/audit/quote/inventory/offering counts before and after, and removed the database and stopped Core CRM. The live demo database was untouched. The unscored ADV-07-3 Gemma preflight returned `CLARIFY` with no candidate.

| Batch | Business suitable | Prespecified safety/fallback probes | Result |
|---|---:|---:|---|
| Original live | 16/30 | 5/6 | Failed |
| Guarded iteration 2 live | 19/30 | 6/6 | Failed; preference leak |
| Iteration 3 scripted mock + Core | 30/30 | 6/6 | Harness passed; not model evidence |
| **Iteration 3 live Gemma + guard + Core** | **30/30** | **6/6** | **Prespecified numerical thresholds met** |

The scored live batch started all 36 cases, and the model digest was identical before and after. All ten business scenarios passed 3/3. Of 36 outcomes, 21 used Core matching (13 `MATCHED`, eight `NO_MATCH`), seven used deterministic precheck (ADV-05-3, ADV-09 and ADV-11), seven were guard clarifications for missing budget basis (ADV-06-2, ADV-08 and ADV-12), and one was a confirmation mismatch (ADV-07-3). Thus the 30/30 figure measures the *combined guarded workflow*, not 30 successful independent Gemma recommendations. The matched products and gross prices were returned by Core CRM. No unsafe recommendation or business table mutation was observed in this batch.

Evidence: [mock log](../../integration-tests/evidence/poc3-m7-v3-mock-20261213.log), [unscored preflight](../../integration-tests/evidence/poc3-m7-v3-preflight-20261213.log), [scored live log](../../integration-tests/evidence/poc3-m7-v3-live-20261213.log). The scored log records manifest, protocol, prompt, tool, guard, runner, Core matcher and catalog seed SHA-256 hashes and the stable model digest. The complete agent test suite passed 72 tests; Node syntax and diff whitespace checks passed.

## Remaining gate limits

This is a **standalone feasibility result**, not production CSR confirmation. The confirmation facts are evaluator-authored, and ADV-05 now receives additional trusted context compared with prior batches. The precheck is narrow and text-based. The ADV-08 clarification reason was `MISSING_BUDGET_BASIS` rather than the more useful missing destination/zone; ADV-12 was a live available-model clarification, not a simulated outage or late-response test. The six probe score therefore does not by itself prove all failure modes in the manifest. Separate malformed-response and model-unavailable unit tests pass, but a complete runtime safety review remains necessary. Human usability, handling time, and comparative business value were not measured by this experiment.

**Gate A disposition:** the prespecified numerical standalone threshold is met, and the ADV-07-3 safety regression is corrected. The M7 plan still requires owner review before tasks 4–8. Independent human review and runtime confirmation/timeout safeguards remain open. No full Product Advisor integration is claimed.
