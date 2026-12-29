# PoC 3 — Intelligent Telecom CRM: Architecture Baseline

| Attribute | Value |
|---|---|
| Version | 1.0 |
| Date | 9 December 2026 |
| Status | Approved architectural direction; detailed implementation contracts pending P3-M0 |
| Repository target | `docs/poc3/POC3_ARCHITECTURE.md` |
| Governing decisions | [P3-ADR-001–005](POC3_ARCHITECTURE_DECISIONS.md) |

## 1. Context and scope
The project progresses from safe API interaction (PoC 1) to adaptive billing investigation (PoC 2) to comparative business feasibility (PoC 3). PoC 3 adds traditional/hybrid CSR workspace, multiple billing accounts, common operational product inventory, subscription advisory, commercial catalog/qualification/quote, product ordering, limited synthetic fulfilment and order fallout diagnosis. Billing investigation and its deterministic comparator are retained and extended. See [vision](../PROJECT_VISION.md) and [requirements](POC3_REQUIREMENTS.md).

Approved exclusions: real network/charging/billing generation/payments, in-flight order amendments, cancellation and business recovery actions, trouble ticket creation, predictive ML and production deployment. No P2-R11 annexure implementation. All customer and commercial data fictional.

## 2. Logical solution architecture
```mermaid
flowchart TD
 subgraph UI[React and TypeScript unified CSR workspace]
  U[Customer 360 / Accounts / Subscriptions / Catalog / Orders / Billing / Resources / Analytics]
  T[Traditional screens]
  R[Deterministic assistance]
  A[Contextual AI assistant]
  U --> T & R & A
 end
 subgraph APP[FastAPI application and intelligence layer]
  G[CSR gateway and validated context]
  N[Non-inference handlers and trusted actions]
  O[Single bounded orchestrator and capability router]
  CA[Customer assistant]
  PA[Subscription product advisor]
  BI[Billing investigator]
  OI[Order investigator]
  X[Tool allowlists, scope, budgets and evidence validation]
  G --> N & O
  O --> CA & PA & BI & OI
  CA & PA & BI & OI --> X
 end
 T & R & A --> G
 X <--> L[Ollama / Gemma]
 subgraph CORE[Spring Boot modular monolith]
  API[Legacy and selected TMF-aligned REST interfaces]
  C[Customer and account]
  P[Catalog / qualification / configuration / quote]
  I[Product inventory]
  Q[Product order]
  F[Persistent deterministic fulfilment]
  S[Synthetic resources / services / billing setup]
  B[Historical billing evidence]
  API --> C & P & I & Q & B
  Q --> F
  F --> S & I
 end
 N --> API
 X --> API
 API --> DB[(PostgreSQL business data via domain services and JDBC)]
 F --> DB
 U -.-> E[Evaluation and observability]
 G -.-> E
 API -.-> E
 E --> ED[(Isolated evaluation storage)]
 E --> U
```
The API-to-DB arrow denotes domain services/repositories, never direct controller SQL. All three modes share business services. Core CRM works with agent and model offline; UI traditional/rules paths require FastAPI gateway but not Ollama. No direct browser credentials or model database access. Evaluation does not control business operations.

## 3. Deployment and runtime
```mermaid
flowchart LR
 B[Browser] --> V[React / Vite :3000]
 V -->|Same origin proxy| A[FastAPI :8000]
 A -->|Approved inference| L[Ollama :11434]
 A -->|Server-side REST credentials| C[Spring Boot :8080]
 C -->|JDBC| P[(PostgreSQL :5432)]
 E[On-demand evaluation runner] --> A
 E --> C
 E --> P
```
All services bind to loopback in local development. Evaluation DB access is restricted to isolated schema or verified disposable test databases; runner is not a model tool. Existing README records Java 17, Spring Boot/Spring JDBC, Python/FastAPI, React/TypeScript/Vite, PostgreSQL 17, Node test runners and Ollama `gemma4:e4b`. Retain existing supported runtimes and configuration, verify actual versions at M0. No new deployment service, Redis, Kafka, vector store, external workflow engine, multi-agent framework or Kubernetes by default.

## 4. Core CRM modular architecture

**Implemented module-boundary corrections, 28 December 2026 (owner-authorized):** Evaluation REST routing/authentication delegates to `EvaluationService`; `EvaluationFilter` validates SQL-free criteria and `EvaluationRepository` owns reporting SQL. `EvaluationDatabase` retains its separate restricted read-only repeatable-read connection, timeout and permission checks. Each logical report remains inside one read snapshot; reporting calculations and export limits belong to the service. No analytics JDBC callback or SQL resides in the controller.

`FulfillmentFlow` owns order/task orchestration, claims, leases, failure decisions, status history/audit and the outer transaction. It calls domain operations on existing `ResourceInventory` (task reservations, validity, stable hold locks, assignment and failure release), `SyntheticBillingSetup` (profile staging/activation/failure), `SyntheticServiceSetup` (service staging/activation/failure, billing checks through its owner) and `ProductInventoryActivation` (parent/child products, agreed prices and family groups). `SubscriptionInventory` remains the read projection over that same authoritative inventory. `FulfillmentOrder` carries internal scope read under the order lock; it is not a browser/model contract. New task-level domain methods use Spring `MANDATORY` propagation: they join the coordinator transaction and reject independent invocation. Order/task locks, stable resource lock order, per-line assignment → billing activation → service activation, and final order completion remain in one transaction. Failure cleanup delegates through the same domain owners. Cross-domain validated snapshot reads remain permitted; mutations are confined to their owner. No package move, new deployment, schema/API change or new dependency was required. [Verification and finding dispositions](P3_MODULE_BOUNDARY_VERIFICATION.md).

| Module | Responsibility | Dependencies / boundaries |
|---|---|---|
| Customer | Existing search, identity, registration draft and atomic confirmation | Preserve legacy rules and audit |
| Account | Multiple billing accounts, default selection and ownership | Customer; no cross-customer assignment |
| Catalog | Specifications, offerings, rate plans, add-ons and effective prices | Independent commercial definitions |
| Qualification | Eligibility and compatibility | Catalog, permitted account/customer facts |
| Quote | Exact commercial configuration and price snapshots | Catalog and qualification |
| Product inventory | Parent subscriptions, child plans/products and lifecycle | Catalog references, account ownership |
| Product order | Draft, reviewed quote, confirmation, status and recovery | Quote, customer/account and task initialization |
| Fulfilment | Persistent task dependencies, execution and fallout | Calls resource/service/inventory domain services |
| Resource inventory | Synthetic SIM/MSISDN reservation, assignment and release | Scoped order/task ownership |
| Service inventory | Synthetic service configuration and lifecycle | Product/order references |
| Billing evidence | Existing finalized invoice comparison, usage/discount/order evidence | Separate historical evidence and reader role |

```mermaid
flowchart TD
 API[REST adapters / validation / auth] --> C[Customer and account]
 API --> CAT[Catalog]
 API --> Q[Qualification and quote]
 API --> PI[Product inventory]
 API --> ORD[Product order]
 API --> BILL[Billing evidence]
 Q --> CAT
 ORD --> Q & C
 ORD --> F[Fulfilment executor]
 F --> RES[Resource inventory]
 F --> SVC[Service inventory and synthetic billing setup]
 F --> PI
 C & CAT & Q & PI & ORD & F & RES & SVC & BILL --> J[Domain-owned JDBC repositories]
 J --> DB[(PostgreSQL)]
```
Cross-module mutations use service interfaces; no arbitrary foreign table writes. Use parameterized JDBC queries, explicit transactions, constraints and narrow DTOs. Existing packages need not move; proposed new packages follow `api`, `application`, `domain`, `repository`. Avoid cosmetic refactors. Domain modules are not independently deployed services.

## 5. Information architecture
```mermaid
erDiagram
 CUSTOMER ||--o{ BILLING_ACCOUNT : owns
 CUSTOMER ||--o{ SUBSCRIPTION_PRODUCT : owns
 BILLING_ACCOUNT ||--o{ SUBSCRIPTION_PRODUCT : bills
 SUBSCRIPTION_PRODUCT ||--o{ RATE_PLAN_PRODUCT : contains_history
 SUBSCRIPTION_PRODUCT ||--o{ ADDON_PRODUCT : contains
 PRODUCT_SPECIFICATION ||--o{ PRODUCT_OFFERING : defines
 PRODUCT_OFFERING ||--o{ OFFERING_PRICE : prices
 PRODUCT_OFFERING ||--o{ RATE_PLAN_PRODUCT : referenced_by
 PRODUCT_OFFERING ||--o{ ADDON_PRODUCT : referenced_by
 CUSTOMER ||--o{ PRODUCT_ORDER : places
 PRODUCT_ORDER ||--|{ ORDER_ITEM : contains
 PRODUCT_ORDER ||--o{ FULFILMENT_TASK : decomposes
 SUBSCRIPTION_PRODUCT ||--o{ SERVICE : realized_by
 SUBSCRIPTION_PRODUCT ||--o{ RESOURCE_ASSIGNMENT : uses
```
Logical roles `SUBSCRIPTION_PRODUCT`, `RATE_PLAN_PRODUCT`, `ADDON_PRODUCT` are projections of one authoritative inventory table, not separate authoritative tables. Account relationship represents financial responsibility; customer remains top-level owner. Orders reference validated quote/configuration and resulting inventory. No customer-level purchased add-on. Catalog is independent of ownership.

### 5.1 Invariants
| ID | Constraint |
|---|---|
| INV-01 | Customer can have zero or more subscriptions. |
| INV-02 | Customer can have multiple billing accounts; existing registration still creates one default. |
| INV-03 | Parent subscription belongs to exactly one customer. |
| INV-04 | Exactly one assigned billing account belonging to same customer. |
| INV-05 | Exactly one active base plan per active subscription; retain history. |
| INV-06 | Zero or more compatible add-on products. |
| INV-07 | No orphan purchased child; child has one valid parent and consistent owner/account. |
| INV-08 | No cyclic product relationships. |
| INV-09 | Effective-dated plan history and agreed prices traceable. |
| INV-10 | Active inventory only after successful mandatory fulfilment. |
| INV-11 | Later catalog changes do not silently alter agreed commercial terms. |
| INV-12 | SIM/MSISDN active allocations are unique. |

### 5.2 Proposed physical domains (not final schema)
| Domain | Candidate tables / changes |
|---|---|
| Customer/account | Existing customers, addresses, drafts, transactions; extend billing_accounts and default marker |
| Catalog | product_specifications, product_offerings, product_offering_prices, eligibility/compatibility rules |
| Inventory | product_inventory, product_relationships, product_characteristics, product_prices |
| Quote/order | quotes, quote_items, quote_price_components, product_orders, product_order_items, order_status_history |
| Fulfilment | fulfillment_tasks, fulfillment_task_dependencies, fulfillment_attempts, order_fallout_events |
| Resources/services | resource_inventory, resource_reservations, resource_assignments, service_inventory |
| Billing | Preserve seven P2 historical billing tables, fixtures and scoped reads |
| Evaluation | evaluation_runs, evaluation_results, interaction_metrics, execution_metrics, evaluation_feedback (isolated storage) |

Owner-approved migration sequence: V003 account cardinality; V004 catalog; V005 quote; V006 product inventory; V007 order and initial task graph; V008 resources/services; V009 executor attempts/fallout; V010 evaluation. See the [M0 decision register](P3_M0_DECISION_REGISTER.md). Never edit applied V001/V002. Before dropping one-account uniqueness, inspect composite FKs, default-account queries, creation response, legacy projections and P2 account selection. Preserve exactly one default for registered customers; explicit account selection when multiple eligible accounts for new operations. Legacy behavior must be documented and regression-tested; no arbitrary first-row selection. Use additive migration, pre/post invariants and rollback/recovery plan. Test from fresh and existing seeded DBs, preserving historical snapshots. New operational inventory need not fabricate links to legacy historical invoices.

## 6. AI application architecture
```mermaid
flowchart TD
 R[CSR request and validated workspace context] --> C{Explicit capability selection}
 C --> CA[Existing customer handler]
 C --> PA[Product advisor]
 C --> BI[Billing investigator]
 C --> OI[Order investigator]
 CA & PA & BI & OI --> O[Shared bounded orchestration safeguards]
 O <--> L[Replaceable model adapter]
 O --> V[Validate tool / scope / version / budget]
 V --> T[Approved Core CRM read or draft API]
 T --> E[Verified evidence and deterministic result validation]
 E --> O
 E --> S[Structured result or safe stop]
```
The shared orchestration design does not force existing handlers into one implementation. Legacy customer one-call-per-turn remains; P2 billing retains its established bounded loop (8 CRM/model requests each, 30s active time, 6,000 estimated input tokens per request; per-call ceilings 3s CRM, 8s model) unless approved changes. New advisor/order budgets are tested independently. Context includes session, selected customer/account/subscription/order, run version and selection epoch; server resolves permitted IDs. Reject stale responses after context change, scope every tool, cap calls and deadlines, no blind retries. In-memory sessions/advisory drafts remain appropriate unless detailed design justifies persistence. No raw prompts/customer identifiers in logs. Trusted actions separate from model tools and remain callable with Ollama offline.

| Capability | Tools / behavior | Result |
|---|---|---|
| Customer | Existing six allowlisted tools, draft only for writes | CRM-backed results and draft |
| Advisor | Needs extraction, relevant clarification, list/match eligible offerings, compatible products, computational quotes | Validated candidates, reasons, alternatives, no-match |
| Billing | Existing scoped evidence tools, targeted read objectives | Exact comparison, verified findings, residual and uncertainty |
| Order | Scoped order, task, fallout, dependencies, reservation, synthetic billing/provisioning and configuration reads | Grounded blocker, impact, next-step suggestion or partial/inconclusive |

All tool names and JSON contracts for new capabilities pending detailed API design. Use fixed destinations and server-issued references; reject arbitrary IDs and unsupported claims. LLM cannot set prices, qualify invalid offers, confirm orders, activate products or recover failed orders. Structured reason codes and approved rendering preferred for factual claims; model narrative must be checked against evidence.

## 7. Subscription advisory and order creation
```mermaid
sequenceDiagram
 actor CSR
 participant UI as React workspace
 participant A as FastAPI
 participant L as Ollama
 participant C as Core CRM
 participant D as PostgreSQL
 CSR->>UI: Register or select existing customer
 UI->>A: Select authorized account and start subscription draft
 CSR->>UI: Provide needs and budget
 UI->>A: Start advisory
 A->>L: Extract requirements and missing facts
 L-->>A: Structured needs
 opt Clarification required
  A-->>UI: Relevant question
  CSR->>UI: Customer answer
  UI->>A: Update requirements and version
 end
 A->>C: Match qualifying configurations
 C->>D: Read catalog and rules
 C-->>A: Valid candidates and exact computed costs
 A->>L: Compare candidate trade-offs
 L-->>A: Proposed reasons and candidate references
 A-->>UI: Validated recommendation or no match
 CSR->>UI: Select or override configuration
 UI->>A: Prepare quote
 A->>C: Validate and persist versioned quote via authorized handler
 C-->>A: Quote and charges
 A-->>UI: Review exact configuration
 CSR->>UI: Explicit order confirmation
 UI->>A: Trusted confirmation with idempotency key
 A->>C: Revalidate scope, version, quote and submit
 C->>D: Atomically persist order and tasks
 C-->>A: Order reference
 A-->>UI: Accepted order, not activated
 C->>C: Execute deterministic simulated fulfilment
 C->>D: Persist outcomes; activate only on success
```
Separate customer registration, advisory, quote, order submission and activation. Assessment may be repeated for an existing customer; acceptance of AI recommendation alone does not create an order. Multiple line needs and combined budget are supported within defined family constraints. Catalog matching/price computation is nonmutating, even if POST; durable quote creation is an explicit application action. Hard constraints distinguished from preferences; unknowns clarified rather than guessed. Price includes explicit charge frequency, tax/fee treatment and validity. No-match is valid; no silent budget override. Ranking customer benefit over revenue. Manual override must requalify and requote.

## 8. Order state machine and task execution
```mermaid
stateDiagram-v2
 [*] --> DRAFT
 DRAFT --> ACKNOWLEDGED: Trusted confirmation
 ACKNOWLEDGED --> IN_PROGRESS: Executor starts
 IN_PROGRESS --> HELD: Blocking condition
 IN_PROGRESS --> FAILED: Terminal failure
 IN_PROGRESS --> COMPLETED: Mandatory tasks succeed and activation commits
 COMPLETED --> [*]
 FAILED --> [*]
```
Internal states, not exact TMF622 enums. HELD visible for investigation; no business retry, amendment or cancellation API in scope. Distinguish technical restart continuation from business recovery of failed tasks.

```mermaid
flowchart TD
 O[Accepted order] --> C[Verify approved configuration]
 C --> M[Reserve synthetic MSISDN]
 C --> S[Reserve synthetic SIM]
 M & S --> B[Configure synthetic billing profile]
 B --> P[Provision synthetic service]
 P --> V[Verify mandatory task outcomes]
 V --> A[Atomic activation and order completion]
 C & M & S & B & P -.-> F[Persist failure evidence and hold/fail order]
 F --> I[Read-only investigation]
```
Persistent executor within Spring Boot; scheduled polling or equivalent proposed. Atomic claims and version checks prevent concurrent task execution. M0 design must define task states, claim lease/reclaim, attempt IDs, dependency eligibility, idempotent side effects, crash reconciliation and resource expiry/release policies. For local simulated effects, persist side effect and outcome in a single transaction wherever feasible; no assumption of exactly-once distributed execution. On crash, reconcile committed effects before resuming eligible work. Do not auto-retry business failures. A failed/held order cannot activate inventory. Test partial reservations, uniqueness, process interruption, concurrent claims and restart. Use controlled failure fixtures, not model-created failure decisions.

## 9. Transaction boundaries
| Boundary | Atomic result / controls |
|---|---|
| TX-01 Customer registration | Existing customer/address/default account/transaction/audit/draft commit |
| TX-02 Quote | Validated configuration, agreed price/version, expiry; no activation |
| TX-03 Order submission | Owner, exact quote/draft version, idempotency; order/items/tasks and audit persisted |
| TX-04 Resource reservation | Scoped atomic claim, unique SIM/MSISDN; safe handling of partial allocation |
| TX-05 Fulfilment step | Persistent attempt, outcome and local side effects; version and dependency checks |
| TX-06 Activation | Verify all mandatory tasks; activate parent/children and complete order atomically |

No long DB transaction over inference or CSR wait. For lost order response preserve original order-confirmation identifiers and query authoritative status; exact replay only via trusted handler. Stale quote/catalog or changed ownership requires review again. Detailed recovery API pending. Keep existing PoC 1 confirmation lifecycle separate.

## 10. Order and billing investigation
Order context resolved before evidence; retrieve task summary, choose relevant scoped reads, validate each result, track evidence and safe stopping. Multiple failures and missing data supported; do not invent a single root cause. Output confirmed blocker, customer impact, evidence and allowed suggested next step (not performed). Rules comparator uses identical inputs, permissions and supported diagnoses. Billing retains signed exact reconciliation and unresolved-count semantics (zero residual alone is not fully explained). Targeted billing objectives must distinguish hypothetical calculation from actual charges. Comparison revision consistency must be addressed or formally constrained before evaluation; immutable fixtures do not resolve the concurrent correction defect.

## 11. REST and security architecture
Preserve existing `/api/customers`, `/api/drafts`, `/api/transactions`, `/api/billing/...` paths and wire semantics. Add selected TMF-aligned interfaces with shared services; pin versions and supported operations in M0. See [TMF alignment](POC3_TMF_ALIGNMENT.md). FastAPI workspace, advisory and order investigation interfaces are new contract work, not finalized paths. Extend OpenAPI and regression checks together.

Browser same-origin proxy, opaque session cookie and server-validated context; service credentials never browser or model visible. Retain distinct ordinary/trusted/billing-reader credentials; propose least-privilege new catalog and order diagnostic access. No trusted writes through diagnostic tools. Core CRM independently validates record relationships and state. Demo service trust is not production per-user entitlement. Logs contain correlation/run/step IDs and sanitized outcomes, not raw payloads, secrets or full identities. Evaluation storage isolated from business records. Existing PoC 1 authorized audit writes remain; read-only billing safeguards remain unchanged.

## 12. UI implementation
Single React application, existing Ink Wash tokens. Navigation: Dashboard, Customers, Accounts, Subscriptions, Catalog, Orders, Billing, Resource Inventory, Business Analytics. Customer 360 shows account grouping and subscription children; catalog independent; order timeline and fallout panel; contextual AI assistant on subscription wizard/billing/order pages. Manual mode bypasses inference. Implement approved shell and reusable static components, then contract-shaped mocks, then one vertical API slice and browser verification at a time. Preserve focus, keyboard, responsive, loading/error/empty states and explicit confirmation/recovery. Do not create a second source of truth in frontend state. Detailed screen design separate.

## 13. Evaluation and observability
Reuse P2 evaluator and rules comparator where source inspection confirms suitability. Extend interaction IDs across UI/gateway/CRM, duration, manual navigation/actions, tool/model counts, token metadata where available, corrections, errors and terminal status. Separate human handling time from endpoint latency; collect matched tasks across manual/rules/AI, control learning effects, independently authored ground truth, versioned fixtures/catalog, prompts/model digest and seeds. Measure sales suitability and price compliance, billing evidence and exact reconciliation, order root cause and uncertainty. Repeat AI trials, retain failures. Use isolated schema or controlled evaluation artifacts; no raw customer conversations. Dashboard computed from actual evidence, not assumed wins. Proposed thresholds in requirements pending M0 approval.

## 14. Phase gates and dependencies
| Phase | Milestone | Deliverable / gate |
|---|---|---|
| 0 | P3-M0 | Verify source baseline; approve detailed contracts, findings disposition, migration strategy, TMF versions, evaluation and telemetry |
| 1 | P3-M1 | Account cardinality migration; legacy default behavior and regression |
| 1 | P3-M2 | Traditional search/registration/Customer 360; no inference |
| 1 | P3-M3 | Hybrid workspace and shared context; model offline checks |
| 2 | P3-M4 | Catalog and rules; standalone APIs |
| 2 | P3-M5 | Deterministic qualification/matching/quote; exact pricing |
| 2 | P3-M6 | Common product inventory; hierarchy and lifecycle invariants |
| 2 | P3-M7 | Early mock/live advisor experiment, then AI advisory and wizard; no activation |
| 3 | P3-M8 | Trusted order capture, idempotency/recovery and enquiry |
| 3 | P3-M9 | Minimal resources; reservation concurrency |
| 3 | P3-M10 | Persistent fulfilment and synthetic services/billing; activation/fault/restart tests |
| 3 | P3-M11 | Early order model experiment, then read-only diagnosis and rules comparator |
| 4 | P3-M12 | Traditional billing views, targeted objectives, existing rules reuse |
| 4 | P3-M13 | Comparative evaluation, complete telemetry and reproducible scoring |
| 4 | P3-M14 | Measured dashboard and drill-down |
| 5 | P3-M15 | Human trials, repeated model tests, full regression, review and approved closure |

```mermaid
flowchart TD
 M0[M0 Design] --> M1[M1 Accounts]
 M1 --> M2[M2 Traditional CRM] --> M3[M3 Hybrid]
 M1 --> M4[M4 Catalog] --> M5[M5 Qualification and quote]
 M4 --> M6[M6 Inventory]
 M3 & M5 & M6 --> M7[M7 Advisor]
 M5 & M6 --> M8[M8 Orders] --> M9[M9 Resources] --> M10[M10 Fulfilment] --> M11[M11 Fallout]
 M3 --> M12[M12 Billing]
 M7 & M11 & M12 --> M13[M13 Evaluation] --> M14[M14 Dashboard] --> M15[M15 Closure]
```
Telemetry designed at M0 and integrated from M1 onward. Formal milestone plan will specify tasks, tests and dependencies. No implementation before approved M0. Each milestone independently reviewed and regressions recorded; human approval before remediation/commit.

## 15. Baseline risks and open findings
| Finding from P2 release summary | Proposed treatment (approval required) |
|---|---|
| First-lookup priority 0/5 vs 4/5 | Keep failed gate visible; revisit model experiments; do not redefine pass retrospectively |
| Comparison identity across invoice corrections (Medium) | Bind revision/fingerprint and verify stale comparison handling before comparative billing evaluation |
| Standalone smoke database targeting (Medium) | Require verified disposable binding or restrict tests to integrated runner before new write-path testing |
| Workspace lock after session loss (Medium) | Safe recovery handoff design at hybrid workspace milestone; no foreign-session replay |
| Chrome cleanup race (Low) | Bounded cleanup retry in shared browser harness |
| Default account notice (Low) | Explain before registration confirmation |
| Decoded NUL search (Low) | Structured validation at legacy CRM boundary |

Additional risks: overly generic inventory (explicit role constraints); legacy account cardinality breakage (migration regression); stale quote (version revalidation); concurrent reservation/duplicate tasks (atomic claims, uniqueness and idempotency); AI upselling (customer-benefit scoring and hard constraints); false root cause (verified evidence/abstention); scope creep (excluded features and milestone gates). No findings closed here.

## 16. Repository and handoff
Retain `crm-backend/`, `ai-agent/`, `chatbot-ui/`, `database/`, `integration-tests/` and existing docs. Add only necessary domain packages and test fixtures; no new evaluation service required. M0 verified `poc3-development` at `78700072b416ae6c34f7cb4d7aab1f4a44f6b6b8`; the owner approved the [M0 decision register](P3_M0_DECISION_REGISTER.md) and authorized M1. Source publication on `poc2-development` is recorded at `ceeaf888eb0dcd451b43937e1a23b3eb8aabbd4c`; formal sign-off/tag pending. Verify checkout and working tree before Git writes. Do not assume M7 formal panel was run on that exact PoC 2 commit.

Remaining design docs: POC3_DATA_MODEL.md, POC3_API_CONTRACTS.md, POC3_PRODUCT_CATALOG.md, POC3_RECOMMENDATION_RULES.md, POC3_ORDER_LIFECYCLE.md, POC3_UI_DESIGN.md, POC3_EVALUATION_FRAMEWORK.md, POC3_TEST_SCENARIOS.md, POC3_IMPLEMENTATION_PLAN.md. Update AGENTS.md/MEMORY.md after approval; README as implemented. Existing AGENTS approval rules govern until explicitly changed. Codex must inspect actual code/contracts, identify mismatches, propose M0 decisions, not modify source without authorization.

## 17. Source basis and limitations
Supplied [PoC 1 architecture](../ARCHITECTURE.md), [API contracts](../API_CONTRACTS.md), [M4 verification](../M4_VERIFICATION.md), [PoC 2 architecture](../poc2/POC2_ARCHITECTURE.md), [requirements](../poc2/POC2_REQUIREMENTS.md), [API contracts](../poc2/POC2_API_CONTRACTS.md), [data model](../poc2/POC2_DATA_MODEL.md), [implementation plan](../poc2/POC2_IMPLEMENTATION_PLAN.md), [M6](../poc2/P2_M6_VERIFICATION.md), [M7](../poc2/P2_M7_VERIFICATION.md), [release summary](../poc2/POC2_RELEASE_SUMMARY.md), root README/AGENTS/MEMORY and project owner approvals. No independent source inspection or test execution. Physical schema, API versions, executor mechanics, detailed UI and evaluation thresholds remain M0 design work, not frozen facts. Public TM Forum references in alignment document.
