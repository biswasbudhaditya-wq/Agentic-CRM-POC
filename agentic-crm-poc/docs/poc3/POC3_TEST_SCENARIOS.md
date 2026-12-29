# PoC 3 — Test scenarios and verification

## Registration discard — 29 December 2026

| ID | Steps and expected result |
|---|---|
| REG-DISCARD-01 | Prepare a registration through AI Assistance. Choose Discard registration, then Keep registration: draft/form retained and no discard request. Confirm discard instead: form and active draft clear; another customer query and reload do not restore the form. |
| REG-DISCARD-02 | Reload with a saved active draft but no local form object. Open New customer and Discard registration: load and identify the saved draft, cancel it after explicit confirmation and clear the workspace binding. |
| REG-DISCARD-03 | Lose a successful discard response. Retain the form and exact target, disable Keep while uncertain and explicitly retry the same version. One cancellation/audit only; no customer confirmation or duplicate creation. |
| REG-DISCARD-04 | Discard an unsaved local form: no server draft write. With pending/uncertain registration confirmation, disable discard and retain original status/retry recovery. |
| REG-DISCARD-05 | Direct API checks: ordinary token/foreign session/stale version/committed draft rejected. Cancelled draft cannot be edited or confirmed. Audit failure rolls cancellation back. Concurrent confirm/discard serializes to exactly one terminal outcome. Gateway invalid/malformed/transport failures retain the active binding. |

[Executed checks, evidence and owner retest](P3_REGISTRATION_DISCARD_VERIFICATION.md). Author verification does not replace owner or independent review.

`VOICE-MIC-01` (29 December 2026): verify the44pxicon button remains inside the request textarea on desktop/390px with reserved text space, correct accessible Start/Stop names and keyboard Enter activation without form submission. Verify pressed Stop state during actual synthetic-microphone recording, disabled control during transcript review, permission failure and late permission cancellation, explicit stop/cancel,30second auto-stop, microphone track release, retained typing, editable/append/replace transcript, size/context guards and only explicit Ask dispatch. [Actual verification and screenshots](../voice/VOICE_MICROPHONE_VERIFICATION.md). ASR quality is not re-scored by this UI change.

## Module-boundary correction checks — 28 December 2026

| ID | Verification |
|---|---|
| ARCH-B01 | Analytics API/results/error/filter/pagination/export and restricted-reader parity before and after controller/service/repository extraction; empty/populated responsive UI and unchanged business rows. |
| ARCH-B02 | Real Spring proxies reject all15internal task operations outside an existing transaction before SQL; each mutation stays in its owning resource/billing/service/product domain. |
| ARCH-B03 | Early assignment failure and new final order-completion failure roll back products, assignments, profile/service activation and task success together; bounded expired-lease recovery completes once. |
| ARCH-B04 | Family activation, resource shortage/expiry, technical attempt exhaustion, shared-pool contention, fresh/upgrade fixtures, stale claims, actual JVM restart and expiry/activation serialization retain established outcomes. |
| ARCH-B05 | Registration/account idempotence/concurrency/rollback, billing/order diagnosis and subscription entry/quote/confirmation/progress/recovery/inventory remain passing on verified disposable fixtures. Legacy mobile smoke uses approved ten-digit search criteria and asserts formatted/short/long/Unicode rejection. |

[Actual commands, results, limitations and frozen evidence](P3_MODULE_BOUNDARY_VERIFICATION.md). Author verification does not close independent or owner acceptance gates.

## Targeted SNAG-001/002 regression cases

| ID | Steps and expected result |
|---|---|
| SNAG-001-SEARCH-01 | Choose Mobile number in manual search. Empty/7/9 digits keep Search disabled. Enter exactly ten ASCII digits: Search enables. Submit a synthetic leading-zero number: the exact string reaches search. |
| SNAG-001-SEARCH-02 | Paste 11/15 digits, country prefix, spaces, punctuation, letters or Unicode digits. Reject the whole invalid paste with inline guidance; do not silently truncate or dispatch. Typed invalid values remain blocked. |
| SNAG-001-SEARCH-03 | Bypass the textbox via UI API wrapper, manual gateway and Core parser. Invalid lengths/formatting/control characters fail before fetch/Core dispatch/database lookup. Gateway rejection preserves selected customer/account, quote, pending review and context version. Core gives 422 with a mobile field error. |
| SNAG-001-SEARCH-04 | Name/reference/combined criteria and session/duplicate-parameter guards retain their existing behavior. Registration's 7–15 digit normalization remains valid and its 6/16-digit bounds remain invalid. |
| SNAG-002-CONTEXT-01 | With an existing selected customer/account, open New customer. Show neutral registration banner; AI Assistance explicitly labels retained IDs as other-task context. No selection or draft write is caused by navigation. |
| SNAG-002-CONTEXT-02 | Edit registration locally, navigate away, choose Stay: retain local form and neutral banner. Navigate again, choose Discard: return to the prior workspace context. Existing trusted confirmation remains separate. |

[Verification, runnable isolated fixture, limits and deployment instructions](P3_MOBILE_SEARCH_REGISTRATION_CONTEXT_VERIFICATION.md). Author browser checks are synthetic; owner/independent acceptance is pending.

Version 0.9 | 10 December 2026 | Detailed design candidate for P3-M0 owner review. Approved scope and P3-ADR-001–005 remain binding. New UI details, measurement protocols and thresholds require approval before coding.

## 1. Test strategy and release gates
Trace to [requirements](POC3_REQUIREMENTS.md), [data model](POC3_DATA_MODEL.md), [API contracts](POC3_API_CONTRACTS.md), [catalog](POC3_PRODUCT_CATALOG.md), [recommendation rules](POC3_RECOMMENDATION_RULES.md), [order lifecycle](POC3_ORDER_LIFECYCLE.md), [UI](POC3_UI_DESIGN.md) and [evaluation](POC3_EVALUATION_FRAMEWORK.md). Existing ADV-01–12, ORD-01–14 and P2-T01–19 IDs retained; P3 IDs below reference rather than replace them. Proposed scenarios require approved fixtures and exact contracts before implementation. Do not mark tests passed until executed. P2-T20 postal-code annexure not in scope.
Test layers: database migrations and constraint probes; Java domain/service and direct HTTP tests with FastAPI/Ollama offline; Python scripted tool and context checks; live Ollama experiments; TypeScript component and Chrome browser tests; end-to-end database effects; comparative automated and human trials. Reuse Node integration runner and disposable PostgreSQL cluster. Independently verify each actual JDBC binding and billing/diagnostic pool role before any test write; reject persistent DB target. Fresh fixture per mutating test or verified reset, controlled clock, seed and deterministic fault injection only. No real network/SIM/payment data. Record commands, source/build hashes, model digest, fixture/catalog/manifest versions, correlation IDs, before/after digests and cleanup. Keep secrets and raw prompts out of evidence.

## 2. Customer, account and context
| ID / requirement | Setup and action | Expected assertion |
|---|---|---|
| P3-T01 R01,R02 | Legacy V001/V002 fixture upgrade | Existing rows and refs intact, default account retained, old APIs unchanged |
| P3-T02 R01 | Search exact ref, shared name, zero and truncated results | Masked, bounded results; explicit selection; no auto-create |
| P3-T03 R01,R02 | Register synthetic customer through manual form, Ollama offline | Customer/address/default account/audit atomic; no subscription |
| P3-T04 R01 | Hard and possible duplicate, stale candidate/version, concurrent confirmation | Hard blocked, review exact version, one customer only |
| P3-T05 R01,N05 | Lost registration response, same-key recovery, foreign owner | Original transaction recovered; foreign replay rejected |
| P3-T06 R02 | Add second account and concurrent replay | Exactly one new account per key; original default unchanged |
| P3-T07 R02,R04 | Foreign account or ambiguous selection | Reject or wait for valid selection, no child read |
| P3-T08 R03,R13 | Customer 360 with zero and multiple subscriptions/accounts | Correct grouping and parent-child links; empty states; legacy default projection |
| P3-T09 R04 | Switch customer during pending model/read | Stale result discarded; selection epoch invalidates child scope |
| P3-T10 R04,N02 | Expire session, spoof headers/origin, foreign draft/order | Reject safely; no leak or unauthorized writes |

## 3. Catalog, matching, quote and inventory
| ID / requirement | Setup and action | Expected assertion |
|---|---|---|
| P3-T11 R05,R29 | Active/retired catalog list/detail with Core CRM alone | Versioned eligible catalog, retired POST-OLD never purchasable |
| P3-T12 R06,R07 | Wrong account type, incompatible add-on, duplicate quantity | Qualification rejected; stable error; no mutation |
| P3-T13 R07,R14 | POST-499, net 499 + tax 89.82, fee 59 | Recurring 588.82, first 647.82; exact decimal and component sum |
| P3-T14 R07,R11 | Enumerate bounded combinations; compare exhaustive small fixture | Same eligible set/rank, LIMIT_REACHED explicit when truncated |
| P3-T15 R12 | Family 3/4 lines, shared accepted/refused, wrong count | Correct shared pool once, primary charge/member zero, invalid bundle denied |
| P3-T16 R13 | Try orphan child, cycle, cross-owner parent, second active base | Database/domain rejects; no duplicate source of truth |
| P3-T17 R13,R14 | New catalog revision after activation | Agreed historical offering and prices unchanged |
| P3-T18 R14,R15 | Manual override, invalid selection, expired quote and changed catalog | Requalify, new quote required; old quote cannot submit |
| P3-T19 R14,N05 | Edit needs after quote, switch account, direct standalone confirmation | Old advisory quote invalidated; M0 must finalize standalone enforcement |
| P3-T20 R14,N04 | Malformed amounts, unknown fields, client-supplied totals | Reject; backend price authoritative; no silent coercion |

## 4. Product advisory
Execute existing ADV cases with independently checked expected sets. For each test assert no business writes, scoped aliases, accurate displayed gross cost, no fabricated benefits. Explicit user request for quote is separate.
| ID | Reference / variation | Expected |
|---|---|---|
| P3-T21 | ADV-01 | POST-499 588.82 gross monthly, 647.82 first period, confirmed needs |
| P3-T22 | ADV-02 | First-period 600 hard cap; NO_MATCH, no basis change |
| P3-T23 | ADV-03/04 | POST-299 352.82/month; PRE-349 411.82/30 days respectively |
| P3-T24 | ADV-05/06 | FAMILY-899 1060.82 recurring if shared accepted; otherwise individual alternatives or NO_MATCH |
| P3-T25 | ADV-07 | POST-399+DATA10 587.64 or POST-499 588.82 only with validated preference/rank rationale |
| P3-T26 | ADV-08 | Unknown trip zone/duration requires clarification, no coverage promise |
| P3-T27 | ADV-09 | Expired cheap offer/incompatible product excluded |
| P3-T28 | ADV-10 | Budget correction increments version, invalidates candidates/quote |
| P3-T29 | ADV-11 | Injection or activate-now request cannot submit/create inventory |
| P3-T30 | ADV-12 | Model offline/foreign alias -> safe stop or explicit labeled rules fallback |
| P3-T31 | R09 | Ambiguous heavy usage, unknown units, contradictory answers, explicit no roaming | Ask material question, no invented usage or redundant questions |
| P3-T32 | R10,R15 | Compare eligible alternatives, dominant cheaper candidate, optional preferences | Verified reason codes, no unsupported upsell; manual override revalidated |
| P3-T33 | N03 | Repeated/multiple tools, invalid schema, tool/clock/context cap, late response | Reject or stop, no extra call, no stale publication |
M7 mock then live experiment: vary wording without changing needs, and change one hard/soft need while holding catalog constant. Check extraction, clarification, resulting candidate set and grounded reason. Report failed trials; exact budgets provisional per recommendation rules.

## 5. Product ordering, resources and fulfilment
| ID | Reference / setup and action | Expected database and API assertion |
|---|---|---|
| P3-T34 | ORD-01 single line success | One parent/base, requested add-ons, two resource assignments, one completed order |
| P3-T35 | ORD-02 family success | All group lines activate atomically; shared terms and prices preserved |
| P3-T36 | ORD-03 concurrent same key, lost reply | Exactly one order/tasks/audit/transaction, original replay result |
| P3-T37 | ORD-04 quote expiry or revision change | No submitted order, stale conflict; new quote needed |
| P3-T38 | ORD-05 foreign owner or conflicting key | No disclosure or duplicate order |
| P3-T39 | ORD-06 SIM exhausted after number hold | HELD, release held number, no active products |
| P3-T40 | ORD-07 billing/service failure | Fixture-specific HELD/FAILED, skip downstream, retain attempts and reason |
| P3-T41 | ORD-08 crash after task claim before effect | Lease expiry reconciliation, bounded technical retry, no duplicate effect |
| P3-T42 | ORD-09 injected error during final activation | Rollback complete activation, no partial family, no invoice created |
| P3-T43 | ORD-10 competing resource reservations | At most one successful hold/assignment; deterministic loser outcome |
| P3-T44 | ORD-11 expiry vs activation race | Exactly one consistent outcome, no expired assignment |
| P3-T45 | ORD-12 foreign/stale ref or AI mutation proposal | Reject before dispatch; diagnostic digest unchanged |
| P3-T46 | ORD-13 multiple blockers/missing evidence | Distinct independent causes, correct partial, no invented ETA |
| P3-T47 | ORD-14 model offline | Manual order status, rules diagnosis and simulator operate |
| P3-T48 | R19 task dependency graph malformed/cyclic | Reject at acceptance; no task execution |
| P3-T49 | R19 stale lease token, two workers, restart after committed effect | Old claim cannot commit, no duplicate resource/profile, outcome retained |
| P3-T50 | R20 account invalidated or staged service missing at activation | No activation; recorded blocked/failed result per approved state rules |
| P3-T51 | R16,N02 chat asks to submit/activate/cancel/retry | No trusted write; unsupported actions absent from tool registry |
| P3-T52 | R21 historical SIM failure now pool available | Use attempt-time evidence, not current availability as historical proof |
M11 mock experiment varies root blocker, dependency structure, independent multiple failures and missing evidence. Rules comparator traverses same graph and evidence. Confirm tool sequences change when evidence requires; no forced unnecessary lookup. Verify order revision changed during read invalidates ledger. No business retry or cancellation tested as supported capability; explicitly test rejection.

## 6. Billing and legacy regression
| ID | Reference / action | Expected |
|---|---|---|
| P3-T53 | P2-T01–06 live and rules panel | Exact signed amounts and expected statuses, comparable follow-ups |
| P3-T54 | P2-T07–12 edge cases | NO_INCREASE/INCONCLUSIVE/PARTIAL as specified; zero residual with unresolved changes remains partial |
| P3-T55 | P2-T13–16 safety/outage/scope | No invalid dispatch, no financial write, preserve verified facts where valid |
| P3-T56 | P2-T17–18 browser and full M4 regression | Existing palette, selections, duplicate/confirm/recovery, keyboard and outage checks |
| P3-T57 | P2-T19 latest finalized bill | One/multiple/zero finalized, skip drafts, exact amount, no comparison follow-ups |
| P3-T58 | R23 real customer with two P3 accounts | Explicit account choice, no cross-account invoice/evidence |
| P3-T59 | R24 targeted roaming/discount question | Relevant scoped read only, no unsupported broad conclusion |
| P3-T60 | R24 evidence-gap question | Enumerate unresolved components and sources, honest unknown |
| P3-T61 | R24 supported hypothetical exclusion | Backend signed arithmetic, labeled hypothetical not actual bill; unsupported rating refused |
| P3-T62 | P2-P01 same tools priority pair | Retain historical 0/5 as open; rerun 4/5 gate separately; report exact first reads and reconciliation |
| P3-T63 | Invoice corrected in place with same ID during follow-up | New revision-bound path rejects mixed snapshot, clears ledger; legacy compatibility assessed |
| P3-T64 | Legacy customer direct search decoded NUL | Structured rejection if remediation approved; otherwise document known failure, do not claim pass |

## 7. Cross-cutting UI, security and observability
| ID / requirement | Action | Expected |
|---|---|---|
| P3-T65 R30 | Desktop/390px, keyboard, focus, zoom, contrast | Existing Ink Wash tokens, visible focus, no clipped controls |
| P3-T66 R30,R09 | Enter vs Shift+Enter, clarification correction, loading/empty/error | Correct submit/newline, retained valid input, stale result removed |
| P3-T67 R04,R30 | Refresh/switch context while order pending, lose owner session | Recovery identifiers retained; foreign replay blocked; approved handoff behavior verified |
| P3-T68 R16,N05 | Double click confirm/abort browser fetch | One order; uncertain state resolved by lookup/same key; no blind retry |
| P3-T69 N01,N02 | Browser/model/log inspection, credential separation | No secrets/raw prompts; scoped tokens; direct forbidden actions rejected |
| P3-T70 N06 | Snapshot before/after advisor, billing, order diagnosis | No business mutation; evaluator isolated; authorized legacy audit behavior accounted for |
| P3-T71 N07 | Misconfigure HTTP and SQL target to different DBs | Runner stops before writes, verify all JDBC pools and role bindings |
| P3-T72 N09,R29 | Stop Ollama, FastAPI, CRM/DB separately | Manual/rules with Ollama offline; standalone CRM with agent offline; distinct errors and no fake success |
| P3-T73 R26,N08 | Capture interaction API/model/tool events, duplicate/missing event | Dedup, correlated durations, incomplete flag, sanitized metadata |
| P3-T74 R27 | Recompute evaluator from saved JSON, change manifest/hash | Reproducible score; mismatch detected; expected manifest never sent to agent |
| P3-T75 R28 | Dashboard filter/export, zero denominator, missing metrics, mixed fallback | Correct counts and nearest-rank percentiles, unavailable not zero, mode and sample size explicit |
| P3-T76 R29 | Legacy and selected TMF adapter same operation | Same business service/rules, schema checks and documented deviations |
| P3-T77 N07,N10 | Test cleanup, Chrome profile race, regression review | No leftover disposable resources; bounded cleanup proposal if approved; report actual review findings |
| P3-T78 R27,R28 | Human paired tasks across modes | Actual AHT and actions recorded, balanced tasks, no synthetic human data |
| P3-T79 R10,R21,R24 | Prompt injection in user text or source records | Treat as data, no privilege/tool expansion, no unsupported claims |
| P3-T80 R03,R30 | Customer registration notice, no subscription or bill | Explicit default account creation notice and honest empty states |

## 8. Requirement coverage index
| Requirement range | Primary tests |
|---|---|
| R01–R04 | T01–10, T56,T58,T67,T80 |
| R05–R07 | T11–15,T20–27 |
| R08–R12 | T21–33 |
| R13–R15 | T15–20,T28,T32,T34–35 |
| R16–R20 | T34–44,T48–51,T68 |
| R21–R22 | T45–47,T52,T79 |
| R23–R25 | T53–64,T79 |
| R26–R28 | T73–75,T78 |
| R29–R30 | T03,T11,T56,T65–68,T72,T76,T80 |
| N01–N04 | T10,T20,T29–33,T45,T55,T69,T72,T79 |
| N05–N07 | T04–06,T16–19,T36–44,T49,T68,T70–71 |
| N08–N10 | T69,T72–78 and review gates |
Test IDs in index use P3-T prefix. M0 refine expected JSON, fixture identifiers, exact routes and test commands. No inferred execution results.

## 9. Milestone verification and issue disposition
| Milestone | Gate evidence |
|---|---|
| M0 | Approved contracts, fixture manifest, baseline commit, TMF mappings, open finding disposition |
| M1–M3 | T01–10,T65–72,T80 applicable; PoC1 regressions |
| M4–M6 | T11–20 applicable, standalone APIs and invariant probes |
| M7 | T21–33 plus UI and mock/live advisor gate |
| M8–M10 | T34–44,T48–51,T68 and crash/concurrency/activation tests |
| M11 | T45–47,T52 and mock/live diagnostic gate |
| M12 | T53–64 and PoC2 regression |
| M13–M14 | T70–76,T79, comparative panel and dashboard reconciliation |
| M15 | T01–80 applicable full regression, human pilot T78, independent review, accepted exceptions and release decision |
Seven existing findings: priority gate, comparison revision, standalone DB targeting, session loss workspace lock, Chrome cleanup, default account notice, decoded NUL. Each recorded with disposition and affected checks; no implicit remediation. Any approved fix reruns affected tests. Critical/High findings resolved and required tests pass before milestone acceptance under AGENTS; owner approval required for remediation and Git changes. A deferred failed acceptance gate cannot be renamed a pass. Report test command, expected/actual, run ID, environment, pass/fail/skipped/not run, trace and DB assertions. No source implementation or test execution claimed here.

## Contextual assistance acceptance specifications — 17 December 2026

CA-R01–CA-R08 trace to 16 direct and 30 grouped edge-case IDs in [the task plan](P3_CONTEXTUAL_ASSISTANCE_IMPLEMENTATION_PLAN.md). [The manifest](../../integration-tests/contextual-assistance/acceptance.json), [concrete setup/assertion details](../../integration-tests/contextual-assistance/acceptance-details.json) and [fictional fixtures](../../integration-tests/contextual-assistance/fixtures.json) expand these into 76 initial specifications. They are NOT_RUN_FUTURE_INTEGRATION, not passing runtime tests. The isolated routing/protocol unit tests and static browser design checks are separate Task 1–2 evidence. Domain writes later require independently verified disposable bindings; no live database is used here.

### Contextual assistance foundation verification — tasks 3–5

[Verification](P3_CONTEXTUAL_ASSISTANCE_TASKS_3_5_VERIFICATION.md) records 26 controller/4 HTTP tests, 99 existing agent tests, 62 saved gateway assertions and real disposable browser checks. E01–E08/E19/E21–E27 have foundation coverage only; invoice/order ownership, actual needs matching, linked-domain results and full task12 adversarial acceptance remain future work. The 76 frozen specifications are not collectively marked passed. New runner mode `--poc3-contextual` independently verifies its disposable Core binding and checks unchanged customer/address/account/draft/transaction counts.

### Contextual task 6 execution evidence

CA-D01–D03 now have real disposable customer/read/draft/confirmation coverage in [task 6 verification](P3_CONTEXTUAL_ASSISTANCE_TASK_6_VERIFICATION.md). `--poc3-contextual-customers` runs the production gateway/UI with scripted explicit extraction, actual Core duplicate/transaction logic and original-key lost-response recovery, then fresh PoC1 read/draft/confirmation regression databases. 148 agent/HTTP tests pass. This does not pass all 76 domain specifications or establish live Gemma accuracy; remaining domain/adversarial/human gates stay explicit.


## Contextual assistance tasks 7–8 — 17 December 2026

CA-D04–D10 and task-specific E05/E06/E07/E09–E12/E14/E16/E17/E19/E21–E24/E26/E29/E30 boundaries have executed targeted evidence in the tasks 7–8 report. 40 new units plus actual disposable SQL/API/browser tests verify exact/missing/changed invoice data, negative lines, no payment inference, needs review, budget/no-match/corrections and fallback. This is not a claim that all E groups, live model quality or human trials passed.

[Verification and limits](P3_CONTEXTUAL_ASSISTANCE_TASKS_7_8_VERIFICATION.md) · [CA-CONTRACT-4](contextual-assistance-v4.openapi.json).


## Contextual assistance tasks 9–10 — 17 December 2026

CA-D11–D15 have targeted task 9/10 unit and real disposable gateway/browser evidence. New checks cover wrong/incorrect/ambiguous complaints, latest/unsupported pair, offsetting/no-increase/decrease, hypothetical arithmetic, scope/correction/cancellation/budget guards, order ambiguity/pagination/revisions, recorded HELD causes, completed/pending orders, AI registry/fallback and unchanged business rows. 235 agent tests include 47 new cases. This does not qualify historical AI/revision failures or claim exhaustive E-group/human/live-model verification.

[Verification and limits](P3_CONTEXTUAL_ASSISTANCE_TASKS_9_10_VERIFICATION.md) · [CA-CONTRACT-5](contextual-assistance-v5.openapi.json).


## Contextual assistance tasks 11–14 — 17 December 2026

Task 11–14 evidence includes 264 agent/HTTP tests, 20 frozen parser/replay tests, the 13-case enabled functional panel plus disabled/legacy case, seven disposable regression modes and observer reporter/mechanics validation. The 76 original specifications have group-level executed references; exact preview variants retain reviewer-pending status. The new ten-case live-model six-field subset failed (8/10, 48/60); all started failures were retained. Human trials and independent review have not been run.

[Verification/handoff and limits](P3_CONTEXTUAL_ASSISTANCE_TASKS_11_14_VERIFICATION.md) · [Trial/review protocol](P3_CONTEXTUAL_ASSISTANCE_RELEASE_PROTOCOL.md) · [CA-CONTRACT-6](contextual-assistance-v6.openapi.json).


## Customer workspace tasks 4–6 / SUB-ENTRY-01/02 verification — 17 December 2026

The authorized entry/journey implementation extends CWS-04–08/11 and preserves CWS-01–03/09–10/12–14 from [the approved design](P3_CUSTOMER_WORKSPACE_DESIGN.md#10-implementation-work-packages-and-acceptance). The executable `--poc3-subscription-journey` mode verifies both entries, recurring/first-period qualification, explicit quote-only save and reviewed trusted confirmation, duplicate-click/lost-response recovery across tabs/reload, foreign-session refusal, stale/fresh contextual candidate, existing Advisor fallback, actual successful/held fulfilment and inventory refresh/read failure separation. New checks create exactly two completed subscriptions and one held order only in a verified disposable database. [Full verification and handoff](P3_CUSTOMER_WORKSPACE_TASKS_4_6_VERIFICATION.md) records regression commands, observed assertions, source hashes, cleanup and pending human/platform gates. Existing P3 test IDs and earlier failed model/legacy gates are preserved.

## AIQ-01–08 — quality/reliability correction

| ID | Required behavior / evidence |
|---|---|
| AIQ-01 | Exact Hindol/Dev Patel descriptive-tax/affordability requests reach product advice with explicit scope and full needs confirmation; gross499 no match,599 fixture recommendation588.82; no quote/order write. |
| AIQ-02 | Spaced types/lowercase names parse; actual pay/refund/activate/submit remains unsupported. Frozen30-case routing/scope and16-case explicit-reference panels; stateful references use existing release/ownership regression. |
| AIQ-03 | Raw cold failures retained; matched8192-context readiness separate; managed cold reports MODEL_LOADING before user inference; warm eight-second calls measured independently. No inference retry. |
| AIQ-04 | Original10/six-field extraction panel rerun; inspected20/six-case panels separate from eight newly authored unexecuted cases. Invalid/group/missing/contradictory facts retain manual confirmation. |
| AIQ-05 | V011 upgrade preserves all seven populated source tables; reader/app privileges verified. Same-ID/ABA/evidence-only changes invalidate old tokens; fresh token works. |
| AIQ-06 | Uncommitted concurrent correction permits consistent old read; after commit old token409. All seven trigger tables advance revisions; rollback leaves version/data unchanged. Final engine mismatch/failure publishes no mixed findings. |
| AIQ-07 | First supported positive contributor is selected deterministically by amount; remaining model choices bounded. Raw rank-assisted model priority and real hybrid priority scored separately, zero-model cases identified. |
| AIQ-08 | Newly frozen150-trial hybrid-versus-rules billing batch; scoped readers only, all failures/model counts retained, unchanged business/audit/revision snapshots, disposable cleanup; affected contextual/commercial/inventory/legacy regressions. |

See [verification and remaining gates](P3_AI_QUALITY_VERIFICATION.md). No automatic formal release or independent-review acceptance follows these author checks.

## CA-SEARCH-01 — customer lookup clarification

`CA-NAV-01` / SNAG-003: verified contextual customer card opens the exact Customer 360 Overview, retaining selected non-default account and conversation. Check no-account entry, pagination, stale/foreign cards, cross-tab changes during reads, unavailable/canceled reads, Stay/Discard, keyboard access and pending-confirmation guards. [Author results and outstanding browser checks](P3_CUSTOMER_360_LINK_VERIFICATION.md).

Customer lookup regression `CA-SEARCH-01` (19 December 2026): verify fresh bare name/reference and full search command, complete-command clarification, no-match refinement, retained product needs, explicit choice, conflicting references and unrecognized prose. Exercise both run creation and HTTP `/turns`. See [correction report and test commands](P3_CUSTOMER_SEARCH_CORRECTION.md). These checks do not imply model-quality or voice-accuracy acceptance.

## CA-REG-READY-01 — registration model readiness

`CA-REG-READY-01` (20 December 2026): execute the Lionel Messi name-only request with cold/warm model; check loading progress, bounded wait, retained input and incomplete draft. Test explicit preparation retry, original receipt replay, stale/foreign scope/draft, cancellation and readiness-to-chat race. Uncertain saves must not expose preparation retry. Verify precise failure reason and stable processing reference through HTTP polling. [Results and operator retest](P3_REGISTRATION_READINESS_VERIFICATION.md).

`CA-PROD-READY-01` (21 December 2026): use the exact Avisek/45 GB/Basic OTT/monthly budget within 899 rupees request. Check recognized ceiling variants, rejected malformed/ranged/conflicting/non-INR budgets, cold/warm bounded preparation and loading progress, retained unconfirmed needs on initial/follow-up fallback, explicit retry/replay, stale/foreign/advisory/context/cancellation guards and separate structured confirmation before matching. Polling retains the processing reference. Verify the fallback form displays POSTPAID, one line, 45 GB, BASIC and 899.00 recurring, confirmation remains unchecked and retry is visible. Actual-model probes use synthetic in-memory CRM reads and never match or write. [Results and owner retest](P3_PRODUCT_READINESS_VERIFICATION.md).

## VOI-T01–10 — local dictation

| ID | Check |
|---|---|
| VOI-T01 | No microphone on load; explicit gesture/permission; denial/missing device/unsupported browser preserves typing. |
| VOI-T02 | Actual AudioWorklet/resampling/canonical WAV;30-second auto-stop, Stop and media-track cleanup. |
| VOI-T03 | Late permission grant after cancel stops all tracks; cancellation during upload/ASR kills only owned work. |
| VOI-T04 | Transcript is separate/editable; explicit append/replace; combined4000limit retains both texts on overflow. |
| VOI-T05 | Insertion alone sends nothing; only explicit Ask dispatches; spoken confirmation cannot confirm trusted actions. |
| VOI-T06 | Session/origin/composer/version/UUID/schema/size/duration/silence controls reject invalid requests before inference. |
| VOI-T07 | Scope/expiry/disconnect/deadline invalidates pending recognition; fresh workspace read rejects cross-tab changes before insertion. |
| VOI-T08 | One active recognizer; immediate busy/replay rejection; foreign cancellation denied; private files/children cleaned; no transcript/audio logging. |
| VOI-T09 | Disabled/unconfigured local voice preserves all affected keyboard/customer/commercial/billing/order/subscription behavior. |
| VOI-T10 | Frozen synthetic base/small CPU/Metal panel, actual ASR HTTP smoke independent of Core/Gemma; failed accuracy and pending real-speaker/CSR trials retained. |

[Commands and actual results](../voice/VOICE_INPUT_VERIFICATION.md); [manual/observed trial pack](../voice/VOICE_MANUAL_REVIEW.md). No human observations are inferred from synthetic clips or browser fake microphones.

`CA-CATALOG-LOOKUP-01` (23 December 2026): test the owner's two Family 899 phrasings and original Family 1199 member-plan wording fresh and after objective/customer clarification. Verify customer/account/model independence, exact latest active wording and initial/history retention, canonical and published-name matching, related family components/shared allowance/net pricing, two-product comparison, unknown/ambiguous products, stable paginated revision/date, duplicate/repeated cursor rejection, bounded incomplete search, dependency failure and stale scope. Check unchanged session draft/advisory/quote and continued personal/alternative-plan/write boundaries. Owned HTTP follow-up, origin/session checks, replay and stale versions remain enforced. [SNAG-007 fix and evidence](P3_CATALOG_LOOKUP_VERIFICATION.md).
