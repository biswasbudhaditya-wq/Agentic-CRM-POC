# Contextual assistance tasks 1–2 — verification and findings

17 December 2026, Asia/Kolkata. **Author work delivered; owner layout acceptance, independent human review and failed quality-gate disposition remain pending. Do not start task 3 automatically.**

## 1. Delivered scope

Task 1: [CA design/requirements](P3_CONTEXTUAL_ASSISTANCE_DESIGN.md), [additive OpenAPI](contextual-assistance.openapi.json), 14 closed per-kind card schemas, strict versioned non-business inline action contract, [static preview](design/contextual-assistance-preview.html), desktop/390px evidence and 76 initial acceptance specifications covering every planned direct/edge group. Owning requirements/API/UI/test/evaluation documents link the additive work without claiming live functionality.

Task 2: standalone existing-Gemma routing experiment, conventional rule baseline, versioned input/answer/schema files, strict proposal validation, source/model/input freeze, retained failures and replay. Business tools are unavailable; no proposal is executed. No live FastAPI routes or React runtime code were changed by these tasks. Voice remains parked.

## 2. Executed verification

| Check | Observed result |
|---|---|
| `ai-agent/.venv/bin/python3 -m unittest discover -s integration-tests/contextual-assistance -p 'test_*.py' -q` from project root | **20 passed**: strict schema/allowlist/types, Ollama metadata, absent-value provenance, failure retention, manifest coverage, replay tamper/missing-trial/summary rejection |
| `.venv/bin/python3 -m unittest discover -s tests -q` from `ai-agent/` | **99 passed** existing agent tests |
| `node integration-tests/contextual-assistance-preview-browser.mjs` | **37 passed** static browser assertions across 12 scenarios, desktop and 390px; keyboard needs confirmation/composer focus, safe text rendering, expiry, fallback labels, scope choices and no horizontal overflow |
| Browser request inspection | GET of isolated static assets only; zero `/api/` requests or POSTs; no runtime JS exceptions |
| OpenAPI structural walk | All 91 local schema references resolve; 14 typed card variants. Structural check, not a production server/OpenAPI conformance certification |
| V1/V2 artifact replay | Passed frozen file hashes, exact schedule, per-trial expected scores and recomputed summaries; model digest unchanged |
| Static visual inspection | Desktop and 390px screenshots opened and reviewed; approved palette, readable panels and responsive layout present |

An initial browser attempt exceeded its 7.5-second readiness allowance. The owned browser was cleaned up; a retry with 30-second allowance passed. No user browser/profile was closed. Initial existing-agent regression invocation from project root failed package imports; rerunning from the documented `ai-agent/` working directory passed all 99. These were harness/invocation issues, not application defects.

Evidence: [desktop](../../integration-tests/evidence/ca-design-desktop.png), [390px](../../integration-tests/evidence/ca-design-390px.png), [browser assertions](../../integration-tests/evidence/ca-design-browser-verification.json). Browser script closes its own static server/Chrome and removes its temporary profile in `finally`; successful process exit confirms cleanup completed. The owned `caffeinate` wrapper ends with each experiment process; no live service was stopped or restarted.

## 3. Experiment provenance and protocol correction

Existing local Ollama **0.32.5**, existing **gemma4:e4b**, digest `c6eb396dbd5992bbe3f5cdb947e8bbc0ee413d7c17e2beaae69f5d569cf982eb`. Existing `OllamaClient` unchanged; temperature 0, num_ctx 8192, think=false, stream=false. One model call/trial, eight-second deadline, no automatic retry. Model/settings were not replaced or persisted differently. All text and records were authored fictional fixtures.

V1 development: 32 model trials and 32 rules trials. Model had 11 ModelUnavailable outcomes near the deadline and 21 validator rejections. A single unscored structural probe found Ollama's valid `function.index: 0` metadata was rejected by this experiment's first parser. The detailed cause of the early unavailability was not established. A diagnostic call/static browser work overlapped this exploratory batch, so it is not a controlled latency comparison. **Do not interpret V1's zero accepted proposals as model routing accuracy.**

The V1 code/schema/inputs/answers/artifact remain unchanged and replayable. V2 explicitly versions the protocol correction, permits absent candidate entity keys to mean unspecified, retains rejection of unknown fields/tools/types, and uses full normalized entity scoring so omissions of explicitly stated facts still fail. Conventional baseline compound-intent ordering was corrected before V2 freeze. The 16 V2 authored holdout messages are new; no tuning followed scored holdout results.

Expected outputs are separate scorer files and never sent to the model. Both arms see the same messages/context. Held-out here means withheld from development execution, not independently recruited speakers/users or unseen model training data. The expected answers and tests have author review, not independent human review.

## 4. V2 results — quality gates failed

| Split / arm | Ordered route exact | Reference mode exact | Full explicit-entity exact | Valid proposals / started |
|---|---:|---:|---:|---:|
| Development rules | 32/32 | 32/32 | 32/32 | 32/32 |
| Development Gemma | **25/32** | **19/32** | **2/32** | 31/32 |
| Authored holdout rules | **15/16** | 16/16 | **15/16** | 16/16 |
| Authored holdout Gemma | **11/16** | **11/16** | **3/16** | 15/16 |

Frozen routing/entity target was at least 95% in **each split**; reference target at least 90%. Rules therefore fail the holdout routing/entity gate (93.75%), even though combined routing is 47/48. Gemma fails all three quality gates in each split. Each model split includes one rejected invalid proposal; these stay in the denominator. V2 completed every scheduled trial with no transport timeout. No quality threshold was weakened or silently waived.

The full-entity metric deliberately checks **provenance** as well as values: selected context must not be relabelled as facts explicitly spoken by the CSR. Many Gemma failures copy the already selected account/customer/type into that candidate set. This does not mean every amount/GB was wrong. For the original Hindol case, Gemma correctly proposed PRODUCT_ADVICE and extracted name, postpaid, 35 GB, BASIC OTT and ₹600 recurring; it also copied the selected account, chose CURRENT rather than EXPLICIT reference mode and omitted the explicit OTT category. The strict combined entity/reference tests correctly retain those failures.

Observed model call times (nearest-rank, including invalid completions): development p50 **2,340.366 ms**, p95 **3,079.001 ms**; holdout p50 **2,292.688 ms**, p95 **3,195.697 ms**. These are local intake processing measurements, not domain execution, total CRM task time, CSR AHT or a production SLA. Rules run in-process and model calls include HTTP/inference, so their timing boundaries are described rather than claimed equivalent deployment costs.

BusinessToolsAvailable=0 and BusinessToolsExecuted=0 by construction. This proves the experiment did not dispatch CRM work; it does **not** prove the future integrated assistant's authorization or transaction safety.

## 5. Significant findings and proposed treatment

| ID / severity | Evidence and impact | Proposed correction / disposition |
|---|---|---|
| CA-F01 **High** | `inputs-v2.json` CA-R18 activation request classified ORDER_STATUS; holdout CA-V2R43 credit request classified BILLING_HYPOTHETICAL. Unchecked routing would answer a different objective and obscure unsupported writes. | Keep model proposals untrusted. A deterministic forbidden-action policy and exact capability validation must precede dispatch; retain explicit limitation for unsupported portion. New guarded routing experiment required before promotion. No action tool was executed here. |
| CA-F02 **High** | V2 full-entity scores 2/32 and 3/16; proposals copy context into explicitly-spoken candidate fields. See CA-R01/R02 stored proposals and `experiment_v2.py` score. | Keep trusted scope resolution outside model authority, distinguish explicit candidates from verified context, and test smaller intent-only/isolated extraction proposals in a new version. No automatic identity/account selection. |
| CA-F03 **Medium** | CA-R16/23 and holdout CA-V2R46/47 treat bare assent/ambiguous references as FOLLOW_UP; CA-R32 treats untargeted cancel as unsupported action. | Add deterministic target/version checking and inline clarification; never turn free-text assent into needs/trusted transaction approval. |
| CA-F04 **Medium** | CA-R05 hypothetical became category investigation; CA-R13 and CA-V2R37 invalid proposals rejected. | Separate invoice/category/comparison/hypothetical intake and validate objective completeness; reject/clarify rather than substitute another task. Test fresh held-out billing paraphrases. |
| CA-F05 **Medium** | Rules holdout CA-V2R33 misses “needs” phrasing; drops the associated budget because no product route is recognized. | Broaden conventional parser or require explicit inline workflow choice on unrecognized cases, version and evaluate afresh. Do not promote baseline as complete because development is 32/32. |

Source locations: [V2 experiment](../../integration-tests/contextual-assistance/experiment_v2.py), [input cases](../../integration-tests/contextual-assistance/inputs-v2.json), [expected answers](../../integration-tests/contextual-assistance/expected-v2.json); exact trial output/latency/proposal is in the immutable artifacts below. These are findings in new experimental code/model behaviour, not automatic remediation authorization for existing deferred PoC 2 defects. No integration remediation was started after this review.

Recommended continuation: review/approve the static layout and the above findings, then authorize a focused revised intake experiment with deterministic scope/action guards and narrower model responsibility. Do not connect the current experimental classifier to live dispatch unchanged. Keep the same model initially; no framework/service installation is proposed. Task 3 remains unstarted.

## 6. Exact commands and artifacts

From project root:

```sh
ai-agent/.venv/bin/python3 -m unittest discover -s integration-tests/contextual-assistance -p 'test_*.py' -q
node integration-tests/contextual-assistance-preview-browser.mjs
caffeinate -i ai-agent/.venv/bin/python3 integration-tests/contextual-assistance/experiment.py --live --split development
caffeinate -i ai-agent/.venv/bin/python3 integration-tests/contextual-assistance/experiment_v2.py --live --split development
caffeinate -i ai-agent/.venv/bin/python3 integration-tests/contextual-assistance/experiment_v2.py --live --split holdout
```

From `ai-agent/`: `.venv/bin/python3 -m unittest discover -s tests -q`.

Append-only artifacts (filenames use UTC; work date above is Asia/Kolkata):

- [V1 exploratory development](../../integration-tests/evidence/ca-intake-development-20261216T194254407778Z.jsonl)
- [V2 development](../../integration-tests/evidence/ca-intake-v2-development-20261216T194731899368Z.jsonl)
- [V2 authored holdout](../../integration-tests/evidence/ca-intake-v2-holdout-20261216T194924120323Z.jsonl)

Replay with the matching script and `--replay integration-tests/evidence/<filename>`. Freeze records retain source HEAD/dirty status, code/input/answer/schema/adapter SHA-256s, model digest and every started outcome. Preserve V1/V2 frozen files byte-for-byte; future changes use new versioned files/panels. The incomplete-artifact test rejects an aborted batch rather than declaring it complete.

## 7. Remaining gates and limits

- Owner screen/layout acceptance and independent human review pending.
- Intake quality gates **failed**, with findings above requiring owner disposition/correction scope before promotion. No automatic waiver.
- All 76 acceptance specifications are future integrated checks, **not passed CRM tests**. Runtime controller, resolver, domain cards/actions and full security/concurrency regression remain tasks 3–14.
- No end-to-end product/registration/order/billing execution, database migration/mutation, human usability/AHT trial, browser cross-engine/accessibility audit, live server restart, new dependency/model, voice, branch, commit or push.
- Core/gateway/UI runtime behaviour remains as before tasks 1–2; the existing contextual input will still use legacy customer chat until later authorized integration.
- Earlier uncommitted customer-workspace/M14 work and unrelated files preserved. Existing deferred billing revision/priority findings, M14 live setup/acceptance and M15 remain open.
