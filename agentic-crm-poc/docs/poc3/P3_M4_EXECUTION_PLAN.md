# P3-M4 execution plan — catalog and commercial rules

**Initiated:** 11 December 2026. The owner authorized proceeding to P3-M4 while deferring the separate P3-M3 independent human review. This plan follows `POC3_IMPLEMENTATION_PLAN.md` and the approved PoC 3 architecture. It is an execution checklist, not a claim of implementation or test completion.

**Progress:** Tasks 1–8 are implemented and locally verified: contract, V004, `CAT-DEMO-1`, standalone Core CRM reads and structural qualification, static and live catalog screens, and regression checks. See [M4 verification](P3_M4_VERIFICATION.md) and the focused Task 2–5 reports. The owner saw the live catalog and approved the implementation to date; independent human code review remains open.

## Boundary and acceptance

Implement P3-R05, P3-R06 and the standalone Core CRM part of P3-R29: versioned fictional specifications, offerings, prices, effective dates, eligibility, compatibility, catalog read APIs and catalog browsing. Use `CAT-DEMO-1` from `POC3_PRODUCT_CATALOG.md`. Core CRM is authoritative and callable with the agent and model offline. Preserve V001–V003_1, existing APIs and all PoC 1/2 behavior.

M4 may validate whether a selected plan/add-on combination is supported; deterministic needs matching, ranked recommendations, complete tax/fee price calculation, persisted quotes and order submission belong to M5 or later. Catalog browsing never purchases or activates a product. No external catalog service, new framework or catalog authoring UI.

## Ordered tasks

| Task | Work and main files | Acceptance evidence |
|---|---|---|
| 1. Freeze M4 contract slice | Reconcile `POC3_PRODUCT_CATALOG.md`, `POC3_DATA_MODEL.md`, `POC3_API_CONTRACTS.md`, `POC3_UI_DESIGN.md` and current Core CRM; define exact M4 response/filter/validation scope in `docs/core-crm.openapi.yaml`. Keep M5 operations visibly future. | One catalog revision and clear active/retired/as-of semantics; no incompatible field or UI promise. |
| 2. Add catalog schema | Add `database/migrations/V004__create_product_catalog.sql` with separate specifications, offerings, charge prices, eligibility, compatibility, revision and revision-offering links; constrained roles, types, periods, money, uniqueness, same-revision links and immutability policy. Grant read access only as required. | Fresh and upgrade migration pass on a verified disposable DB; V001/V002 untouched; invalid/overlapping data rejected. |
| 3. Seed fictional catalog | Add repeatable `CAT-DEMO-1` seed plus an independently maintained expected manifest. Include parent, individual base, family and add-on offerings; `POST-OLD` retired; explicit compatibility and default-deny gaps. | Seed twice without drift or duplicates; exact refs, revisions, prices, effective dates and negative fixtures checked. |
| 4. Implement standalone reads | Add Core CRM catalog query/service/controller classes for paged `GET /api/catalog/offerings`, detail and compatible-add-on definitions. Validate filters, as-of date, revision, cursor and credentials. Update OpenAPI. | Agent/Ollama offline reads return active and retired views accurately; malformed and unauthorized requests have structured errors; old APIs unchanged. |
| 5. Implement qualification primitives | Add typed Core CRM eligibility/compatibility validation for account type, base/add-on relationship, explicit allowlist, duplicate/maximum quantity, retired/expired offerings and supported family group size. No quote or ranked matcher. | P3-T12/T15/T20 applicable negative cases rejected with no business writes; standalone caller cannot bypass rules. |
| 6. Design catalog screens | Add static UI-08/09 fixture views using existing Ink Wash tokens, with active/retired state, effective dates, price period, benefits and compatibility. Review desktop/390 px layout and keyboard behavior before wiring live data. | Owner can inspect a concrete screen/layout; no purchase action, hidden backend token or invented price. |
| 7. Integrate catalog browsing | Add session-scoped FastAPI read proxy and React live list/detail under `/poc3/catalog`; keep manual customer workflow independent. Render loading, empty, error and stale revision states. | Browser receives actual Core CRM catalog data with model offline; active/retired filters and compatible add-ons work at desktop/390 px. |
| 8. Verify and review | Extend the integrated disposable runner for M4; run catalog fixtures, API, qualification, legacy PoC 1/2/3 regression, browser and diff review. Record exact commands, expected/observed results, cleanup and findings in `P3_M4_VERIFICATION.md`. | T11,T12,T15,T20,T27 applicable pass or remain explicitly open; no Critical/High finding; independent review and owner acceptance separately recorded. |

## Dependencies and risks

- Catalog rows and their prices must be immutable once published; later revisions must not rewrite an agreed historical offering. A revision manifest and published snapshot link must bind returned data.
- Effective periods are half-open `[valid_from, valid_to)`; `POST-OLD` must remain visible only through historical/retired queries and never qualify for a new purchase.
- Compatibility is explicit allowlist data. A missing row denies the add-on; family offerings are group-only, with exact 3/4-line size and shared-allowance consent checks.
- Base recurring charges are net fixture values. M4 displays charge kind, period and tax policy without presenting an M5 calculated gross quote as an accepted configuration.
- PostgreSQL write tests run only through independently verified disposable bindings. No migration is applied to the live demo database by this plan.
- P3-M2/M3 independent human reviews, LEG-04/LEG-06 and the Low stale M2 footer label remain open and visible. The owner's authorization advances M4 timing, not those review outcomes. Commit, push and P3-M5 remain separate gates.
