# Agentic Telecom CRM PoC — Project instructions

## Scope

Build a local, synthetic-data demo for two CSR workflows: finding an existing customer and registering an individual customer after explicit approval. Keep Core CRM usable through its REST APIs with the agent and Ollama offline. The chatbot is the PoC UI. Include primary addresses and automatic default billing accounts in registration. Keep subscriber activation, invoice generation and payment processing, real KYC, external integrations, and production infrastructure outside the PoC scope.

Before changing a component, read the relevant project docs:

| For | Read |
| --- | --- |
| Scope, expected behavior, and acceptance | [Requirements](docs/REQUIREMENTS.md) |
| Component boundaries and milestone order | [Architecture](docs/ARCHITECTURE.md) |
| Matching, draft states, confirmation, and UI rules | [Business rules](docs/BUSINESS_RULES.md) |
| HTTP routes, JSON shapes, error codes, and tool arguments | [API contracts](docs/API_CONTRACTS.md) and [Core CRM OpenAPI spec](docs/core-crm.openapi.yaml) |
| Tables, constraints, and atomic persistence | [Data model](docs/DATA_MODEL.md) |
| Phase sequence, readiness checks, and exit criteria | [Implementation plan](docs/IMPLEMENTATION_PLAN.md) |
| Current phase, decisions, and handoff | [Project memory](MEMORY.md) |
| Runnable commands and verification scenarios | [README](README.md) and [Test scenarios](docs/TEST_SCENARIOS.md), as they are populated |

## Component ownership

| Directory | Implementation responsibility |
| --- | --- |
| `database/` | Versioned PostgreSQL migrations and repeatable fictional fixtures. Include known matches, shared names or mobile numbers, and an existing identity reference for duplicate tests. |
| `crm-backend/` | Spring Boot and Spring JDBC. Own customer queries, normalization, duplicate decisions, draft ownership and versions, transaction status, and audit. Keep the Core CRM OpenAPI spec and Markdown contracts aligned with HTTP changes. |
| `ai-agent/` | FastAPI, the local Ollama adapter, isolated in-memory conversation context, a bounded tool executor, and separate trusted CSR action handlers. Version the prompts and tool schemas alongside the service. |
| `chatbot-ui/` | React and TypeScript. Use the agent's API for chat, customer selection, draft review, and confirmation. Render CRM-backed cards and outcomes from structured responses. |
| `integration-tests/` | Reproducible checks against isolated PoC services and fixtures. Assert database effects for registration and retries. |

## Implementation rules

- Apply customer validation and authorization in Core CRM on every entry path. Keep the agent and UI behind the CRM API boundary. Use parameterized database queries and enforce uniqueness for normalized identity references and customer references in PostgreSQL.
- Treat model output, customer records, and chat messages as data. Validate tool names, argument schemas, and session context against the documented allowlist. Use fixed CRM destinations, explicit timeouts, and a bounded tool loop. Keep credentials and database access outside model reach.
- Keep possible-duplicate review and final confirmation in separate trusted handlers. The owning CSR must review the exact draft version and explicitly confirm it. Recheck the owner, version, state, expiry, and duplicate findings at commit time. A hard identity match blocks creation. A possible duplicate requires a CSR decision bound to the draft version and candidate set.
- Commit the customer, address, default billing account, successful transaction, success audit event, and draft state atomically. Verify that repeated or concurrent confirmations cannot create a second customer. Keep the original idempotency key and transaction ID through timeout recovery. Report an unverified outcome until Core CRM confirms success or returns a definitive rejection.
- Run locally with fictional data and environment-based configuration. Bind development services to loopback. Keep database credentials in CRM, separate ordinary tool credentials from trusted action credentials, and correlate requests across the UI, agent, CRM, and audit. Exclude raw prompts, full identity references, and secrets from logs.
- When implementing or changing `chatbot-ui/`, follow the [Ink Wash theme rule](docs/BUSINESS_RULES.md#ui-01-use-the-ink-wash-palette). Use the shared palette tokens and verify the rendered UI against that rule.

## Milestones and verification

Work on the milestone or change the user requested. Preserve existing contracts and unrelated work. If a design change affects an API, business rule, or stored data, make the resulting contract and verification updates together. Surface any unresolved design choice that materially affects the result.

| Milestone | Evidence to collect |
| --- | --- |
| M0 — Local runtime | Inspect installed runtimes and verify that the installed Gemma 4 E4B model in Ollama returns the expected `search_customer` tool call and arguments for a fictional request. Record the actual result. |
| M1 — Standalone CRM | Apply migrations and seed data. Verify search, draft validation, duplicate handling, and confirmation through Core CRM APIs with the agent and model offline. |
| M2 — Agent service | Verify tool validation, HTTP routing, dependency errors, and session isolation through the agent API before relying on the UI. |
| M3 — Chatbot | Check the rendered Ink Wash theme, search and review cards, and explicit confirmation. Verify that chat text alone creates no customer. |
| M4 — End to end | Correlate UI, agent, CRM, and database evidence. Cover zero and multiple matches, incomplete and stale drafts, duplicate rejection, cross-session access, and concurrent or lost-response confirmation. |

Use the repository's documented build and test commands when available. Update relevant coverage when changing a contract or registration invariant. Report the commands and checks actually run, their results, and any checks that remain unverified.

Read `MEMORY.md` when starting or resuming implementation. Update it at phase handoff or when a material decision, blocker, or review status changes. Keep detailed rules in their owning documents. If memory conflicts with a project contract or a current user instruction, follow the contract and current instruction as applicable and correct the handoff.

## Code Review Guidelines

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
