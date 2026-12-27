# Agentic Telecom CRM — Project Vision

| Attribute | Value |
|---|---|
| Version | 2.0 |
| Date | 9 December 2026 |
| Project | AgenticCRMproto / ICBX |
| Status | Approved strategic direction; detailed PoC 3 contracts subject to P3-M0 approval |
| Intended location | `docs/PROJECT_VISION.md` |

## 1. Purpose
Build a vendor-independent telecom business orchestration layer on top of governed CRM/BSS capabilities. The objective is not to replace every CRM screen with a chatbot; it is to help CSRs understand customer needs, coordinate business operations and investigate problems with less effort and reliable outcomes. AI is optional, not an authority over business transactions.

## 2. Roadmap and evidence
| Stage | Question | Status |
|---|---|---|
| PoC 1 | Can an LLM safely interact with independent CRM APIs? | Accepted technical baseline, M0–M4 complete |
| PoC 2 | Can an agent adapt its investigation to evidence? | Functionality delivered and source published; adaptation gate unmet; formal release sign-off/tag pending |
| PoC 3 | Does AI add incremental business value compared with manual and deterministic assistance? | Scope and five architectural decisions approved; detailed design pending |
| Future | Can the solution operate securely and reliably at enterprise scale? | Outside PoC 3 |

### 2.1 PoC 1 baseline
React/TypeScript Ink Wash workspace, FastAPI, local Ollama `gemma4:e4b`, Java 17/Spring Boot/Spring JDBC and PostgreSQL. Customer search and individual registration use independent Core CRM APIs. Registration creates customer, primary address and default billing account atomically, with duplicate review, explicit version-bound confirmation, idempotency, audit and uncertain-outcome recovery. Six allowlisted tools and one validated call per chat turn remain the legacy customer behavior. M4 evidence records successful builds, integration, concurrency, rollback and browser checks. See [M4 verification](M4_VERIFICATION.md).

### 2.2 PoC 2 baseline and lessons
Read-only billing workspace supports consecutive finalized monthly INR bill comparisons, usage/discount/subscription/order evidence and latest finalized bill lookup. Fifteen synthetic fixture scenarios; separate billing reader role and service token; scoped references and exact signed monetary reconciliation. Partial and inconclusive results are valid when evidence is incomplete.

The formal P2-M6 panel recorded 30/30 correct outcomes per method, including ten expected partials per method, 110 total CRM reads and 50 follow-ups each. Gemma made 50 model calls versus zero for rules. Median/p95 billing processing latency was 1,845/5,622 ms for Gemma and 10/21 ms for rules. These measurements start after customer preselection; they are not CSR handling time. P2-M7 repeated 30/30 per method, with p50/p95 1,841/5,767 ms versus 10/16 ms. Three adaptation contrasts passed 5/5 each; largest-contributor-first failed 0/5 against 4/5, although all ten priority trials reconciled INR 120.00. The gate remains open.

The 9 December release summary records published source on `poc2-development` at `ceeaf888eb0dcd451b43937e1a23b3eb8aabbd4c`. Latest bill lookup was added after the formal M7 evaluation; follow-up checks passed, but the formal 30-trial panel was not rerun on that final source. Source publication is not release acceptance. Verify the checkout before branching.

Sources: [P2-M6](poc2/P2_M6_VERIFICATION.md), [P2-M7](poc2/P2_M7_VERIFICATION.md), [release summary](poc2/POC2_RELEASE_SUMMARY.md).

## 3. Target business experience
| Mode | Best fit |
|---|---|
| Traditional | Predictable operations, manual search, record browsing and configuration |
| Deterministic | Known conditional workflows, matching, diagnosis and exact calculations |
| Agentic | Conversational needs, variable objectives, clarification and evidence-driven investigations |

All modes use the same business services, permissions, catalog and fixtures. The CSR can move between modes with server-validated context. Core CRM remains independently callable with FastAPI and Ollama offline. Traditional workspace and rules paths require the gateway but not model inference.

## 4. PoC 3 scope
Customer registration precedes subscription creation. A customer can own multiple billing accounts and subscriptions. Subscription is a parent product instance in common product inventory; one active base rate plan and zero or more add-on products belong to that subscription. Catalog definitions remain independent. Product order approval and successful simulated fulfilment precede activation.

Three comparative business workflows:
- Sales: subscription needs assessment, relevant clarification, eligible rate plan/add-on recommendations, reasons and alternatives, deterministic qualification and quote.
- Care: latest bill enquiry, financial evidence investigation, targeted objectives and explicit uncertainty.
- Fulfilment: order capture and status, read-only AI diagnosis of blocked/failed tasks, evidence-backed customer impact and suggested next steps.

Mandatory traditional/hybrid workspace, catalog, operational inventory, customer orders and business evaluation. Limited synthetic SIM/MSISDN reservation, service inventory, order decomposition, billing setup and provisioning. No real network/charging/invoicing/payment, trouble ticket creation, in-flight amendment, automatic recovery, production infrastructure or predictive ML. Postal-code update annexure P2-R11 stays deferred.

## 5. Approved architecture direction
Five ADRs: Spring Boot modular monolith; common parent/child product inventory; single AI orchestrator with domain capabilities; database-backed deterministic fulfilment; backward-compatible APIs plus selected TMF-aligned interfaces. SID/eTOM/ODA alignment is conceptual and selected-contract based, not certification. See [architecture decisions](poc3/POC3_ARCHITECTURE_DECISIONS.md).

```mermaid
flowchart TD
 UI[Unified CSR workspace] --> GW[FastAPI gateway]
 GW --> N[Traditional and deterministic handlers]
 GW --> A[Bounded domain AI capabilities]
 A <--> L[Ollama]
 N --> C[Spring Boot business modules]
 A --> C
 C --> DB[(PostgreSQL)]
 C --> F[Persistent fulfilment executor]
 F --> DB
 UI -.-> E[Evaluation and telemetry]
 GW -.-> E
 C -.-> E
```

## 6. Architectural principles
1. Business data and rules remain in Core CRM; inference is replaceable.
2. Model output and retrieved content are untrusted; validate scope, schema, evidence and budgets outside inference.
3. Separate trusted confirmation from model tools. Preserve version checks, audit, idempotency and recovery.
4. Use exact monetary arithmetic, effective commercial versions and deterministic eligibility.
5. Never activate a subscription until mandatory fulfilment succeeds.
6. Keep historical billing evidence distinct from operational product/order records.
7. Preserve legacy API semantics and migrations; test additive evolution on verified disposable databases.
8. Keep local synthetic data, service credentials outside the repository and logs sanitized.
9. Preserve Ink Wash and build UI in approved vertical slices.
10. No new framework or deployment infrastructure without justification and approval.

## 7. Business feasibility
Compare the three modes fairly on identical tasks and information. Measure correctness, suitability, evidence, handling time including clarification/wait/corrections, navigation, reliability and cost. Repeated model runs are not independent human trials. FCR and training burden require appropriate human/pilot evidence. Released capacity is not automatically cash savings. Report negative or inconclusive results, including where rules outperform AI.

## 8. Governance and open findings
Carry forward seven findings: first-lookup priority, comparison revision consistency, standalone smoke DB targeting, lost-session workspace lock, Chrome cleanup race, default account notice, decoded NUL validation. None is closed by this document. See [release summary](poc2/POC2_RELEASE_SUMMARY.md). Preserve existing human approval requirements for remediation, dependencies, commits, tags and publication. M0 must approve disposition and detailed contracts before implementation.

## 9. Development roadmap
P3-M0 design; M1–M3 CRM foundation; M4–M7 catalog, qualification, inventory and advisor; M8–M11 order, resources, fulfilment and fallout; M12–M14 billing, evaluation and dashboard; M15 regression/human trials/closure. See [requirements](poc3/POC3_REQUIREMENTS.md) and [architecture](poc3/POC3_ARCHITECTURE.md). Detailed milestone plan remains a separate deliverable.

## 10. Handoff
This replaces vision v1.0, not existing `AGENTS.md`, `MEMORY.md` or contracts. Update those files after approval of the detailed design package. If documents conflict, stop and surface the conflict. No source changes, branch creation or release action authorized by this document alone. Evidence is drawn from supplied project records, not independently executed tests or inspected source.
