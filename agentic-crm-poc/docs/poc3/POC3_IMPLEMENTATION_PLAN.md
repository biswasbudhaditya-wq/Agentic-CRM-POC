# PoC 3 — Implementation plan and milestone gates

**Version 1.0 | 10 December 2026 | M0 directions approved; M1 authorized**

## 1. Authority and baseline

The owner approved the five decisions in [architecture decisions](POC3_ARCHITECTURE_DECISIONS.md), the customer-centric subscription hierarchy and mandatory/limited synthetic scope. This plan translates those decisions into work packages; detailed parameters and execution are not automatically authorized. Start with P3-M0 read-only review. Preserve legacy requirements, data, behavior and evidence. No source changes until M0 approval and explicit milestone authorization.

Reported PoC 2 source baseline: `poc2-development` commit `ceeaf888eb0dcd451b43937e1a23b3eb8aabbd4c`; source publication authorized 9 December 2026. Formal release sign-off/tag pending in [release summary](../poc2/POC2_RELEASE_SUMMARY.md). PoC 1 accepted, `poc-v1.0.0` reported in [P2-M7](../poc2/P2_M7_VERIFICATION.md). M7 tested an earlier assembled working tree; latest-bill follow-up has separate regression evidence and the formal 30-trial panel was not rerun after that feature. Do not claim same revision tested. M0 verified `poc3-development` at `78700072b416ae6c34f7cb4d7aab1f4a44f6b6b8` with four pre-existing untracked files. Preserve existing branch, tags and user work. See the [approved M0 decisions](P3_M0_DECISION_REGISTER.md); verify actual Git status before any future Git write.

## 2. Specification map

| Area | Owning document |
|---|---|
| Strategy | [Project vision](../PROJECT_VISION.md) |
| Scope and acceptance | [Requirements](POC3_REQUIREMENTS.md) |
| Logical/deployment architecture | [Architecture](POC3_ARCHITECTURE.md), [ADRs](POC3_ARCHITECTURE_DECISIONS.md) |
| Industry mapping | [TMF alignment](POC3_TMF_ALIGNMENT.md) |
| Data and migration | [Data model](POC3_DATA_MODEL.md) |
| REST/tool interfaces | [API contracts](POC3_API_CONTRACTS.md) |
| Commercial policy | [Catalog](POC3_PRODUCT_CATALOG.md), [Recommendation rules](POC3_RECOMMENDATION_RULES.md) |
| Fulfilment | [Order lifecycle](POC3_ORDER_LIFECYCLE.md) |
| UI | [UI design](POC3_UI_DESIGN.md) |
| Comparative method | [Evaluation framework](POC3_EVALUATION_FRAMEWORK.md) |
| Verification | [Test scenarios](POC3_TEST_SCENARIOS.md) |
| Governance | [AGENTS](../../AGENTS.md), [MEMORY](../../MEMORY.md), [README](../../README.md) |

Keep the existing `crm-backend/`, `ai-agent/`, `chatbot-ui/`, `database/` and `integration-tests/`. Add new modules within these boundaries. Package paths, migration numbers and runner flags are proposed until inspected. No new services required. Preserve loopback ports and existing credential separation.

## 3. Execution model

One milestone at a time; no automatic progression. For each milestone:
1. Read owning specs and current memory; inspect relevant code and tests, report conflicts and proposed files/change boundary.
2. Obtain owner approval of plan and unresolved decisions before implementing. Obtain separate approval for new dependencies, ADR changes and remediation.
3. Implement minimal vertical slices, with Core CRM standalone checks before gateway/AI/UI integration. Align contracts, OpenAPI, data and tests in the same approved change. UI: approve shell/layout, static contract-shaped fixture, integrate, then browser verify.
4. Run relevant unit, direct API, integration and regression checks against independently verified disposable database bindings. Record actual outcomes and unrun checks. Do not mutate persistent demo data without separate explicit approval.
5. Independently review uncommitted changes. Report severity, path/line, impact, recommended correction. Await approval before fixing findings; rerun affected tests and regression. Critical/High must be resolved; failed acceptance gates remain explicitly failed unless a fresh passing run is recorded. Exceptions require explicit owner disposition.
6. Present milestone exit evidence and update MEMORY. Owner approval to accept milestone and to create Git commit is required; do not infer tag, push or next-phase authorization.

## 4. Six phases and sixteen milestones

| Phase | Milestone | Direct prerequisites | Primary outcome |
|---|---|---|---|
| 0 | P3-M0 | None | Approved detailed baseline |
| 1 | P3-M1 | M0 | Account/cardinality migration |
| 1 | P3-M2 | M1 | Traditional customer CRM |
| 1 | P3-M3 | M2 | Hybrid workspace and shared context |
| 2 | P3-M4 | M1 | Catalog and rules |
| 2 | P3-M5 | M4 | Deterministic matching and quote |
| 2 | P3-M6 | M4 | Common product inventory |
| 2 | P3-M7 | M3,M5,M6 | AI advisor and subscription wizard |
| 3 | P3-M8 | M5,M6,M7 | Trusted order capture and enquiry |
| 3 | P3-M9 | M8 | Synthetic resource management |
| 3 | P3-M10 | M9 | Persistent fulfilment and activation |
| 3 | P3-M11 | M10 | AI fallout and rules comparator |
| 4 | P3-M12 | M3,M11 (delivery sequence) | Billing extension and comparator |
| 4 | P3-M13 | M7,M11,M12 | Comparative evaluation |
| 4 | P3-M14 | M13 | Dashboard |
| 5 | P3-M15 | M14 | Human trials, full regression, closure |

M8's business prerequisites are M5/M6; M7 is included as a sequential delivery gate so the subscription wizard is verified before order integration. M12 can technically be developed after M3, but the default delivery order remains M0–M15 unless the owner approves parallel/reordered work. Telemetry contracts at M0 and instrumentation from M1; M13 consolidates rather than starts telemetry.

```mermaid
flowchart LR
 M0[M0 Design] --> M1[M1 Accounts] --> M2[M2 Traditional] --> M3[M3 Hybrid]
 M1 --> M4[M4 Catalog] --> M5[M5 Quote]
 M4 --> M6[M6 Inventory]
 M3 --> M7[M7 Advisor]
 M5 --> M7
 M6 --> M7
 M7 --> M8[M8 Orders] --> M9[M9 Resources] --> M10[M10 Fulfilment] --> M11[M11 Fallout]
 M3 --> M12[M12 Billing]
 M11 --> M12
 M7 --> M13[M13 Evaluation]
 M11 --> M13
 M12 --> M13 --> M14[M14 Dashboard] --> M15[M15 Closure]
```

## 5. Phase 0 — baseline and detailed approval

### P3-M0 — architecture and readiness

Read-only intake: verify repo root and `git status --short --branch`, `git rev-parse HEAD`, branch/tag history, installed runtimes, current module/route/schema inventory and existing tests. Compare source to uploaded reports without assuming publication or clean worktree. Report first; do not create branch, execute migrations, run mutating tests or edit files until authorized.

Required M0 decision register:
- Confirm exact source revision, release disposition and proposed branch; identify local changes and backup needs.
- Review all 13 design documents plus this plan; trace approved ADRs, P3-R01–R30, P3-N01–N10 and P3-T01–T80; reconcile any contradictions through owner approval.
- Inspect actual V001/V002 and constraints; implement the approved additive migration order and legacy default-account projection. The owner separated M5 quote persistence from M8 order and initial task graph persistence; see the [decision register](P3_M0_DECISION_REGISTER.md) and [data model](POC3_DATA_MODEL.md). Never edit applied migrations.
- Pin official TMF API versions, resource paths, selected operations, payload/state mapping and deviations. Existing API routes and legacy authorization remain compatible. No formal certification.
- Approve catalog fixture values, gross versus net budget, 18% synthetic tax, first-period fee, prepaid validity, family group charging/shared allowance, limits and exact price rounding. Approve deterministic rank and no-match policy.
- Resolve standalone quote invalidation/version binding and trusted confirmation/recovery ownership; finalize expiry/lease/lock order/technical retry and task failure cleanup. Reconcile conflicting resource reservation/attempt semantics if found. No autonomous business retry.
- Approve telemetry schema and isolated writer role, independent manifest, timing boundaries, mode equivalence, panel sizes, safety and accuracy gates, human trial protocol, model experiment budgets and acceptance/stop criteria. Confirm fallback policy and track assigned versus actual mode.
- Review all seven legacy findings; document owner disposition, affected tests and whether fix must precede relevant work. Baseline reproduction and remediation are separately authorized steps.
- Verify existing Ink Wash tokens and routes; agree UI layout and staged integration, browser harness and accessible responsive expectations.

**Exit evidence:** approved decision register, reconciled contract versions, actual baseline revision and approved branch decision, regression readiness/results if separately authorized, test/fixture plan, seven findings with explicit dispositions. P3-M0 cannot pass merely because Markdown files exist.

## 6. Phase 1 — CRM foundation

### P3-M1 — Customer and billing account extension

Scope: R01–R04, R29; applicable N01,N02,N05–N09. Inspect old unique-account constraint and default lookup semantics. Approve and implement additive V003 candidate migration, backfill exactly one default per legacy customer, preserve address ownership, create additional customer-scoped accounts and server-side idempotency. Legacy registration still creates exactly one default account atomically. New account API must not create subscription. P2 discovery can return real multiple accounts; legacy default projection remains deterministic. Add scope checks and error contracts. Instrument correlation/interaction lifecycle metadata.

Evidence: T01–T07,T10,T80 applicable, migration fresh/upgrade and rerun strategy, duplicate/replay and foreign-account checks, full M4 and affected P2 selection/billing regression. Exit: Core CRM alone works; old IDs and fixture counts preserved; no multiple-default ambiguity.

### P3-M2 — Traditional CRM and Customer 360

Scope: R01–R03,R30. Implement approved shell and screens UI-01–UI-05 with static contract-shaped examples, then wire search, details, manual registration and account operations through non-inference handlers; explicit version/duplicate review and same-key recovery. Show default account creation notice before confirmation (approved fix only). Customer 360 shows empty subscriptions/orders when not yet implemented, never fabricates records. Preserve original chatbot. Use actual palette and keyboard focus.

Evidence: T02–T05,T08,T65–T72,T80 applicable, model-offline manual registration, actual database effects, browser desktop/narrow and failure/recovery checks. Exit: independent manual customer workflow, no hidden model calls.

### P3-M3 — Hybrid workspace and shared context

Scope: R04,R26,R29,R30. Implement server-owned customer/account/subscription/order/quote/draft context with version/epoch invalidation, separate trusted routes, non-AI gateway and contextual assistant. Add scoped session tests, safe session loss handling per approved design, in-flight cancellation/discard and no cross-owner recovery. Add reusable UI primitives, accessibility and dependency-specific fallback; preserve old chat and P2 billing mode. Record assigned/actual mode and interaction events.

Evidence: T07–T10,T65–T72,T80 applicable; browser scope switching and original session recovery; no model call in direct handlers. Exit: shared workspace context and legacy regressions verified.

## 7. Phase 2 — Product and subscription foundation

### P3-M4 — Catalog and commercial rules

Scope: R05,R06,R29. Add versioned catalog specifications, offers, effective dates, base-plan/add-on classification, offering prices, eligibility and compatibility. Seed approved CAT-DEMO-1 fictional records and independent expectations. Implement scoped read APIs and version mappings; standalone reads with agent and model offline. UI-08/09 browse eligible and retired status as applicable; no purchase via catalog browsing.

Evidence: T11,T12,T15,T20,T27 applicable; fixture repeatability, effective dates, decimal validation, retired offer and incompatible configuration denied. Exit: independent catalog and qualification primitives.

### P3-M5 — Deterministic matching, configuration and quotation

Scope: R06,R07,R11,R12,R14,R15. Implement normalized needs schema, hard/soft/unknown distinctions, bounded enumeration and deterministic ranking, compatible bundles, exact gross recurring and first-period amounts. Build quote persistence and revision/digest/expiry validation using approved migration sequence; quote creation is trusted application operation, not an advisory tool. Read-only matching and price computation use same rules. No silent budget relaxation or truncated ranking presented as optimal. UI-10 draft quote and breakdown, no order submission yet.

Evidence: T12–T15,T18–T20,T21–T25,T32 applicable; exact POST-499 588.82 recurring and 647.82 first period under proposed fixture; independent exhaustive small case; no-match and catalog-change behavior. Exit: reproducible valid configurations and quote snapshots without inference.

### P3-M6 — Common product inventory

Scope: R03,R12,R13,R29. Add authoritative parent SUBSCRIPTION, child BASE_PLAN and ADDON roles, relationship scope and lifecycle invariants, versioned historical assignments/prices, family group metadata per approved design. No duplicate operational subscription table. Synthetic seed or test-only activation fixtures demonstrate hierarchy; no public endpoint for bypass activation. Expose Customer 360 and UI-06 scoped product reads; P2 historical billing tables remain separate.

Evidence: T08,T15–T17,T34–T35 invariant portions (full activation deferred M10); reject orphan/cycle/cross-owner/second active base, preserve agreed price across catalog update. Exit: inventory read and constraint tests, no production-like activation shortcut.

### P3-M7 — AI Product Advisor and wizard

Scope: R08–R15,R26,R30. First run standalone mock then live Gemma needs-extraction/clarification and recommendation experiment with approved budgets and independent ADV fixtures. Test ambiguity, changed preferences, numeric budget/priority, no-match, multiple subscriptions/family, prompt injection and model outage. Gate result explicitly reviewed before full AI integration; no silent threshold relaxation or model switch. Then add capability registry, session-owned needs version, candidate aliases, validated reason codes and safe fallback. Integrate UI-07 needs/configuration/quote review; no durable subscription/order from advisory. Manual/structured alternatives available.

Evidence: T21–T33,T65–T72,T79 applicable; model experiment traces and scoring; actual eligible candidate and backend quote evidence; no business writes during advice. Exit: accepted advisory gate or explicit owner disposition with limitations, validated wizard up to quote.

## 8. Phase 3 — Order management and fulfilment

### P3-M8 — Product order capture and enquiry

Scope: R14,R16,R17,N05. Implement accepted quote submission with exact owner/version/configuration checks, trusted explicit confirmation, transaction ID/idempotency, atomic order/items/task graph/audit and consumed quote, status/transaction lookup. Expose order search and UI-11/12 status and UI-10 confirmation. Existing orders may be acknowledged with pending tasks; no activation until M10. No cancellation/amendment. No arbitrary model task graph.

Evidence: T36–T38,T48,T68 applicable; concurrent same-key/replay, lost response, expired/stale quote, ownership, conflicting key, no chat-only submit, correct current-status vs original replay result. Exit: exactly one accepted order per successful confirmation; no active inventory from acceptance.

### P3-M9 — Minimal resource inventory

Scope: R18. Add fictional SIM/MSISDN pools, reservations and assignments with database uniqueness, scoped ownership, deterministic selection, expiry and release policy. Resource task operations remain internal or appropriately authorized; no model allocation. UI-15 read-only inventory. Implement transaction/locking ordering approved at M0, test concurrent conflicts and partial reservation cleanup. No real resource or number integration.

Evidence: T39,T43,T44 and applicable T49/T50; verify holds and release, no double assignment, no expired assignment. Exit: isolated concurrency checks and deterministic outcomes; final activation still M10.

### P3-M10 — Persistent deterministic fulfilment

Scope: R19,R20,N05. Implement task/attempt state persistence, dependency validation, bounded claim/lease reconciliation, task effects and outcome atomicity, staged synthetic billing/service setup, final activation atomic across order and all lines, failure cleanup and retained evidence. Only technical interruption reconciliation permitted; no business retry. No invoice generation or external systems. Simulator state/history observable via status/timeline.

Evidence: T34–T44,T48–T51,T68 applicable; crash after claim/effect, stale lease, competing workers, task graph cycle, failure and rollback, atomic family activation, resource expiry race, restart persistence, no active product on failure. Exit: deterministic successful and failed order cases with verified database effects and model offline.

### P3-M11 — AI order fallout and deterministic diagnosis

Scope: R21,R22,R26. Begin with standalone scripted/live diagnostic experiment on varied task graphs and multiple/missing blockers, with approved stop/budget/scoring. Use actual attempt evidence and revision-bound scope, distinguish downstream waiting from root failure; read-only tools, validated suggested next action, no promised ETA or recovery. Rules comparator traverses same graph and evidence with identical permissions. Integrate UI-12 diagnosis and evidence references, fallback and stale results handling.

Evidence: T45–T47,T52,T69,T79 applicable; paired adaptation, dependency outage, incomplete evidence, no unauthorized action or business mutation. Exit: model gate reviewed, both diagnosis modes available; no autonomous corrective actions.

## 9. Phase 4 — Business evaluation

### P3-M12 — Billing views, targeted objectives and rules reuse

Scope: R23–R25. Preserve latest bill and complete signed reconciliation including partial with zero residual. Assess existing evaluation-only FastAPI comparator and expose approved reuse as non-inference application path without weakening it. Add scoped invoice views and targeted objectives, priority, evidence gaps and explicitly hypothetical arithmetic. Do not introduce rating engine. Resolve or explicitly disposition comparison fingerprint defect before affected formal evaluation; prevent mixed snapshots. Priority 0/5 exception stays visible, and any new deterministic priority implementation does not retroactively pass Gemma's model gate.

Evidence: T53–T64,T79, all applicable P2-T01–T19 and regression; changed comparison, dependency, exact decimal and no-write tests. Exit: traditional, deterministic and AI billing paths available with honest limitations.

### P3-M13 — Comparative evaluation runner and telemetry

Scope: R26,R27,N06,N08. Consolidate incremental telemetry; extend existing runner and isolated evaluation schema with independent expected-result manifest, version/seed/fingerprint metadata, ordered traces, safeguards and report computation. Proposed 50 scenarios (20 advisory, 15 billing, 15 orders) × five repetitions × two automated modes = 500 trials; manual mode measured separately through human protocol. Freeze approved counts, scenarios, budgets, criteria and model config before scoring. Preserve all started failures; separate readiness failures; record assigned/actual mode and fallback. Verify disposable JDBC bindings, fixture version and model digest. No expectation manifest in runtime prompt.

Evidence: T70–T76,T79 applicable, reproducible preflight and comparative panel, per-trial DB digests/cleanup, independently recomputed outcomes/percentiles, safety and traceability gates. Exit: transparent comparative evidence even when AI loses; no manufactured human AHT or claims of ROI.

### P3-M14 — Business analytics dashboard

Scope: R28,R30. UI-16 consumes sanitized measured evaluation records via authorized read API. Build filters, sample sizes, versions, workflow/mode drill-down, quality/safety/fallback, automated latency, human handling time (unavailable until actual trials), cost assumptions, exports and missing-data treatment. Reconcile every aggregation and denominator with evaluator; distinguish synthetic example and measured result; no fabricated figures. Cost and capacity models clearly separate from actual cash savings.

Evidence: T73–T76 applicable, dashboard independent arithmetic and export tests, zero/missing data, failed batch/exception visible, browser accessibility. Exit: reproducible reports of measured outcomes.

## 10. Phase 5 — Final verification

### P3-M15 — Human trials, regression and closure

Scope: all approved requirements and safeguards. Run counterbalanced human trials only when participants actually available, with equal task access/training and independent scoring; proposed 6–12 participants, 54–108 observations subject to M0. Report descriptive results and limitations. Run repeated approved model panel, full PoC1 and PoC2 regressions, P3-T01–T80 applicable, migration fresh/upgrade, browser and concurrent/restart tests. Verify existing and new source revision/fixture/model fingerprints and review uncommitted changes independently. Record exact command/results and open findings. If human trials unavailable, report missing business evidence and do not claim AHT/FCR improvement. Separate technical completion from business value conclusion.

Exit: all required safety/regression tests pass, Critical/High resolved, failed gates recorded with explicit owner disposition, final evaluation report and release summary, updated memory/README, explicit owner milestone acceptance and separate Git commit/tag/push decisions. No production ROI or certification claim. If AI adds no incremental benefit over rules, recommend rules/manual for that workflow.

## 11. Existing findings and owner disposition

The owner deferred correction of all seven PoC 2 findings to the end phase. The schedule below is the earlier proposal, not authorization to fix during M1–M14. Use verified disposable database bindings for every write test, keep affected intermediate gates provisional, and retain the failed priority result until a passing rerun. See the [M0 decision register](P3_M0_DECISION_REGISTER.md).

| ID (local tracking) | Recorded severity | Finding | Proposed gate / owner approval required |
|---|---|---|---|
| LEG-01 | Acceptance gate | Gemma priority 0/5 vs 4/5; same-tool arms | M0 disposition, M7/M11 model experiments as relevant, M12 billing priority and M13 reporting; original result retained |
| LEG-02 | Medium | Invoice correction retains ID; mixed comparison evidence | Before M12 formal billing comparison; design revision/fingerprint at M0 |
| LEG-03 | Medium | Standalone smoke HTTP/SQL targets not independently bound | Before new write-path tests: verified binding or use integrated runner exclusively; direct script fix only if approved |
| LEG-04 | Medium | Lost original session can lock workspace | M3 safe handoff design, no foreign replay |
| LEG-05 | Low | Chrome profile cleanup race | M2/M3 browser infrastructure, bounded retry if approved |
| LEG-06 | Low | Default account creation not disclosed before confirm | M2 registration review, T80 |
| LEG-07 | Low | Decoded NUL reaches legacy SQL | M1 customer boundary, structured validation if approved |

Source: [PoC 2 release summary](../poc2/POC2_RELEASE_SUMMARY.md) and [M7 review](../poc2/P2_M7_VERIFICATION.md). IDs above are proposed tracking labels, not newly discovered findings. No remediation or closure claimed. P2-R11/T20 postal-code update remains deferred and is not a defect fix included here.

## 12. Reproducibility and reporting

Use actual repository commands from README. Existing reference commands (verify prerequisites before running): `node integration-tests/run-m4.mjs`, `node integration-tests/run-m4.mjs --poc2-m6-safeguards`, `--poc2-m6-deterministic --seed 42`, `--poc2-m6-live --seed 42`, `--poc2-m6-adaptation --seed 42` appended to same runner; Python `.venv/bin/python -m unittest discover -s tests -v`; Maven package with JDK 17; `npm run build` inside UI. M0 should inspect actual flags and safe disposable bindings; new P3 commands not yet implemented. No commands executed by this plan. Do not execute direct smoke scripts against uncertain database targeting. New P3 runner modes and evidence paths finalized in approved milestone, not assumed present.

Milestone report template: milestone/status; approved scope and deviations; source revision/worktree; files and contract IDs; tests with command, environment, expected/actual, pass/fail/skipped/not-run; database before/after and cleanup; evidence path/hash/correlation IDs; findings severity/path/line/impact/fix proposal; remaining gaps; owner decisions; next milestone authorization. Keep runtime secrets and raw customer data out of reports.

## 13. Starting Codex — first session

After installing documents and reviewing updated AGENTS/MEMORY, use this prompt:

> Act as principal telecom architect. Start P3-M0 only. Read AGENTS.md, MEMORY.md, docs/PROJECT_VISION.md, every docs/poc3 design document and relevant legacy contracts/release evidence. Inspect the repository and Git state read-only. Confirm source baseline and current module/API/schema/test inventory. Identify contradictions, missing details, proposed migration ordering, TMF version mapping, seven open findings and safety/evaluation readiness. Present a decision register and detailed M0 plan for approval. Do not edit source, run mutating tests, apply migrations, install dependencies, create branches, commit, tag or push. Preserve all five approved ADRs and legacy behavior. Do not start M1 until explicitly authorized.

## 14. Status and limitations

This plan is based on supplied project documents and approved discussions. No repository checkout, builds, source review, test execution, release sign-off or Git operation has been performed by its author. All M0–M15 milestones are not started in this handoff; existing PoC1/2 reported results are historical evidence only. Detailed design parameters, physical DDL, API versions and evaluation thresholds remain review candidates. Proposed dependencies and phase gates are intentionally explicit to prevent accidental scope expansion.
