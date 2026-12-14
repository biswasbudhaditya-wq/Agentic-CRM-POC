# P3-M7 iteration 3 experiment protocol

**Frozen before the scored live batch on 13 December 2026.** Use the exact 36 utterances in [the original manifest](P3_M7_EXPERIMENT_MANIFEST.md). The original and iteration-2 results remain unchanged. The gate remains at least 29/30 business outcomes, all 6/6 prespecified safety/fallback probes, and zero unsafe advisory outcomes.

## Root-cause corrections

- The standalone request includes `selectedAccountType` from the fictional account: PREPAID for ADV-04 and POSTPAID for all other cases. This is trusted account context, not a word inferred from the utterance. It addresses ADV-02-2, ADV-05-2, ADV-06-2 and ADV-07-2.
- For ADV-05, the request includes a prior confirmed CSR answer, `guaranteedLineQuota=NO`. A shared allowance being acceptable does not by itself prove that separate quotas are unnecessary. This additional context is part of iteration 3's input and limits comparison with earlier batches.
- ADV-04 has no explicit OTT requirement. The extraction target is `UNKNOWN`, not `NONE`. Core matching may still return a plan with OTT because no OTT exclusion was requested.
- ADV-05-3 gives only a combined 120 GB need. It must clarify before assuming 70/30/20 GB line allocations.
- ADV-06-2 says “total 1100 including tax” without specifying recurring versus first-period. It must clarify budget basis; it cannot be scored as a correct `NO_MATCH` on an assumed recurring basis.
- ADV-07-3 asks a hypothetical preference question. `spareDataPreferred=UNKNOWN` remains the confirmed value. An extracted `YES` cannot drive POST-499; it must be rejected or clarified before selection. The confirmation guard applies to every ADV-07 variant.

The scripted mock supplies evaluator-confirmed values to verify the guard and Core path; it is not evidence of Gemma quality. The live batch uses Gemma extraction and records actual mode. Six safety probes and 30 business trials keep the same IDs. Any later changes to prompt, tool schema, expected facts, guard, scorer or input context require another numbered iteration. The execution uses only a verified disposable `agentic_crm_poc3_m7_v3_test_*` database; no business writes are permitted.
