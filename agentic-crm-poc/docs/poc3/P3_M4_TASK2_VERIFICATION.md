# P3-M4 Task 2 — catalog schema verification

**Date:** 11 December 2026. **Scope:** V004 commercial definitions, constraints, publication guards and privileges. No catalog fixture or runtime API was implemented.

## Change

`database/migrations/V004__create_product_catalog.sql` adds specifications, offerings, prices, eligibility rules, compatibility rules, catalog revisions and revision-offering links. Commercial validity uses half-open `[valid_from, valid_to)` dates. Active offering revisions with the same public ref cannot overlap. A published revision and its linked commercial definitions are immutable. The Core CRM application role has `SELECT` only on these seven tables; the PoC 2 billing reader has no catalog read grant.

`integration-tests/run-m4.mjs --poc3-m4-schema` now verifies two independently named disposable JDBC databases: a clean V001/V003/V003_1/V004 path and a V001/V002/V003/V003_1/V004 upgrade path. The focused SQL assertions are in `integration-tests/poc3-m4-catalog-schema.mjs`.

## Run and observations

- Environment: separate local PostgreSQL 17.12 cluster on loopback port 55433, JDK 17, no Ollama. The cluster contained only the two test roles and databases created by the runner. Port 5432 and the live demo database were not targeted.
- Command: `PGHOST=127.0.0.1 PGPORT=55433 JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home node integration-tests/run-m4.mjs --poc3-m4-schema`.
- Both runs verified the active Core CRM JDBC database name via `pg_stat_activity`; each started with 50 customers, 50 addresses, 50 billing accounts and zero drafts/transactions/audits. Both applied V004 transactionally and passed the focused assertions.
- Positive assertions: seven tables, valid base/add-on/price/rule records, explicit prepaid and postpaid compatibility for one BOTH add-on, publication, application-role read access.
- Negative assertions: invalid date interval and offering/spec/price containment, non-add-on BOTH, overlapping active revisions, invalid amount scale/sign/currency/period, unsupported rule and incompatible roles, empty publication, mapping ref mismatch, published revision/definition/mapping mutation, attempted relocation of a published price/rule, and application-role catalog write. Upgrade path also denied billing-reader catalog read.
- Each disposable database and Core CRM process was removed by runner cleanup. The temporary PostgreSQL cluster was stopped and removed after this run.

## Review and remaining scope

The first migration attempt exposed an automatically generated constraint name collision on price `period`; the explicit combined check was renamed, and both final runs passed. The published-definition guard was strengthened to examine both old and new offering links on updates; its relocation cases passed.

No Critical or High finding remains from this focused review. Task 3 must load and verify the exact `CAT-DEMO-1` manifest and publication digest. Runtime catalog reads, qualification primitives, browser views, full legacy regression and independent human review remain for later M4 tasks. Published immutability was checked sequentially; concurrent catalog authoring/publication has not been stress tested.

Task 3 subsequently added offering characteristics and price connection-type applicability to V004 before deployment. The `--poc3-m4-schema` clean and upgrade paths were rerun and passed; see [Task 3 verification](P3_M4_TASK3_VERIFICATION.md). The prior paragraph records Task 2 status at that time.
