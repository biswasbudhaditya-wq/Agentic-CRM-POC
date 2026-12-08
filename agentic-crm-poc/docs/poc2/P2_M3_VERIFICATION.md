# P2-M3 verification — Standalone billing API

Verified on 1 December 2026 with JDK 17 and PostgreSQL 17.12. The integration suite ran a standalone Core CRM instance without the agent or Ollama. It verified both live JDBC bindings against a disposable database, including the separate billing login, before applying the billing fixtures and running API checks.

| Check | Observed result |
| --- | --- |
| Standalone billing API | 96 HTTP checks passed across 15 independently scored fixture cases. Verified exact success and error bodies, amount strings, masked search, eligible accounts, date bounds, stable comparison ordering, evidence IDs, and request and step trace headers. |
| Scope and validation | Verified rejection of missing credentials and wrong service tokens, write methods, repeated search parameters and control characters, foreign customer/account/invoice/component/order IDs, stale invoice IDs, missing evidence, inconsistent totals, and comparison and evidence limits. |
| Read-only access | A disposable PostgreSQL policy exposed invoices only during a read-only repeatable-read transaction. The billing comparison succeeded under that policy. Before-and-after snapshots matched across PoC 1 and billing tables. |
| Failure handling | An unreachable billing database returned `503 DATABASE_UNAVAILABLE`. |
| PoC 1 compatibility | Existing customer search and registration confirmation smoke tests passed, including recovery, concurrent retries and conflicts, and atomic rollback. |
| Persistent demo setup | The dedicated `agentic_crm_billing_app` login authenticated through SCRAM, could read the 30 seeded invoices, and was rejected with a wrong password or for another database. A temporary Core CRM instance verified health, masked search, account lookup, INR comparison, and roaming evidence against the persistent demo database. |

The offline Maven build passed. The OpenAPI YAML parsed, all references resolved, and all seven documented billing paths had matching path parameters and billing security declarations. `node integration-tests/run-m4.mjs --poc2-m3` reproduces the isolated integration checks. [Setup](../../README.md#run-the-standalone-poc-2-billing-api) · [OpenAPI](../core-crm.openapi.yaml) · [HTTP tests](../../integration-tests/poc2-m3-billing-api.mjs)

Milestone review found no Critical or High findings. The schema enforces INR directly. The unsupported-currency comparison branch was reviewed at the API level and has no canonical PostgreSQL fixture. Investigation state, agent decisions, and UI integration are later milestones.
