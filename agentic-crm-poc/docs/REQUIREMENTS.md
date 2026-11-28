# Agentic Telecom CRM PoC Requirements

**Version 0.1** · **Status: Proposed baseline**

## 1. Objective and scope

A customer service representative (CSR) must be able to find a fictional customer and register a new fictional customer from a chatbot. Search results must come from PostgreSQL through Core CRM. Registration must create exactly one customer record after the CSR explicitly approves the reviewed draft. Core CRM must support the same operations through its APIs independently of the agent and model.

The PoC covers individual customers, customer search and detail retrieval, draft registration, explicit confirmation, and creation status. The chatbot is the only PoC UI. The initial environment is a local MacBook with a synthetic dataset.

Out of scope are subscriber activation, SIM or MSISDN allocation, product orders, invoice generation and payment processing, real KYC, production SSO, external integrations, and a conventional CRM UI. RAG, fine-tuning, multiple agents, and production-scale infrastructure are deferred. eTOM and TM Forum mappings are design references for future alignment.

The requirements below define expected behavior. The [architecture](ARCHITECTURE.md) defines component boundaries. [API contracts](API_CONTRACTS.md), [business rules](BUSINESS_RULES.md), [data model](DATA_MODEL.md), and [test scenarios](TEST_SCENARIOS.md) are the companion documents for implementation details.

## 2. Functional requirements

### Customer search and details

| ID | Required behavior |
| --- | --- |
| FR-01 | The CSR can search in natural language by customer name, mobile number, or customer reference. Core CRM requires at least one valid criterion and applies deterministic matching to normalized input. |
| FR-02 | Core CRM returns a bounded list of matching records with stable identifiers. The chatbot displays those records with appropriate masking, shows a clear no-match state for an empty result, and asks the CSR to select when multiple customers match. |
| FR-03 | The CSR can request permitted details for a selected customer. Core CRM supplies the detail record and the chatbot displays the returned fields. |

### Draft registration and duplicate checks

| ID | Required behavior |
| --- | --- |
| FR-04 | Core CRM creates and validates a registration draft under the current CSR session or actor. The proposed minimum fields are full name, mobile number, and a synthetic identity reference. Email is optional. |
| FR-05 | When required information is missing, Core CRM returns an `INCOMPLETE` draft and identifies the missing fields. The chatbot prompts for those fields. The CSR can provide corrections or additional values, and Core CRM revalidates the draft after edits. |
| FR-06 | Core CRM blocks an exact normalized identity-reference duplicate. A potential duplicate based on mobile or name requires CSR review. The matching and review rules are open in Section 5. |
| FR-07 | The owning CSR session can retrieve the authoritative draft status. When the draft is `READY`, the chatbot shows the exact values for review and binds the confirmation action to that draft ID and version. Editing a ready draft increments its version and requires fresh review. |

### Confirmation, persistence, and recovery

| ID | Required behavior |
| --- | --- |
| FR-08 | In the chatbot, only an explicit Confirm action in the UI may trigger creation through the trusted handler. The handler binds the action to the CSR session and the reviewed draft version. Chat messages and model tool calls cannot authorize the commit. |
| FR-09 | Core CRM checks caller permission, draft ownership, state, version, expiry, and duplicates before committing. Only the current, unexpired `READY` draft can be committed. Core CRM generates the customer identifiers and atomically persists the customer, primary address, default billing account, successful transaction, and associated audit record. The resulting draft state is `COMMITTED`. |
| FR-10 | Repeating the same confirmation with the same idempotency key returns the original outcome. Reusing a key for a different request is rejected. Repeated confirmation of the same draft must create at most one customer record. |
| FR-11 | If a confirmation times out, the chatbot shows that the outcome is unverified. The workflow checks transaction status or retries the same request with the same idempotency key. The chatbot reports success and displays the customer identifier only after Core CRM confirms the outcome. |

## 3. System requirements

### Address and billing account requirements

| ID | Required behavior |
| --- | --- |
| FR-12 | Collect a structured primary address during registration and include it in the versioned review card. Missing required address fields keep the draft incomplete. |
| FR-13 | On confirmation, automatically create one default billing account linked to the customer and primary address. Persist customer, address, account, transaction, audit, and draft state atomically. Retries and concurrent confirmation produce exactly one customer and one default account. Return both identifiers in the outcome and expose the account summary in customer details. |

| ID | Required behavior |
| --- | --- |
| SR-01 | Core CRM is the system of record for customers, drafts, transactions, and audit. Its REST APIs remain usable when the agent and Ollama are offline. The agent and chatbot access customer data through the CRM API boundary. |
| SR-02 | The agent validates proposed tool names and arguments against an allowlist and schemas before execution. It enforces per-turn limits and explicit timeouts, rejects invalid or unsupported calls, and treats retrieved content as data. The model has no access to database credentials, shell execution, arbitrary URLs, or the commit operation. |
| SR-03 | The agent isolates in-memory conversation context per session. Core CRM enforces draft ownership for reads, edits, and commits. A restart may clear conversation context while persisted CRM drafts remain available to Core CRM until their applicable lifecycle rules take effect. |
| SR-04 | Local services bind to loopback and use environment-based configuration. Database credentials are restricted to Core CRM. The commit endpoint is restricted to the trusted handler, and CORS is configured for the local chatbot origin. |
| SR-05 | The database is initialized with migrations and synthetic seed data. PostgreSQL enforces uniqueness for normalized identity references and customer references. |
| SR-06 | APIs return structured validation and failure responses with a correlation ID when applicable. The chatbot distinguishes CRM and Ollama unavailability. Core CRM and the agent expose health checks. |
| SR-07 | Correlation IDs connect the UI request, agent execution, CRM operation, and associated audit record. Operational logs capture outcome and timing without raw prompts or full identity values. |
| SR-08 | M0 verifies Gemma 4 E4B tool calling on the installed Ollama runtime and records the actual tool name and arguments for a scripted search. If native tool calling fails, document the issue and evaluate the proposed schema-constrained fallback before relying on it. |

## 4. Acceptance criteria

| Scenario | Evidence required | Requirements |
| --- | --- | --- |
| Search by name, mobile, or customer reference | The requested criterion reaches Core CRM, and the displayed record matches a seeded database row. A selected customer's details match the permitted CRM response. | FR-01–FR-03 |
| Zero or multiple matches | The UI shows no match for an empty result, or displays the returned candidates without silently selecting one. | FR-02 |
| Incomplete registration and correction | The chatbot requests the missing fields. Adding them revalidates the same draft, with zero customer inserts before confirmation. | FR-04, FR-05 |
| Successful registration | The review card matches the CRM draft. Chat text alone creates no customer. Confirming creates exactly one customer row and returns the CRM-generated identifier, with a matching transaction and audit record. | FR-07–FR-09, SR-07 |
| Duplicate identity | An exact normalized identity-reference duplicate is blocked and the customer count is unchanged. | FR-06, SR-05 |
| Stale or unowned draft | An earlier draft version cannot be committed after an edit. A second session cannot read, edit, or commit the first session's draft. No customer is created by rejected actions. | FR-07–FR-09, SR-03 |
| Repeat confirmation or lost response | Repeating a successful confirmation returns the original outcome. Same-key recovery after a lost response produces one customer row. A conflicting reuse of the key is rejected. | FR-10, FR-11 |
| Invalid tool, dependency outage, or standalone CRM | Invalid tool input produces no unintended CRM call. The UI distinguishes CRM and Ollama failures. An authorized test client verifies search, draft validation, and commit through Core CRM APIs with the agent and model offline. | SR-01, SR-02, SR-06 |

At PoC sign-off, record observed UI and API results, correlation IDs, timings, and database assertions where relevant. Record M0 evidence separately. Timings inform the demo evaluation. The PoC has no production latency or throughput target.

## 5. Open decisions

| Decision | Detail to settle |
| --- | --- |
| Identity and matching | Confirm the proposed required fields, normalization and search rules, how potential duplicates are resolved, and what review action allows a draft to become `READY`. |
| Result visibility | Define the result limit, which fields appear in search and detail views, and the masking rules for mobile and identity data. |
| Draft lifecycle | Set draft expiry and applicable cancellation behavior. Define whether a CSR can resume a persisted draft after an agent restart. |
| Confirmation and recovery | Specify how Core CRM authenticates the trusted handler and verifies the CSR session binding. Define when the idempotency key and transaction reference are allocated and how the caller recovers them after a lost response. Cover simultaneous confirmation in the recovery test design. |
| Local runtime and model | Verify runtime versions and available memory and disk. Confirm dependency versions, ports, the proposed four-tool-call limit, and timeout values. Evaluate multi-turn registration and missing-field handling alongside the native search-tool probe. |
