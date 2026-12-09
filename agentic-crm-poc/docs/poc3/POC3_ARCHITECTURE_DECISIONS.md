# PoC 3 — Architecture Decision Records

Version 1.0 | 9 December 2026 | Five implementation choices explicitly approved by project owner.

## Decision governance
These five ADRs constrain all implementation milestones. Proposed implementation details elsewhere do not override them. A change requires a new or superseding ADR, impact analysis (contracts, data, security, tests and deployment), explicit owner approval and updated documentation. Preserve the historical record. The approved scope is described in [requirements](POC3_REQUIREMENTS.md).

## P3-ADR-001 — Spring Boot modular monolith
**Status:** Accepted.
**Context:** PoC 1/2 already use an independently callable Java/Spring JDBC backend. PoC 3 adds commerce, inventory and order domains on a local workstation.
**Decision:** Extend the existing Spring Boot deployable with logical domain boundaries; retain separate FastAPI, React, PostgreSQL and Ollama. Modules own their repositories and rules; cross-module changes use service interfaces. No LLM dependency in Core CRM.
**Alternatives:** Independent domain microservices; major platform rewrite. Rejected for current scope due to distributed consistency and operational overhead.
**Consequences:** Shared deployment and database transactions are convenient but require explicit module boundaries and disciplined dependencies. Independent scaling is deferred. Avoid large cosmetic refactoring of working packages.
**Verification:** Standalone business APIs with agent/model offline; module dependency and transaction review; PoC 1/2 regression.

## P3-ADR-002 — Common operational product inventory
**Status:** Accepted.
**Context:** Customer registration and billing evidence exist; operational subscriptions must support multiple lines and subscription-level products.
**Decision:** Subscription is a parent Product instance in one authoritative inventory. Base rate plan and assigned products are child/related Product instances. Exactly one active base plan per active subscription; parent owns one customer and billing account. Children cannot be orphaned or linked across owners. Catalog definitions and historical billing evidence remain distinct. A subscriptions view is a projection, not a second source of truth.
**Alternatives:** Separate authoritative subscription and product tables mapped externally; products attached directly to customer. Not selected.
**Consequences:** Explicit roles, relationship types, temporal history, ownership constraints and cycle prevention are required. Multiple billing accounts require controlled legacy migration. Pricing snapshots and catalogue versions remain traceable. TMF637 mapping is an application choice, not a mandatory SID hierarchy.
**Verification:** Same-owner constraints; no cycles/orphans; one active base plan; independent subscriptions; historical prices; activation only after successful order fulfilment.

## P3-ADR-003 — Single orchestrator with domain-specific capabilities
**Status:** Accepted.
**Context:** Existing PoC 1 uses one tool per turn; PoC 2 uses a bounded investigation loop. Sales and order diagnostics need distinct tools and context.
**Decision:** One FastAPI orchestration architecture with domain-specific capability modules, prompts, schemas, tool registries, evidence and limits. Retain existing handlers where suitable. Select capability from validated workspace context; use model adapter initially Gemma/Ollama. Keep non-AI handlers and trusted actions outside inference.
**Alternatives:** Multi-agent coordination; unrestricted universal tool list; replacing all legacy handlers with a generic loop. Not selected.
**Consequences:** Share safeguards without forcing premature abstractions. Per-capability budgets and model fitness require tests. Model output cannot authorize or execute arbitrary business writes.
**Verification:** Capability-specific allowlists, stale/foreign scope, invalid proposals, safe stops, model offline fallback, existing regression, mock and live model experiments.

## P3-ADR-004 — Database-backed deterministic fulfilment
**Status:** Accepted.
**Context:** Subscription activation follows accepted product order and successful simulated fulfilment; operational outcomes must survive restart.
**Decision:** Persist order/task/dependency/attempt states in PostgreSQL; Spring Boot executes deterministic transitions and simulated resource, billing and service tasks. Final activation and order completion are atomic. AI diagnoses read-only and has no recovery/activation authority.
**Alternatives:** External workflow engine/message broker; LLM-directed fulfilment; immediately active subscription at order acceptance. Rejected for PoC 3.
**Consequences:** Task claims, idempotent effects, crash reconciliation and resource lifecycle need explicit design. A small scheduler is proposed, not a requirement to add a new service. No automatic failed-order recovery or amendment; restart continuation of eligible work is distinct from business retry.
**Verification:** Concurrent claims, restart mid-task, duplicate execution, dependency failure, held/failed order, reservation conflicts, no premature activation.

## P3-ADR-005 — Backward-compatible API evolution
**Status:** Accepted.
**Context:** Existing customer, draft, transaction and billing APIs are verified and used by current clients.
**Decision:** Preserve their behavior and add selected TM Forum-aligned interfaces using the same domain services. Pin each reference version and document deviations in M0. Do not advertise formal certification.
**Alternatives:** Replace all existing endpoints; create duplicate independent TMF business implementation; custom-only APIs. Not selected.
**Consequences:** Adapter mappings and legacy default-account behavior must be tested, and new OpenAPI contracts versioned. Exact API paths and payloads are detailed-design deliverables.
**Verification:** Existing OpenAPI/contract checks and integration tests; legacy vs new service parity; documented supported operations and errors.

## Related approved scope and pending details
The owner also approved customer-centric hierarchy, post-registration subscription advisory, TM Forum alignment and mandatory/limited/minimal synthetic scope. These decisions are consolidated in [vision](../PROJECT_VISION.md), [requirements](POC3_REQUIREMENTS.md) and [architecture](POC3_ARCHITECTURE.md). Pending M0: physical constraints and migrations, default-account compatibility, family configuration rules, exact API versions, task lease/reconciliation and reservation policies, model budgets, evaluation thresholds and disposition of seven prior findings. No source changes or release actions authorized by these ADRs alone.
