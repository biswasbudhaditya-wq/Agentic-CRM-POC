# P3-M4 Task 3 — CAT-DEMO-1 fixture verification

**Date:** 11 December 2026. **Scope:** published fictional commercial catalog fixture. Catalog APIs, UI, qualification, quotes and purchased products remain for later tasks.

## Implemented

`database/seed/seed_poc3_catalog.sql` creates stable namespace-derived UUIDs and publishes `CAT-DEMO-1` after checking every fixture row. It includes eight specification revisions, 21 offerings, 24 charge prices, nine eligibility rules and 25 explicit base/add-on pairs. It publishes a SHA-256 manifest digest and rejects drift on reseed. `POST-OLD` remains RETIRED and has a historical `[2026-11-01,2026-12-01)` interval; its PLAN-POST specification revision 1 covers that interval. Current postpaid plans use specification revision 2.

V004 was extended before deployment with offering-level characteristics, because allowances and benefits differ across offerings sharing one specification, and with price `applicable_connection_type`. DATA10, DATA25 and OTT-P each have separate equal-net MONTH postpaid and 30_DAYS prepaid prices. The OpenAPI charge DTO and catalog/data-model contracts record the applicability field.

`integration-tests/poc3-m4-catalog-expected.json` is the separately authored expected manifest. `integration-tests/poc3-m4-catalog-seed.mjs` checks exact specification refs/revisions/dates, all offering roles/types/lifecycle/characteristics, every price/period/tax/date, eligibility parameters, every allowlisted pair, explicit absent pairs, the digest and historical visibility. The check also verifies that a normal published-price edit is denied, and that an intentionally tampered price in the disposable database causes reseeding to fail.

## Executed checks

- Environment: isolated PostgreSQL 17.12 on loopback port 55433, Java 17; Core CRM JDBC target verified by the integrated runner. No Ollama needed. Live demo PostgreSQL on port 5432 was not touched.
- Command: `PGHOST=127.0.0.1 PGPORT=55433 JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home node integration-tests/run-m4.mjs --poc3-m4-seed`.
- Result: clean V001/V003/V003_1/V004 path and PoC 2 V001/V002/V003/V003_1/V004 upgrade path both passed. Each ran the seed twice without duplicates, publication timestamp/digest change or row drift. All independent manifest and negative assertions passed. Runner removed both disposable databases and Core CRM services.
- Command: the same environment with `--poc3-m4-schema`. Both V004 paths passed again after the offering characteristics and price applicability additions.
- Static checks: `git diff --check` and Node syntax check passed. No Java or UI source changed in this task.
- Temporary PostgreSQL cluster was stopped and removed after testing.

## Review boundary

No Critical or High finding remains in this focused Task 3 review. The manifest digest is deterministic for this PostgreSQL 17.12 fixture serialization; a future catalog revision needs its own independent expected manifest and digest. Sequential reseeding and mutation checks passed; concurrent authoring/publication has not been stress tested. Task 4 must expose read-only Core CRM catalog APIs and enforce the selected price applicability when rendering charges. Full legacy and browser regression and independent human review remain later M4 gates.
