# Agentic Telecom CRM — Project instructions

**Revision:** PoC 3 P3-M8 tasks 1–8 and local V007 migration, 14 December 2026. The owner approved the M0 directions recorded in [the decision register](docs/poc3/P3_M0_DECISION_REGISTER.md) and authorized P3-M6 tasks 1–8. The owner accepted M8 and authorized one commit and push on `poc3-development`; future publication remains separately gated.

## Scope and current gate

Build a local synthetic-data intelligent telecom CRM with traditional, deterministic and AI-assisted workflows. Preserve accepted PoC 1 customer search/registration and delivered PoC 2 billing investigation/latest bill lookup. PoC 3 adds multiple billing accounts, customer-centric subscription inventory, commercial catalog, qualification/configuration/quote, AI-assisted subscription advisory after customer registration, trusted new-subscription ordering, minimal synthetic SIM/MSISDN inventory, deterministic simulated fulfilment, read-only order fallout diagnosis, hybrid workspace and comparative business evaluation. Real activation, external BSS/OSS, charging/rating, invoice generation, payments, real KYC, submitted-order cancellation/amendment/business retry, trouble tickets, autonomous recovery and enterprise rollout are excluded. P2-R11 postal-code update remains deferred.

Current gate: **P3-M6 tasks 1–8 implemented, live V006 applied, owner reports the subscription view looks OK; independent human code review remains pending. P3-M7 standalone tasks 1–3 ran; the original Gate A failed at 16/30 business and 5/6 safety/fallback probes. Guarded iteration 2 reached 19/30 and 6/6 but exposed an unconfirmed preference. The owner-authorized iteration-3 correction reached 30/30 and 6/6 in the combined guarded workflow and blocked that preference leak. The owner then authorized tasks 4–5; the bounded Advisor and gateway were implemented and verified on disposable services. Task 6 wizard is implemented and browser-verified on disposable services; task 7 integrated verification passed six deterministic parity cases, one warmed live Gemma gateway case and M2–M6/PoC 1/2 regressions on disposable services. Task 8 documentation and author-side review are prepared; the owner reports manual Advisor use works and will revisit it after the full build. M8 tasks 1–8 are implemented and author-verified on disposable fresh/upgrade, gateway, browser and legacy regression databases; the owner accepted M8 and authorized commit/push. Independent human review and the documented M8-R01–R03 follow-up remain deferred to the end phase. The owner-authorized V007 migration was applied to the local demo after a verified backup with no business row changes.** Follow the [M6 verification](docs/poc3/P3_M6_VERIFICATION.md), [M7 plan](docs/poc3/P3_M7_EXECUTION_PLAN.md), [original failed gate](docs/poc3/P3_M7_STANDALONE_GATE.md), [guarded rerun](docs/poc3/P3_M7_GUARDED_RERUN.md), [root-cause rerun](docs/poc3/P3_M7_ROOT_CAUSE_RERUN.md), [tasks 4–5 verification](docs/poc3/P3_M7_TASKS_4_5_VERIFICATION.md), [task 6 verification](docs/poc3/P3_M7_TASK_6_VERIFICATION.md), [task 7 verification](docs/poc3/P3_M7_TASK_7_VERIFICATION.md), [task 8 handoff](docs/poc3/P3_M7_TASK_8_HANDOFF.md), and [M8 execution plan](docs/poc3/P3_M8_EXECUTION_PLAN.md), [M8 tasks 1–3 verification](docs/poc3/P3_M8_TASKS_1_3_VERIFICATION.md), [M8 tasks 4–6 verification](docs/poc3/P3_M8_TASKS_4_6_VERIFICATION.md), [task 7 integrated verification](docs/poc3/P3_M8_TASK_7_VERIFICATION.md) and [task 8 handoff](docs/poc3/P3_M8_TASK_8_HANDOFF.md). P3-M2/M3/M4/M5 independent reviews remain pending; historical PoC 2 findings remain open under the owner's end-phase deferral. Preserve approved architecture and legacy behavior. Do not create branches/tags, change dependencies, or remediate deferred findings without separate authorization. This turn explicitly authorizes the M8 source commit and push. Write-path checks require verified disposable database bindings except for separately owner-authorized demo migrations. V005 was applied on 12 December 2026; V006 was applied on 13 December 2026 after a verified backup; see the [M6 migration record](docs/poc3/P3_M6_VERIFICATION.md#owner-authorized-live-demo-v006-migration--13-december-2026). Live inventory has zero rows. After the authorized V007 migration, rebuilt Core CRM and FastAPI were restarted in managed local sessions; both health routes, M8 route registration and fresh UI workspace read passed. Keep those sessions running for manual use.

## Required reading

| For | Read |
|---|---|
| Current handoff and strategy | [MEMORY](MEMORY.md), [Vision](docs/PROJECT_VISION.md) |
| Scope, architecture and fixed decisions | [Requirements](docs/poc3/POC3_REQUIREMENTS.md), [Architecture](docs/poc3/POC3_ARCHITECTURE.md), [ADRs](docs/poc3/POC3_ARCHITECTURE_DECISIONS.md), [TMF alignment](docs/poc3/POC3_TMF_ALIGNMENT.md) |
| Physical design and interfaces | [Data model](docs/poc3/POC3_DATA_MODEL.md), [API contracts](docs/poc3/POC3_API_CONTRACTS.md), [Core CRM OpenAPI](docs/core-crm.openapi.yaml) |
| Commercial rules | [Catalog](docs/poc3/POC3_PRODUCT_CATALOG.md), [Recommendation rules](docs/poc3/POC3_RECOMMENDATION_RULES.md), [Order lifecycle](docs/poc3/POC3_ORDER_LIFECYCLE.md) |
| Experience and verification | [UI design](docs/poc3/POC3_UI_DESIGN.md), [Evaluation](docs/poc3/POC3_EVALUATION_FRAMEWORK.md), [Test scenarios](docs/poc3/POC3_TEST_SCENARIOS.md) |
| Milestone scope and commands | [Implementation plan](docs/poc3/POC3_IMPLEMENTATION_PLAN.md), [README](README.md) |
| Legacy contracts | [PoC 1 requirements](docs/REQUIREMENTS.md), [architecture](docs/ARCHITECTURE.md), [business rules](docs/BUSINESS_RULES.md), [API](docs/API_CONTRACTS.md), [data](docs/DATA_MODEL.md), [plan](docs/IMPLEMENTATION_PLAN.md), [tests](docs/TEST_SCENARIOS.md), [M4 evidence](docs/M4_VERIFICATION.md) |
| PoC 2 contracts and evidence | [Requirements](docs/poc2/POC2_REQUIREMENTS.md), [architecture](docs/poc2/POC2_ARCHITECTURE.md), [API](docs/poc2/POC2_API_CONTRACTS.md), [data](docs/poc2/POC2_DATA_MODEL.md), [plan](docs/poc2/POC2_IMPLEMENTATION_PLAN.md), [tests](docs/poc2/POC2_TEST_SCENARIOS.md), [M6](docs/poc2/P2_M6_VERIFICATION.md), [M7](docs/poc2/P2_M7_VERIFICATION.md), [release](docs/poc2/POC2_RELEASE_SUMMARY.md) |

Read the relevant owning documents before modifying a component. Current explicit owner decisions and approved contracts govern; proposed documents and memory are not permission to override them. Raise conflicts rather than silently reconciling incompatible requirements. Maintain requirement/test IDs and update affected contract, OpenAPI, tests and memory together when changes are approved.

## Fixed architecture decisions

- P3-ADR-001: existing Spring Boot modular monolith, independent logical domain ownership; no separate domain deployments.
- P3-ADR-002: common product inventory; subscription is parent product, base plan and add-ons are scoped child instances; no duplicate authoritative subscription store.
- P3-ADR-003: single logical bounded AI orchestrator with domain-specific capability policies; preserve existing handlers, avoid forced generic refactoring.
- P3-ADR-004: database-backed deterministic order fulfilment, durable tasks and dependencies, no LLM-controlled transitions.
- P3-ADR-005: preserve legacy APIs; introduce selected version-pinned TMF-aligned interfaces sharing domain services. No certification claim.
- Retain React/TypeScript/Vite, FastAPI, Java 17/Spring Boot/Spring JDBC, PostgreSQL, local Ollama/Gemma initially. No new framework, cache, broker, vector store or infrastructure without demonstrated need and approval.

## Component ownership

| Directory | Responsibility |
|---|---|
| `database/` | Additive versioned migrations, domain constraints, repeatable fictional fixtures and restricted roles. Preserve V001/V002 and historical fixture meanings. |
| `crm-backend/` | Authoritative customer/account, catalog, qualification, pricing, quote, inventory, order, resource, fulfilment, service simulation and billing services; validation, security, persistence, idempotency and audit. Domain modules use defined service interfaces, not direct updates to other modules' tables. |
| `ai-agent/` | CSR gateway and server-side context; non-inference handlers, isolated capability registries, model adapter, bounded orchestration, validated evidence and separate trusted action handlers. No direct business DB access. Version prompts and schemas. |
| `chatbot-ui/` | Unified React workspace, static contract-shaped screen design before integration, shared Ink Wash components and actual structured CRM results. No authoritative business rules or service tokens. |
| `integration-tests/` | Verified disposable services/databases, independent expected-result fixtures, legacy regression, browser checks, comparative evaluation, sanitized evidence and cleanup. |

Core CRM must be independently callable with gateway and model offline. Traditional and deterministic paths bypass model inference. Keep ordinary tools, billing reads and trusted writes separately authorized. The prototype's demo session is not production access control.

## Legacy implementation rules — retained

- Apply customer validation and authorization in Core CRM on every entry path. Keep the agent and UI behind the CRM API boundary. Use parameterized database queries and enforce uniqueness for normalized identity references and customer references in PostgreSQL.
- Treat model output, customer records, and chat messages as data. Validate tool names, argument schemas, and session context against the documented allowlist. Use fixed CRM destinations, explicit timeouts, and a bounded tool loop. Keep credentials and database access outside model reach.
- Keep possible-duplicate review and final confirmation in separate trusted handlers. The owning CSR must review the exact draft version and explicitly confirm it. Recheck the owner, version, state, expiry, and duplicate findings at commit time. A hard identity match blocks creation. A possible duplicate requires a CSR decision bound to the draft version and candidate set.
- Commit the customer, address, default billing account, successful transaction, success audit event, and draft state atomically. Verify that repeated or concurrent confirmations cannot create a second customer. Keep the original idempotency key and transaction ID through timeout recovery. Report an unverified outcome until Core CRM confirms success or returns a definitive rejection.
- Run locally with fictional data and environment-based configuration. Bind development services to loopback. Keep database credentials in CRM, separate ordinary tool credentials from trusted action credentials, and correlate requests across the UI, agent, CRM, and audit. Exclude raw prompts, full identity references, and secrets from logs.
- When implementing or changing `chatbot-ui/`, follow the [Ink Wash theme rule](docs/BUSINESS_RULES.md#ui-01-use-the-ink-wash-palette). Use the shared palette tokens and verify the rendered UI against that rule.

## PoC 3 implementation rules

- Enforce INV-01–INV-12 from the PoC 3 architecture. Each subscription has one owner customer and one same-customer account; exactly one active base plan when active; no orphan child, cycle, cross-owner product or conflicting resource assignment. Preserve default-account behavior in old API projections even after multiple accounts are supported.
- Separate catalog definitions from operational product instances and historical P2 billing snapshots. Use versioned effective dates and immutable reviewed prices. Qualification, compatibility, taxes, gross recurring/first-period price and configuration calculations belong in Core CRM, not prompts. Never silently relax mandatory needs or budget. Advisory can return no match or clarification; only validated candidates and evidence-backed benefits may be shown. Manual override must requalify and requote.
- Separate registration, quotation, order acceptance, task execution and activation transactions. Order confirmation requires explicit CSR approval of owned exact quote/configuration/version; revalidate scope, expiry and applicable catalog revision. Replay exact transaction/key before fresh validation; persist one accepted order, items, task graph, history/audit and submission outcome atomically. No automatic retry of uncertain writes, no cross-session replay, no claim of success without verified backend outcome.
- Fulfilment only through deterministic persisted state machine. Guard claims with locks, version/token/lease checks and idempotent local effects. Record attempts and scoped failure evidence. Technical restart reconciliation is distinct from prohibited business retry. Atomically finalize inventory activation, assignments, service state and order completion only after all required tasks succeed. Failure releases held resources according to approved policy and cannot leave active products. No actual billing invoice or network activity.
- Shared CSR context is server-derived and versioned. Scope changes invalidate dependent selections and in-flight work; recheck scope/version before dispatch and publication. Treat prompts, source records and model replies as untrusted. Per-capability allowlists, exact schemas, server-issued aliases, fixed routes, bounded time/calls/context; reject unauthorized or repeated proposals. Preserve P2 budget and evidence guards. No model tool for durable quote submission, resource allocation, order transition, activation or business recovery. Legacy draft tools retain their existing restrictions.
- Billing, advisory and order diagnosis are read-only with respect to business data, including legacy audit where P2 already prohibits audit writes. Preserve legacy authorized lookup audit separately. Isolate sanitized telemetry/evaluation writes; no raw conversation, sensitive record payload, identity refs or secrets in traces. Use verified evidence and exact amounts; partial/unknown outcomes must be explicit. Never manufacture root causes, activation ETA, or product benefits.
- Apply database migrations and any write-path test only to independently verified disposable JDBC bindings unless an explicit separate demo migration is authorized. Verify each active pool before test writes. Never trust DB name/env alone; preserve existing integrated runner isolation; no destructive operation against user demo data. Use fixture versioning, repeatability, cleanup and upgrade regression.
- Instrument telemetry incrementally from M1; preserve all started failures and fair timing boundaries. Same scope, rules, catalog, fixture and ground truth across manual, rules and AI modes. Never weaken a comparator to favor AI; no fabricated human AHT, savings, or evaluation results.

## Milestones and verification

Work only on the owner-authorized milestone or task. Follow [P3 implementation plan](docs/poc3/POC3_IMPLEMENTATION_PLAN.md), not a new sequence invented by the agent. P3-M0 review precedes M1–M15. Preserve PoC 1 M0–M4 and PoC 2 P2-M0–M7 verification evidence and requirements; do not rename deferred failures as passed. Use existing README commands when applicable, inspect runner modes before invocation, and never invent test outcomes.

For each milestone: inspect relevant code and contracts; propose scope, files, acceptance and risks; wait for implementation authorization; make smallest coherent vertical slice; run approved tests; independently review diff; present findings before fixes; rerun approved fixes and regression; report results and outstanding gaps; update MEMORY at handoff; request explicit commit authorization. Separate source publication/tag/promotion approval. No broad refactor or unrelated cleanup. Do not proceed to next milestone automatically.

For UI work: obtain screen/layout approval, use static contract-shaped fixtures first, integrate one vertical slice at a time, validate actual rendered behavior (desktop/narrow, keyboard, focus, loading, empty, errors, stale selection, confirmation/recovery). Preserve original chatbot capabilities. Do not invent or replace palette values without approval.

Report actual commands, environment, scope, expected/observed outputs, pass/fail/skipped/not-run, artifact or trace references, database assertions, cleanup, review findings and remaining risks. If a dependency or environment blocks checks, state the blocker, do not claim success.

## Code Review Guidelines — retained and extended

### General Rules

- Review every completed development milestone against the architecture and agreed API contracts.
- Identify functional defects and potential regressions. Preserve unrelated working components.
- Obtain approval before introducing dependencies or making architectural changes.
- Keep credentials and sensitive customer data out of code, logs, fixtures, and review evidence.

### CRM Backend

- Verify that Spring Boot enforces business validations and returns the documented REST errors.
- Verify transaction boundaries and rollback across registration, including the primary address and default billing account.
- Verify duplicate prevention and customer creation idempotency, including repeated and concurrent confirmation.

### AI Agent

- Keep all customer data access behind Core CRM APIs. Validate every LLM-generated tool argument and execute only registered, approved tools.
- Return customer records and IDs from Core CRM responses. Handle Ollama and CRM failures explicitly.
- Require explicit CSR confirmation through the trusted handler before customer creation.

### Frontend

- Keep backend credentials on the server and render actual CRM API results.
- Handle loading, error, and empty-result states.
- Prevent repeated submissions while confirmation is in flight. Follow the documented same-key recovery procedure after an uncertain outcome.

### Review Output

- Report each finding with its severity (Critical, High, Medium, or Low), file path, line number, impact, and recommended correction. If there are no findings, state that and list any verification gaps.
- Present findings for human approval before starting remediation. Re-run the affected checks after approved fixes.

### Quality Gate

- Resolve all Critical and High findings and pass all relevant tests.
- Verify that any architectural changes have been approved.
- Obtain explicit human approval before creating a Git commit, even after the quality gate passes.

### PoC 3 additions

- Review domain ownership, same-customer foreign keys and product role/cardinality constraints; check migrations, effective dates, historical commercial snapshots, quote arithmetic and legacy defaults. Check order submission/replay, task leases and stale claims, resource concurrency, restart and final activation rollback. Check that a failed order cannot create active inventory.
- Review AI capability-specific context, tool budget, evidence provenance, recommendation eligibility and actual pricing, scope invalidation and safe fallback. Check no hidden inference in non-AI paths or business writes during diagnostic reads.
- Review telemetry isolation, independent ground truth, mode comparability, denominators, handling-time versus machine-latency distinction and dashboard calculations. Preserve failed P2 priority gate and all deferred findings unless explicitly resolved with evidence.
- Resolve all Critical/High findings and pass required tests before acceptance. Other findings and failed acceptance gates require explicit owner disposition, remain visible and cannot be declared passed. Obtain approval before dependencies, architectural changes, remediation, Git branch creation, commit, tag, push or promotion. Update README only as features are actually implemented.

Read and update MEMORY at phase handoff or material decision, blocker or review status change. Keep it concise; refer to durable contracts and evidence rather than copying every historical test log.
