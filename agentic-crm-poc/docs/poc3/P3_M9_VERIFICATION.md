# P3-M9 verification and handoff

## Author-side results

On 14 December 2026, Core CRM compiled with JDK 17, the React UI built, and all 84 FastAPI unit tests passed. `node integration-tests/run-m4.mjs --poc3-m9-resources` passed against PostgreSQL 17.12 on a disposable loopback database. The runner confirmed V001–V008 plus both seeds, idempotent resource seeding, Core and gateway enquiry, trusted-only write routes, session ownership, stable reference selection, same-line replay, concurrent orders, eight-SIM exhaustion, atomic partial-hold cleanup, order-wide expiry, explicit release, and rejection of expired assignment/state mismatch. No product inventory or resource assignment was activated. The runner removed its database and temporary services.

The read-only `/poc3/resources` page was exercised in headless Chrome at 1280 px and 390 px. Following the owner's display change, it shows all 16 full fictional numeric identifiers, public references and statuses, with no allocation control or horizontal overflow. Evidence: [desktop](../../integration-tests/evidence/poc3-m9-resources-desktop.png), [mobile](../../integration-tests/evidence/poc3-m9-resources-mobile.png).

## Review findings and M10 dependencies

| ID | Severity | Finding | Disposition |
| --- | --- | --- | --- |
| M9-R01 | Medium | M9 has an explicit expiry operation, but no worker invokes it on a schedule. An expired hold can remain displayed as RESERVED until the M10 executor/sweep runs. | M10 must add a persistent expiry sweep with order status/history and race checks. |
| M9-R02 | Medium | Assignment table and constraints exist, but the application role cannot insert an assignment and there is no standalone assignment API. | Intentional M10 activation boundary: grant only the executor path and commit assignment with product/service activation. |
| M9-R03 | Low | The inventory page is demo-session protected; it is not an employee login. | Retain the existing PoC security model. Production authentication is a separate architecture decision. |

M10 must verify expired holds before assignment, claim/activation races, and successful/failed order state transitions. Do not infer M10 completion from M9 resource readiness. Independent human review and owner acceptance remain pending. The existing Core/FastAPI processes have not been restarted for M9.

## Owner-authorized live demo V008 migration — 14 December 2026

Preflight verified `agentic_crm_poc` on `127.0.0.1:5432`, PostgreSQL 17.12, owner `budhadityabiswas`, V007 `product_orders` present and all three V008 resource tables absent. The application role existed. Baseline was 56 customers, 57 billing accounts, 0 quotes, 0 orders, 0 product inventory, 21 offerings and 193 audit events.

A custom-format backup was created at `/private/tmp/agentic_crm_poc_pre_v008_20261214T104724Z.dump` (220,100 bytes, SHA-256 `6774e46921448c1a4c8dba9f9fc8aeaf054514fbb62f589f219670381ba20135`). `pg_restore -l` listed customer, account, catalog, order and product inventory table data. Retain this backup through manual review.

The owner-authorized `V008__create_synthetic_resources.sql` and `seed_poc3_resources.sql` were applied once together with `psql --single-transaction -v ON_ERROR_STOP=1`; exit status was zero. Postflight found all three resource tables, four non-internal guard/consistency triggers, eight AVAILABLE SIMs and eight AVAILABLE MSISDNs. Reservations and assignments remain zero. All baseline business row counts were unchanged. The application role can read resources and insert reservations but cannot insert assignments. No live order or subscription was created. The running Core CRM and FastAPI processes still need rebuilding/restarting before the M9 routes appear in the live workspace.

## Owner-requested full fictional identifiers — 14 December 2026

The owner requested no masking on the PoC resource screen and stable random 10-digit MSISDN / 15-digit SIM sequences. The original V008 file remains unchanged. `V008_1__numeric_demo_resource_identifiers.sql` is additive: it requires the untouched 16-row AVAILABLE pool with zero reservations/assignments, maps only the original demo values to the new fixture values, and adds a validated length constraint. The repeatable seed uses the same numeric strings. Core and gateway resource enquiry now include `syntheticIdentifier`; the UI displays it in full alongside `resourceRef` and status.

JDK 17 Core build, React build, all 84 agent tests, and the disposable `--poc3-m9-resources` suite passed. The suite covered both fresh numeric seeding and an upgrade from the original `DEMO-*` V008 pool, plus gateway and 1280/390 px browser checks. The runner cleaned both databases and temporary services.

Live preflight verified all 16 V008 rows still AVAILABLE with original identifiers, zero reservations/assignments and no previous length constraint. A custom-format backup was created at `/private/tmp/agentic_crm_poc_pre_v008_1_20261214T121052Z.dump` (241,545 bytes, SHA-256 `1191616c0632ad98eaeabc25d5cba23c96ee6ec24e7c7e786fce080a4366a88a`); `pg_restore -l` listed customer, account, order and resource table data. V008_1 applied to `agentic_crm_poc` in one transaction with `ON_ERROR_STOP=1`, exit status zero. Postflight verified eight AVAILABLE MSISDNs each exactly 10 digits, eight AVAILABLE SIMs each exactly 15 digits, a validated `resource_identifier_length_check`, zero reservations/assignments, and unchanged business counts (56 customers, 57 accounts, zero orders/products, 197 audit events). Example: `MSISDN-000001` maps to `4706267890`. The agent did not start or restart the live Core CRM, FastAPI or Vite processes. At final inspection ports 8080, 8000 and 3000 were listening under processes outside this agent's managed sessions; those processes were left untouched. The FastAPI resource route returned the expected unauthenticated 401; Core CRM `/api/health` timed out after three seconds, so live UI data was not verified.

The owner subsequently manually verified the corrected Resources screen and reported that it looks good. That closes the reported screen concern; full M9 acceptance and independent review remain separate gates.

The owner then explicitly authorized commit and push of the M9 source. M9-R01/R02 remain visible M10 dependencies; M9-R03 remains the PoC demo-session scope. Publication does not implement M10 or close the deferred independent review.
