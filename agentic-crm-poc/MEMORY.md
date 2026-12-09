# Project Memory — PoC 3 handoff

**Handoff date:** 10 December 2026  
**Current milestone:** P3-M0 — not started; review/design approval pending.  
**Authority:** Current explicit owner decisions, approved project contracts and AGENTS.md govern. This handoff does not authorize implementation, remediation or Git writes.

## Current project state

- PoC 1 technical feasibility accepted by owner: M0–M4 complete. Customer search, individual registration, primary address and default billing account, duplicate review, explicit trusted confirmation, atomic creation and original-session same-key recovery. [M4 evidence](docs/M4_VERIFICATION.md), [release summary](docs/POC1_RELEASE_SUMMARY.md). P2-M7 reports local `poc-v1.0.0` tag at `c4b8d66a3f0e5ec069523b7b0bd70bbc5bba25bf`; verify actual Git state. This is historical evidence, not a new run.
- PoC 2 billing feasibility functionality delivered: synthetic INR billing fixtures, latest finalized bill, scoped bill-increase comparison, adaptive evidence reads, exact signed reconciliation, safe partial/inconclusive results and read-only enforcement. P2-M0–M7 implementation/review completed; adaptation gate remains failed and seven findings remain open. Owner authorized commit/push on 9 December 2026. Reported source `poc2-development` at `ceeaf888eb0dcd451b43937e1a23b3eb8aabbd4c`. Formal release approval, release tag and promotion remain separate and pending per [PoC 2 release summary](docs/poc2/POC2_RELEASE_SUMMARY.md). Do not assume current checkout is that revision or clean.
- PoC 3 scope and five ADRs approved by owner. All sixteen handoff documents prepared: updated project vision; twelve preceding PoC 3 design documents and implementation plan under `docs/poc3/`; root AGENTS and MEMORY. Detailed designs remain M0 review candidates; no PoC 3 source changes, migrations, tests, branch or release performed in this handoff. Install/review documents before starting Codex. README updated later only for verified implemented changes.

## PoC 3 approved decisions

| ID | Decision |
|---|---|
| P3-ADR-001 | Existing Spring Boot modular monolith with logical business domains. |
| P3-ADR-002 | Common product inventory: parent subscription, base rate plan and associated child products; no duplicate authoritative subscription entity. |
| P3-ADR-003 | One logical AI orchestrator with domain-specific capabilities; retain safe existing handlers. |
| P3-ADR-004 | Persistent database-backed deterministic fulfilment state machine. |
| P3-ADR-005 | Preserve existing APIs; introduce selected TM Forum-aligned interfaces on same domain services. |

Customer is top-level owner; zero/multiple billing accounts and subscriptions; each subscription has one same-customer account; one active base plan per active subscription; products assigned at subscription level. Customer registration precedes advisory/subscription ordering. Existing registration creates default billing account, not subscription. AI assists needs assessment, rate plan/product recommendations, billing investigation and order fallout diagnosis. Explicit CSR approval for order submission; activate product inventory only after successful simulated fulfilment. Retain existing Ink Wash theme and stack. [Architecture](docs/poc3/POC3_ARCHITECTURE.md), [ADRs](docs/poc3/POC3_ARCHITECTURE_DECISIONS.md).

Mandatory scope: traditional and hybrid CRM, Customer 360, multiple accounts/subscriptions, catalog/qualification/configuration/quote, advisory, new-subscription orders/status, deterministic fulfilment, minimal synthetic SIM/MSISDN and synthetic service/billing setup, read-only order fallout, extended billing, comparative evaluation. No real provisioning, charging, invoices, payments, KYC, submitted-order amendment/cancellation/business retry, trouble tickets, autonomous recovery or enterprise infrastructure. P2-R11 postal-code update/P2-T20 remains deferred.

## Last known verification evidence (not rerun)

- P2-M1 mock model gate: core panel 30/30, three original contrasts 5/5 each, same-tool priority 0/5. Approved numeric-priority prompt rerun 28/30, priority 0/5, roaming-versus-discount 3/5 due to timeouts. Owner authorized proceeding with failed priority gate open on 1 December 2026. [Implementation plan](docs/poc2/POC2_IMPLEMENTATION_PLAN.md#p2-m1-evaluation-result).
- P2-M2/M3: 15 synthetic fixtures, V002 and read-role restrictions verified on disposable PostgreSQL; standalone billing API 96 checks at that baseline. P2-M4: 48 agent tests, 31 scripted HTTP checks, four live investigations passed. P2-M5: Chrome workspace, evidence links, keyboard/focus, 390 px layout and registration recovery. Actual multiple-account selection was mocked because old schema allowed one account per customer. [P2 plan](docs/poc2/POC2_IMPLEMENTATION_PLAN.md).
- P2-M6: both rules and Gemma 30/30 core trials, ten expected partials per method, 110 total CRM reads / 50 follow-up reads each, zero versus 50 model calls. Rules p50/p95 10/21 ms; Gemma 1,845/5,622 ms (timed after context selection). Three adaptation contrasts 5/5; same-tool priority 0/5 versus required 4/5. All ten priority trials still reconciled INR 120.00 exactly with zero residual. No demonstrated correctness/read-count advantage over rules. [P2-M6](docs/poc2/P2_M6_VERIFICATION.md).
- P2-M7 fresh panels: both 30/30, same follow-up sequence/count; rules p50/p95 10/16 ms, Gemma 1,841/5,767 ms; repeated priority 0/5; complete PoC1 regression and functional safeguards passed on rebuilt earlier working tree. No independent reproduction in this handoff. [P2-M7](docs/poc2/P2_M7_VERIFICATION.md).
- After M7, latest-bill P2-R10/T19 added and verified (single finalized invoice sufficient, drafts ignored, no finalized bill reported explicitly). Follow-up reported 55 agent tests, 117 standalone billing API checks, 31 scripted intake checks, four live bill-increase cases, Chrome, full M4 regression. Pre-commit 55 agent tests, five evaluator tests, TS/Vite build and Maven passed. Formal 30-trial panel not rerun after latest-bill feature. [Release](docs/poc2/POC2_RELEASE_SUMMARY.md), [follow-up](docs/poc2/POC2_IMPLEMENTATION_PLAN.md#follow-up-functionality).

## Open findings — owner disposition required

| ID | Severity | Open finding / proposed treatment |
|---|---|---|
| LEG-01 | Failed acceptance gate | First-lookup priority 0/5 vs 4/5; retain failure; revisit model objective selection and report separately. |
| LEG-02 | Medium | In-place invoice correction can retain ID and mix comparison evidence; revision/fingerprint protection before affected billing evaluation. |
| LEG-03 | Medium | Standalone smoke scripts may target mismatched HTTP/SQL DB; integrated runner verifies bindings. Require verified disposable target before write tests; fix only if approved. |
| LEG-04 | Medium | Pending confirmation after original-session loss may lock workspace; safe handoff design M3, no foreign-session replay. |
| LEG-05 | Low | Chrome temporary-profile cleanup ENOTEMPTY race; bounded cleanup retry proposal. |
| LEG-06 | Low | Registration review lacks default account creation notice; proposed M2 correction. |
| LEG-07 | Low | Decoded NUL in legacy direct customer search reaches PostgreSQL and can produce 500; proposed M1 boundary validation. |

Source [P2 release findings](docs/poc2/POC2_RELEASE_SUMMARY.md), [P2-M7](docs/poc2/P2_M7_VERIFICATION.md). Tracking IDs are proposed labels. All remain open; no source remediation approved by this file. Critical/High quality gate unchanged. Failed priority gate may be explicitly deferred but never labeled passed without passing evidence.

## Runtime and operational notes

Last reported local environment: JDK 17 (Maven may default to JDK 26; use documented JAVA_HOME), Spring Boot 4.2.0/Spring JDBC, PostgreSQL 17.12, Homebrew Python 3.14.6 virtual environment, FastAPI/Uvicorn, Node 24.16.0/npm 12.2.3, Vite/React/TypeScript, Ollama 0.32.5 with `gemma4:e4b`. Ports UI 3000, gateway 8000, CRM 8080, PostgreSQL 5432, Ollama 11434; all loopback. Verify rather than assume installed versions. Existing database `agentic_crm_poc`; dedicated app and billing reader credentials in external configuration; do not copy secrets. `README.md` owns actual startup/test commands. Previous local billing startup failure was missing billing token in CRM and FastAPI processes; temporary launch jobs `local.agentic-crm-poc.billing-core` and `local.agentic-crm-poc.billing-agent` were used to restore demo. Verify current process environment and health rather than assume jobs are active. Original session owns pending registration recovery, exact version/key/transaction persisted by UI; no automatic write retry.

Use integrated `integration-tests/run-m4.mjs` and documented P2 modes when authorized. Independently verify each actual JDBC pool against disposable databases before any test write; do not trust names or variables alone. Preserve old audit behavior for authorized customer lookup and read-only billing path (including no audit writes). New advisory and diagnosis cannot mutate business records; telemetry isolated. Do not alter V001/V002 or reinterpret historical billing snapshots as operational product inventory.

## Pending P3-M0 decisions

- Verify checkout and source baseline; review formal P2 sign-off/tag disposition and proposed `poc3-development` branch. Explicit approval before branch/commit/tag/push.
- Review all specs and current source/contracts; reconcile quote migration sequencing (M5 quote persistence before M8 order), legacy default account semantics, family group pricing, standalone quote revocation/version binding, physical constraints, TMF versions/state mapping, operational leases/expiry and budgets. Proposed thresholds, catalog fixture and configuration defaults not yet frozen.
- Approve evaluation manifest/criteria: proposed 50 cases × 5 repetitions × 2 automated modes = 500 trials; traditional human pilot separate. No assumption that AI beats rules; distinguish machine latency from human handling time, record failures and unknowns. Safety and traceability gates and exact numerical targets reviewed M0.
- Agree treatment/disposition of all seven findings; confirm fixture/test isolation and UI tokens. Existing PoC1/2 contracts and evidence retained.

## Next action — new Codex session

Start P3-M0 only. Read [implementation plan](docs/poc3/POC3_IMPLEMENTATION_PLAN.md), [vision](docs/PROJECT_VISION.md), AGENTS, all docs/poc3 specifications and relevant legacy contracts. Inspect repo/Git state read-only. Report actual baseline, module/schema/API inventory, contradictions, gaps, risks, seven finding dispositions and decision register. Propose review and verification plan for owner approval. Do not edit application source, execute write tests, install dependencies, migrate, remediate or perform Git writes before explicit authorization. No M1–M15 work until M0 exit and relevant milestone approved.

Planned phases: M0 baseline; M1–M3 accounts/traditional/hybrid; M4–M7 catalog/quote/inventory/advisor; M8–M11 orders/resources/fulfilment/diagnosis; M12–M14 billing/evaluation/dashboard; M15 human trials, regression and closure. All PoC3 milestones remain not started. See plan for dependencies and exit evidence.

## Handoff maintenance

This is a condensed successor to the supplied 9 December MEMORY(2).md. Detailed earlier progress remains in PoC1/2 verification reports, implementation plans and prior Git history; retain a copy of the original memory outside the active file or in existing version history before replacement. Do not maintain two competing active MEMORY files. On every milestone handoff update actual state, evidence, open findings, decisions, pending approvals and next action. Never claim checks were executed when only design documents were prepared. Keep secrets and customer details out of memory.
