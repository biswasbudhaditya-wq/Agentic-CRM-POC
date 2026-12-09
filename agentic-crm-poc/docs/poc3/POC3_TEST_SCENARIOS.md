# PoC 3 — Test scenarios and verification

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
