# P3-M4 Tasks 4–5 — catalog reads and qualification

**Date:** 11 December 2026. **Scope:** standalone Core CRM API only. The gateway catalog proxy, browser screens, deterministic matching, gross pricing, quote persistence and order capture remain outside this slice.

## Implemented

- `CatalogController`, `CatalogService` and `CatalogInput` expose `GET /api/catalog/offerings`, `GET /api/catalog/offerings/{offeringId}`, `GET /api/catalog/offerings/{offeringId}/addons` and `POST /api/catalog/validate-configuration` under the existing ordinary service credential and CSR-session boundary. Trusted-action credentials are denied on these operations.
- List reads use a published catalog revision, stable offering-ref/revision/ID keyset order, an opaque cursor bound to the revision and all filters, maximum 50 items, UTC date validity, historical RETIRED view and exact offering-ref filter. Detail includes specification validity, offering characteristics, name and connection-type-specific charge definitions. Compatible add-ons are explicit allowlist rows only.
- Validation checks the customer/account pair and active status, current revision, offering role/type/date, required charge availability, account-type and family rule rows, explicit add-on compatibility, quantity, duplicate/data-add-on exclusivity, and three/four-line family primary/member structure. Family shared-data acceptance and guaranteed line-quota answers are explicit request booleans. Eligible results carry a deterministic digest; ineligible results contain stable violation codes and no digest. No business write or quote is performed.
- OpenAPI marks these four routes implemented and includes offering name and the two family answer fields.

## Executed checks

- Java 17 offline Maven package: passed after the final Core CRM changes.
- `PGHOST=127.0.0.1 PGPORT=55433 JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home node integration-tests/run-m4.mjs --poc3-m4-api`: passed on an independently verified disposable PostgreSQL 17.12 JDBC binding. Checked authorization, malformed and duplicate filters, list pagination/cursor binding, active and historical POST-OLD, detail, separate MONTH/30_DAYS add-on prices, explicit compatibility/default deny, valid individual and family configurations, wrong type, retired offer, duplicate/excess add-on, family refusal/quota/size, unknown account/revision, client-supplied total rejection, stale-revision conflict and unchanged business/audit table counts. The runner removed its disposable database and Core CRM process.
- Existing `--poc2-m2` runner mode on the same isolated cluster: passed 15 billing fixtures, 12 database constraint probes, billing role restrictions, customer read and confirmation smoke tests. This uses the legacy scripts' original disposable database name guard.
- Agent and Ollama were offline; no browser route was involved. The temporary cluster was stopped and removed after testing. `git diff --check`, Node syntax and OpenAPI YAML parse passed.

## Review boundary

No Critical or High finding remains from this focused review. Task 5 covers structural qualification only: it does not answer needs questions, calculate gross charges, return a quote or claim family affordability. P3-T11 and the applicable structural portions of P3-T12/P3-T15/P3-T20 passed in focused checks. The full M4 regression, browser inspection and independent human review remain Task 8 gates. The prototype's demo CSR session and service credential model are unchanged. Concurrent catalog publication has not been stress tested.
