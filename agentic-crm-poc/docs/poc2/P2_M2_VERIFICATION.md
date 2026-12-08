# P2-M2 verification — Database and fixtures

Verified on 1 December 2026 using PostgreSQL 17.12, Node.js 24.16.0, and JDK 17. The run created a database on a temporary loopback cluster, applied the migrations, and checked the running Core CRM JDBC binding in `pg_stat_activity` before the billing seed and API tests. The runner stopped its Core CRM process and dropped the test database at the end of the run.

| Task | Observed result |
| --- | --- |
| Migration | `V001` and `V002` applied in order. Twelve live PostgreSQL probes rejected duplicate periods, invalid currency, dates and usage amounts, incomplete completed orders, and cross-account links. |
| Repeatable fixtures | All 15 INR scenarios seeded. A second seed produced the same rows and IDs. An intentional drift test failed and the transaction rolled back. |
| Independent expectations | All 15 scenarios matched the expected invoice totals, signed changes, evidence and reconciliation outcomes. Coverage includes the main six scenarios, the lookup-priority pair, zero and negative deltas, a newer draft, a missing period, a month gap, a usage mismatch, a pending order, and unresolved changes that offset. |
| Reader permissions | Queries under `SET ROLE agentic_crm_billing_reader` read the billing evidence and the allowed customer and account columns. Privilege checks covered 13 tables. Direct probes rejected invoice updates, usage deletes, audit inserts, identity reads and draft reads. |
| PoC 1 compatibility | Search and customer details passed with the expected audit entries. Registration draft validation, confirmation authorization, idempotent recovery, concurrent retries and conflicts, and rollback passed. Billing table snapshots were identical before and after the PoC 1 smoke tests. |

```sh
# From crm-backend with JAVA_HOME set to JDK 17 and the dependency cache populated
mvn -o -Dmaven.repo.local=/private/tmp/agentic-crm-poc-maven clean package

# From the project root with the test cluster and roles prepared
node integration-tests/run-m4.mjs --poc2-m2
```

Milestone review found no Critical or High findings against the agreed schema, fixture, or database permission requirements. The separate billing JDBC login, scoped HTTP responses, and read-only transaction wiring are P2-M3 verification work. The P2-M1 model lookup-priority finding remains open for later review. [Reproduction instructions](../../README.md#verify-the-poc-2-postgresql-schema-and-fixtures) · [Fixture expectations](../../database/seed/poc2_billing_expected.json) · [Database checks](../../integration-tests/poc2-m2-database.mjs)
