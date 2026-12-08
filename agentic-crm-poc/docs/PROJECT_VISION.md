# Agentic Telecom CRM — Project Vision

| Attribute | Value |
|---|---|
| Version | 1.0 |
| Date | 29 November 2026 |
| Project | AgenticCRMproto |
| Status | Strategic baseline for review; PoC 1 accepted by project owner |
| Intended location | `docs/PROJECT_VISION.md` |
| Audience | Project owner, architects, developers and Codex |

## 1. Purpose and product vision

Build an intelligent, vendor-independent telecom business orchestration layer that can work with existing CRM and BSS/OSS capabilities through governed business APIs. The goal is not to replace every CRM screen with a chatbot. It is to help customer service representatives (CSRs) achieve business objectives that otherwise require navigation, interpretation and coordination across multiple systems.

The project progresses through three distinct proofs of concept: technical feasibility, agentic feasibility and business feasibility. Success in one phase does not imply success in the next.

This document captures strategic intent and decisions from the architecture discussions. It is not an executable specification or authorization to implement future features. Approved architecture, requirements, business rules, API contracts and `AGENTS.md` govern implementation. Raise contradictions with the project owner rather than silently changing an existing contract.

## 2. Why AI belongs in CRM — and where it does not

A conventional customer-ID lookup is already efficient: a CSR enters an ID, the UI calls a business API and displays results. Adding model inference introduces latency, cost, uncertainty and another failure point. Natural language alone is not sufficient justification for an agentic architecture.

| Interaction pattern | Best fit | Example |
|---|---|---|
| Traditional CRM | Predictable, repetitive operations | Search by ID, view invoice, make payment |
| Deterministic workflow automation | Known sequences and mandatory controls | SIM replacement, order fulfilment |
| AI-assisted CRM | Language interpretation and contextual assistance | Ambiguous customer search, registration draft preparation |
| Agentic CRM | Variable, objective-driven investigation | Explain bill increases, diagnose failed orders |

The intended evolution is from operation-driven interaction (the CSR selects each operation) to objective-driven assistance (the CSR specifies an objective and the agent selects relevant permitted capabilities, evaluates results and adapts). Business execution remains deterministic wherever business rules, financial calculations or transaction integrity require it.

Potential benefits include lower average handling time (AHT), higher first contact resolution (FCR), lower CSR training burden, reduced navigation and better cross-system diagnosis. These are hypotheses, not demonstrated savings.

## 3. Target hybrid experience

The long-term CSR workspace should support conventional screens and an optional AI assistant. Routine operations bypass inference. Complex requests may use agentic orchestration. Both consume the same governed business capabilities. Authorized workspace context (selected customer, account or order) may be shared with the assistant without requiring the CSR to repeat it.

```mermaid
flowchart TD
    CSR[Unified CSR workspace] --> GUI[Traditional guided screens]
    CSR --> AI[AI assistant]
    AI --> ORCH[Agent orchestrator]
    ORCH <--> LLM[LLM inference]
    ORCH --> TOOLS[Approved tool executor]
    GUI --> API[Common governed business APIs]
    TOOLS --> API
    API --> CRM[Customer management]
    API --> BILL[Billing]
    API --> ORD[Order management]
    API --> INV[Product and resource inventory]
    API --> TT[Trouble ticket management]
```

This is a future logical architecture, not the current deployment. PoC 1 has a chatbot UI and independently callable Core CRM APIs; it does not implement a separate guided-screen workspace or external BSS/OSS integrations.

## 4. Three-PoC roadmap

| Phase | Question | Status |
|---|---|---|
| PoC 1 — Technical feasibility | Can a local LLM interpret CSR requests and interact safely with an independent CRM through APIs? | Completed and accepted by project owner |
| PoC 2 — Agentic feasibility | Can the agent choose different investigation paths based on intermediate business evidence? | Design phase; scope and contracts require approval |
| PoC 3 — Business feasibility | Does agentic assistance outperform traditional screens and deterministic automation on meaningful business measures? | Future; not authorized for implementation |

### 4.1 PoC 1 — Accepted baseline

The initial objective was to prove end-to-end data flow, not autonomous orchestration or business ROI. Implemented workflows are customer search and individual registration with explicit CSR confirmation, primary address and automatically created default billing account. All data is synthetic.

The documented implementation consists of React/TypeScript (Ink Wash workspace), Python/FastAPI, local Ollama with `gemma4:e4b`, Java 17/Spring Boot with Spring JDBC, and PostgreSQL. The agent uses six allowlisted tools, one validated tool call per turn, isolated in-memory session context, and separate trusted action handlers. CRM owns validation, duplicate resolution, draft state, persistence and audit. Customer registration atomically commits the customer, primary address, default account, transaction, success audit and draft state.

```mermaid
flowchart LR
    UI[React CSR workspace] --> A[FastAPI agent]
    A <--> O[Ollama / Gemma 4 E4B]
    A --> T[Validated tool executor]
    UI --> H[Trusted action handler in FastAPI]
    T --> C[Spring Boot Core CRM]
    H --> C
    C --> D[(PostgreSQL)]
```

Trusted actions do not depend on LLM approval or inference. Core CRM is independently callable with the agent and Ollama offline. The automatic default account is a PoC-specific business rule, not a universal telecom customer-account cardinality decision.

**Verification evidence:** `docs/M4_VERIFICATION.md` records completion on 29 November 2026, successful builds, 12 agent unit tests, standalone CRM suites, live Gemma workflows, Chrome checks, concurrency and rollback tests, session isolation, lost-response recovery and correlation IDs. One observed chatbot search took 1,034 ms; these local observations are not production performance benchmarks. The M4 runner used fresh disposable databases and verified the JDBC binding before writes. No new Critical or High review findings were reported. The project owner's acceptance is recorded in the architecture discussion; this document does not independently reproduce tests or certify the source code.

**Open exceptions carried forward:**

- Smoke-test database isolation: M4 runner mitigation exists; standalone entry-point risk remains deferred.
- Workspace access after loss of the session owning a pending confirmation.
- Billing account disclosure before confirmation.
- NUL character validation for customer search.

Do not mark these findings resolved. Reassess their impact on PoC 2, especially account disclosure and test isolation, before relevant implementation. Obtain approval before remediation. Git commit/tag status must be checked in the repository; do not assume a release tag exists.

### 4.2 PoC 2 — Proposed agentic feasibility

The proposed first use case is **customer billing discrepancy investigation**, initially read-only. It has been recommended in architecture discussions; detailed scope, fixtures, tool schemas and acceptance thresholds are not yet approved.

Example objective: “Find Priya Sen and explain why her current bill is higher than her previous bill. Check relevant usage charges, product changes and expired discounts.”

Potential capabilities include customer identification, billing account selection, current and previous invoice retrieval, charge comparison, product subscriptions, order history, chargeable usage and applied discounts. Simulate these domains in the existing Core CRM and PostgreSQL rather than introducing real external systems. Reuse the existing UI and agent service.

The agent should select tools based on evidence rather than execute an invariant checklist. For instance, a roaming charge may lead to usage investigation, an expired credit to discount history, and a recurring charge change to subscription and order history. These are illustrative branches, not prescribed fixed sequences. Cases with ambiguous customers or accounts, no discrepancy, missing evidence and downstream failure must also be supported. Ask for clarification or report an inconclusive result when warranted.

```mermaid
flowchart TD
    O[CSR objective] --> I[Resolve authorized customer and account]
    I --> P[Choose next permitted action]
    P --> V[Validate and execute read-only tool]
    V --> E[Record structured evidence]
    E --> Q{Sufficient evidence?}
    Q -->|Yes| R[Return grounded explanation]
    Q -->|No, budget remains| P
    Q -->|Missing data, failure or budget exhausted| S[Clarify or return partial result]
```

The investigation loop must be bounded by explicit tool-call, time and context limits. The agent should not fabricate amounts, causes, IDs or evidence. Monetary comparisons and reconciliation should be implemented using deterministic decimal arithmetic and consistent currency and billing periods. Evidence must be scoped to the selected customer/account, with source references and traceable tool outcomes. A narrative explanation must distinguish confirmed causes from hypotheses and unavailable evidence.

Proposed success criteria (to be quantified in PoC 2 requirements):

- Demonstrate genuinely different tool sequences across scenarios as intermediate API results change.
- Produce correct, evidence-backed explanations; reconcile bill differences or disclose unexplained amounts.
- Stop safely when evidence is insufficient, tool limits are reached or dependencies fail.
- Prevent cross-session/customer data access and all investigation-triggered writes.
- Preserve all verified PoC 1 search and registration behaviour, including trusted confirmation and recovery.
- Capture repeatable model and tool traces and compare against a deterministic reference workflow to establish whether adaptation is actually useful.

Retain Gemma 4 E4B initially. Run an early experiment with mock tool responses to assess sequential tool selection and evidence interpretation before expanding the backend. PoC 1 success is not proof of multi-step model reliability. Model substitution, if needed, should be an approved change behind the existing adapter boundary.

### 4.3 PoC 3 — Future business feasibility

Evaluate agentic assistance against both conventional CRM and a well-designed deterministic investigation workflow using comparable scenarios and data. Measure task completion and accuracy, handling time (including corrections and waiting), first contact resolution where meaningful, navigation effort, CSR training burden, inference and infrastructure costs, and error/escalation rates. Compare distributions and failure cases, not only successful demonstrations. Establish thresholds and a representative evaluation design before claiming improvements. Released CSR capacity is not automatically a cash saving.

Production rollout, real customer data, formal eTOM certification and enterprise-scale capacity/security assessments are outside the current approved prototype scope.

## 5. Architectural principles to preserve

1. Core CRM remains independent of the model, agent and UI. Business APIs are reusable by conventional clients.
2. LLMs interpret, select and explain; deterministic services validate, calculate, authorize and persist.
3. The LLM has no direct database access, secrets or arbitrary network execution. Only approved, schema-validated tools may execute against fixed destinations.
4. Customer and account context, permissions, session isolation, audit and explicit CSR confirmation are enforced outside the model. Keep trusted action credentials separate from ordinary tool credentials.
5. Preserve transaction idempotency, version-bound review, duplicate checks and atomic registration. Never relax PoC 1 safeguards to simplify PoC 2.
6. Treat user messages, model output and retrieved records as untrusted data. Bound retries and tool loops; report uncertain outcomes honestly.
7. Prefer simple local deployment and synthetic data. No RAG, vector database, fine-tuning, multi-agent framework or new infrastructure by default; introduce only when justified and approved.
8. Maintain eTOM-aligned process boundaries and TM Forum API awareness. Alignment is not certification or a claim of full API conformance.
9. Keep the model replaceable. Prompts, tool contracts and business knowledge are versioned outside model weights.
10. Preserve the existing Ink Wash workspace and documented UI rules when extending the interface, unless the owner approves changes.

## 6. Proposed PoC 2 planning sequence

| Milestone | Purpose |
|---|---|
| P2-M0 | Approve requirements, architecture, data model, APIs and evaluation plan |
| P2-M1 | Standalone model experiment with mock tool results |
| P2-M2 | Add versioned database migrations and consistent synthetic billing fixtures |
| P2-M3 | Implement and test independent read-only business APIs |
| P2-M4 | Implement bounded adaptive investigation orchestration |
| P2-M5 | Extend CSR workspace with evidence and investigation results |
| P2-M6 | Evaluate adaptive behaviour across scenarios and a deterministic comparator |
| P2-M7 | Full PoC 1 regression, PoC 2 verification and approved release baseline |

These milestone names and sequencing are proposed, subject to project owner approval. Do not start implementation solely on the basis of this vision document.

## 7. Codex handoff and development governance

Keep one authoritative root `AGENTS.md` and the existing `MEMORY.md` handoff. Do not replace them with this document. Preserve the accepted PoC 1 contracts, verification evidence and source baseline. Confirm Git status and obtain explicit approval before committing, tagging or creating the next development branch as appropriate.

Proposed design documents under `docs/poc2/`:

- `POC2_REQUIREMENTS.md`
- `POC2_ARCHITECTURE.md`
- `POC2_DATA_MODEL.md`
- `POC2_API_CONTRACTS.md`
- `POC2_TEST_SCENARIOS.md`
- `POC2_IMPLEMENTATION_PLAN.md`

Add a reference to `docs/PROJECT_VISION.md` in the existing `AGENTS.md` only after approval. Update `MEMORY.md` with the accepted baseline and the current approved milestone. Do not imply that the proposed documents already exist.

Before coding, Codex should read the existing project contracts and verification evidence, inspect the repository state, identify conflicts and reuse opportunities, reassess deferred findings, and propose the current milestone plan. Follow the existing review and approval gates. Tests must use verified disposable databases when they can mutate data. Report actual commands, outcomes and unverified checks. Review changes independently and obtain approval before remediation and Git commits.

## 8. Sources and decision status

This vision consolidates the project owner's acceptance of PoC 1 and the architecture discussions on traditional CRM versus AI-assisted and agentic CRM. Implementation facts are grounded in the supplied `AGENTS.md`, `MEMORY.md`, `README.md` and `M4_VERIFICATION.md` snapshots. Those snapshots are not a substitute for inspecting the latest repository. PoC 2 use case, milestones, detailed capabilities and evaluation criteria remain proposals. No production ROI, formal certification or independent source-code verification is claimed.
