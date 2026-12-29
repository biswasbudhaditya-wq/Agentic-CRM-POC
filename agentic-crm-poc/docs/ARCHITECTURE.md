# Agentic Telecom CRM — Architecture

> **Historical PoC 1 baseline.** The scope, UI and six-table model below describe the verified November 2026 prototype. For the current approved PoC 3 architecture use [POC3_ARCHITECTURE.md](poc3/POC3_ARCHITECTURE.md) and its ADRs. Later approved extensions include [AI Assistance](poc3/P3_CONTEXTUAL_ASSISTANCE_DESIGN.md) and [experimental local dictation](voice/VOICE_INPUT_DESIGN.md). The [module-boundary correction handoff](poc3/P3_MODULE_BOUNDARY_VERIFICATION.md) records the December 2026 service/repository extraction. Preserve the remainder as historical evidence rather than treating its exclusions as current PoC 3 exclusions.

**Version** 0.1 · **Status** PoC 1 as implemented and verified · **Date** 29 November 2026

## 1. Purpose and scope

Prove the end-to-end data flow from a CSR's natural-language request through a local LLM, a controlled agent, standalone CRM REST APIs and PostgreSQL, and back to the CSR. Demonstrate customer search and customer record creation with fictional data. This is not a benchmark of full agent autonomy or production readiness.

Success means the search results originate from the database, customer creation persists exactly one record after explicit confirmation, and the core CRM works without an LLM. Existing templatized CRM screens are a future consumer of the same APIs; no conventional UI is required in this PoC.

Out of scope: subscriber activation, SIM/MSISDN allocation, product orders, invoice generation and payment processing, real KYC, production SSO, external systems, RAG/vector databases, fine-tuning, multiple agents, Kafka, Redis, Kubernetes, MCP and dedicated BPMN engines.

## 2. Architecture principles

- Two independently testable applications: Core CRM and Agentic CRM. The core is the system of record and business authority.
- The LLM proposes tool calls; the Python agent validates and executes allowlisted calls. No model access to SQL, credentials, arbitrary URLs or shell commands.
- Business rules, identity matching, customer IDs, drafts, confirmation and persistence are owned by CRM, not the model.
- The chatbot is the only PoC UI. Structured result and confirmation cards are rendered from API data, not generated prose.
- Keep components modular but avoid unnecessary microservices. Run natively on the MacBook initially.

## 3. Logical architecture

```mermaid
flowchart TD
    CSR[CSR browser / React chatbot] <-->|Same-origin HTTP JSON| PX[Vite proxy]
    PX <-->|HTTP JSON| AG[Python FastAPI agent / trusted actions]
    AG <-->|Ollama chat API| LLM[Ollama / Gemma 4 E4B]
    K[System prompt / tool schemas / policies] --> AG
    S[In-memory session context] <--> AG
    AG <-->|Allowlisted REST APIs| CRM[Spring Boot CRM API]
    CRM --> B[Business services: search / draft / confirmation]
    B --> V[Validation / identity matching / audit]
    V <-->|Spring JDBC / SQL| DB[(PostgreSQL)]
```

| Component | Technology / responsibility | Local port |
|---|---|---|
| CSR chatbot | React, TypeScript and Vite; chat, review, confirmation and same-origin API proxy | 3000 |
| Agent service | Python and FastAPI; sessions, validated tools, Ollama adapter and trusted duplicate-review and confirmation routes | 8000 |
| Model runtime | Ollama; installed `gemma4:e4b`; inference only | 11434 |
| Core CRM | Java 17, Spring Boot 4.2.0 and Spring JDBC. Owns domain rules and persistence. The repository contains its versioned [OpenAPI contract](core-crm.openapi.yaml). | 8080 |
| Database | PostgreSQL 17; customers, addresses, billing accounts, drafts, transactions and audit | 5432 |

These are the verified loopback defaults. Environment configuration supplies service URLs and secrets. The [README](../README.md) documents the tested runtimes and startup sequence.

## 4. Agent design and model integration

The agent defines the system prompt in [`chat.py`](../ai-agent/agent/chat.py) and six tool schemas in [`tools.py`](../ai-agent/agent/tools.py). It makes one Ollama inference request per chat turn and executes at most one validated tool call. Unsupported calls and invalid arguments return structured errors. The agent builds its reply from the CRM result, which the chatbot uses to render structured cards. The [verification record](M4_VERIFICATION.md) captures the observed Gemma behavior.

The agent keeps per-session customer selection, active draft reference and version, and known transaction references in memory. Each model call receives the current CSR message and the applicable session references. Core CRM remains authoritative for persisted draft attributes and state across agent restarts.

## 5. Core CRM data model

The seed contains 50 fictional individual customers, each with one primary address and one default billing account. The migration defines six tables:

| Entity | Key fields |
|---|---|
| Customer | id (UUID), customer_ref (unique), full_name, mobile (normalized), email (optional), identity_ref (synthetic unique reference), status, created_at |
| Customer address | id, unique customer_id, line1, line2, city, region, postal_code, country_code, created_at |
| Default billing account | id, account_ref (unique), unique customer_id, billing_address_id, status, created_at |
| Registration draft | id, session/actor reference, proposed attributes, version, state, validation results, expiry, created_at, updated_at |
| Transaction | id, draft_id, draft_version, idempotency_key (unique), request fingerprint, status, customer_id, billing_account_id, timestamps |
| Audit | id, correlation_id, actor/session, operation, outcome, timestamp; no raw prompts or full identity values |

Registration requires a full name, normalized mobile, synthetic identity reference, and primary address with line 1, city, and country code. Email is optional. An exact normalized identity match blocks registration. Exact normalized mobile or full-name matches require CSR review. PostgreSQL enforces unique identity and customer references and ties the billing address to the same customer.

## 6. API and tool contracts

Core CRM serves JSON under `/api`. See the [API contracts](API_CONTRACTS.md) for the separate browser-facing agent routes and payloads.

| HTTP endpoint | Agent tool / consumer | Purpose |
|---|---|---|
| GET /api/customers | search_customer | Search by name, mobile or customerRef; at least one criterion |
| GET /api/customers/{id} | get_customer_details | Retrieve permitted customer details |
| POST /api/customers/validate | prepare_customer_creation | Create/validate draft; return draft ID, version, missing fields, matches, state |
| PATCH /api/drafts/{id} | update_customer_draft | Update attributes and revalidate; invalidate prior approval |
| GET /api/drafts/{id} | get_draft_status | Retrieve authoritative review state |
| POST /api/drafts/{id}/duplicate-review | Trusted duplicate-review handler | Record an explicit distinct-customer decision against the draft version and complete candidate set |
| POST /api/customers | Trusted confirmation handler only | Commit exact approved draft/version; idempotency key required |
| GET /api/transactions/{id} | check_creation_status | Retrieve transaction outcome after timeout or retry |

Search returns a bounded list of actual matches (empty list if none), with stable IDs and masked mobile where appropriate. Use parameterized queries, normalized input and deterministic matching. Do not silently select among multiple candidates. Creation validation returns a draft even when attributes are missing, with explicit missing-field names. The final commit accepts draftId and version, a correlation/transaction reference and Idempotency-Key; it does not accept model-generated customer attributes. The trusted handler binds confirmation to the CSR session and exact reviewed draft. CRM checks caller permission, draft ownership, state, version and expiry; revalidates identity and duplicates and commits customer, address, default billing account, transaction and audit atomically. Repeated identical requests return the original outcome; conflicting reuse of a key is rejected. On timeout, query status or retry with the same key; never assume failure.

Core CRM returns 200 for reads and draft state, 201 for successful creation, 400 for malformed requests, 401 for missing or invalid credentials or session, 403 for forbidden actions, 404 for missing or unowned records, 409 for conflicts, 422 for business validation errors, and 503 for unavailable dependencies. The agent returns 504 when confirmation may have reached Core CRM and its result is unverified. Errors carry a code, message, and correlation ID, plus field errors where applicable.

## 7. Data flows

### Search

```mermaid
sequenceDiagram
    participant U as CSR / UI
    participant A as Agent
    participant L as Ollama / Gemma
    participant C as Core CRM
    participant D as PostgreSQL
    U->>A: Find Rahul Das
    A->>L: Prompt + tool definitions
    L-->>A: search_customer(name=Rahul Das)
    A->>C: GET /api/customers?name=Rahul%20Das
    C->>D: Validated parameterized query
    D-->>C: Matching rows
    C-->>A: Structured result list
    A-->>U: Grounded customer cards / no match
```

### Creation and approval

```mermaid
sequenceDiagram
    participant U as CSR / UI
    participant A as Agent / trusted handler
    participant L as Gemma
    participant C as Core CRM
    participant D as PostgreSQL
    U->>A: Register customer with attributes
    A->>L: Prompt + tool schemas
    L-->>A: prepare_customer_creation(args)
    A->>C: POST /api/customers/validate
    C->>D: Match identity and persist draft
    D-->>C: Match / draft state
    C-->>A: Draft, version, validation result
    A-->>U: Missing fields or exact review card
    Note over U,C: Repeat collection/validation until ready
    U->>A: Explicit Confirm (draft, version, transaction ID, idempotency key)
    A->>C: POST /api/customers with the same identifiers
    C->>D: Revalidate and atomically commit
    D-->>C: Persisted customer / transaction
    C-->>A: Authoritative customer ID / outcome
    A-->>U: Display success or structured error
```

Drafts can be incomplete, blocked, ready, committed, expired, or cancelled. The baseline has no cancellation endpoint. A changed draft advances its version and requires fresh review. A possible duplicate requires a distinct-customer action before confirmation. The model has no duplicate-review or commit tool.

## 8. eTOM and TM Forum alignment

Map the PoC to selected Customer Relationship Establishment, Customer Interaction Management, identity verification/resolution and Customer Record Creation capabilities. Search contributes to finding an existing customer and constructing a customer view; create establishes a customer record after simulated identity checks. Capture interaction and creation outcome in audit. A real operator would need its own identity rules and verification integrations.

TMF632 Party Management and TMF629 Customer Management are future API alignment references; Default billing account creation is now included. Further account-management alignment remains to be evaluated. In this simplified model Party and Customer are collapsed into one individual record; explicitly separate them if evolving toward SID/TMF interoperability. Validate exact eTOM decomposition and API versions against the operator's adopted release before claiming compliance. No certification or full conformance is claimed.

## 9. Security, reliability and observability

The local chatbot uses Vite's same-origin proxy. The agent checks the configured browser origin on state-changing requests and uses an opaque HttpOnly, SameSite=Strict cookie for the demo session. Core CRM checks ownership of drafts and transactions. The agent keeps its tool and trusted-action credentials server-side, and only Core CRM connects to PostgreSQL during application operation.

Correlation IDs link the request, agent tool log, and CRM audit. The browser stores the pending confirmation identifiers and reviewed version in session storage. The original session can look up the transaction after refresh or retry explicitly with the same key. Losing the original session prevents that browser recovery flow. See the [known limitations](POC1_RELEASE_SUMMARY.md#known-limitations).

## 10. Repository and implementation sequence

```text
agentic-crm-poc/
  AGENTS.md
  MEMORY.md
  README.md
  docs/              # architecture, contracts, rules and verification
  database/          # migrations and fictional seed data
  crm-backend/       # Java Spring Boot
  ai-agent/          # Python FastAPI
    agent/           # prompt, tool schemas, sessions and handlers
  chatbot-ui/        # React TypeScript
  integration-tests/ # scripted end-to-end checks
```

| Milestone | Deliverable and exit gate |
|---|---|
| M0 | Verify local runtimes and Gemma native function calling; record actual output |
| M1 | PostgreSQL schema/seed and standalone CRM APIs; search, draft, commit and duplicate tests pass without AI |
| M2 | Agent tool execution and session handling; test via HTTP before UI |
| M3 | Chatbot UI with structured result cards and trusted confirmation; no direct DB access |
| M4 | End-to-end scenarios, database assertions, error handling and trace review |

Use the [implementation plan](IMPLEMENTATION_PLAN.md) for readiness checks and phase exit criteria. Follow the review and approval rules in [AGENTS.md](../AGENTS.md). Human approval is required before remediating review findings and before creating a Git commit.

## 11. PoC acceptance tests

| Scenario | Required evidence |
|---|---|
| Existing customer search | Correct tool arguments, CRM response, matching DB row and UI card |
| No match / multiple matches | Empty list or all allowed candidates; no fabricated or auto-selected record |
| Incomplete registration | Missing fields requested; no customer row inserted |
| Valid registration | Review card; no insert before confirmation; one new row after confirm |
| Duplicate identity | CRM rejects creation; unchanged customer count |
| Edited or stale draft | Old approval/version rejected; new review required |
| Repeated confirmation / timeout | Same transaction outcome; exactly one new customer |
| Wrong tool or invalid arguments | Agent rejects; no unintended API call |
| CRM or Ollama unavailable | Clear failure; no invented success |
| Session isolation | Another session cannot read or commit a draft |

Acceptance is based on observed data flow and database assertions, not subjective model quality. Record correlation IDs and timings for every test. The proposed prototype requires all listed deterministic safety checks to pass; model extraction failures are documented and corrected or the model is reconsidered. No production latency or concurrency claim is made.

## 12. Decisions and open items

The [M4 verification record](M4_VERIFICATION.md) is the final technical evidence for the local prototype. The [PoC 1 release summary](POC1_RELEASE_SUMMARY.md) records closure, deferred findings, and the proposed Git release.

Reference starting points: https://ollama.com/library/gemma4 ; https://docs.ollama.com/capabilities/tool-calling ; https://www.tmforum.org/oda/open-apis/ ; https://www.tmforum.org/oda/business-architecture-framework/ . Exact adopted standards releases remain to be verified.
