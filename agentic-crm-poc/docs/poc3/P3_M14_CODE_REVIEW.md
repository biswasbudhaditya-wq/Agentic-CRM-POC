# P3-M14 author code review

**Subsequent architecture review, 28 December 2026:** The original review below verified query authorization/results but did not resolve controller-to-repository separation. The later owner-approved correction moves reporting SQL to `EvaluationRepository` and calculation/orchestration to `EvaluationService`, retaining `EvaluationDatabase` isolation. Original line references describe the historical implementation. See [current source mapping and verification](P3_MODULE_BOUNDARY_VERIFICATION.md). Independent human review remains pending.

**Date:** 16 December 2026. **Scope:** locally implemented M14 reporting/analytics changes. Independent human review remains deferred by the owner.

No new Critical or High finding was identified in this author review. The result is bounded by the verification below; it does not close the previously deferred billing AI, priority or business-evidence gates.

| Reviewed boundary | Supporting source / evidence |
|---|---|
| Domain ownership and read-only isolation | `crm-backend/src/main/java/com/agenticcrm/core/EvaluationDatabase.java:16`; separate physical reader, no archive writes or CRM customer/account reads, enforced bounded read-only repeatable-read transaction; disposable privilege escalation fails closed |
| Authorized fixed reads, strict filters and scoped trial lookup | `crm-backend/src/main/java/com/agenticcrm/core/EvaluationController.java:17`, `:46`, `:136`, `:162`; parameterized SQL, ordinary token/session, pagination/export caps and exact group denominators; 429 API assertions |
| Replay and append-only import | `integration-tests/poc3-m14-import.mjs:22`, `:95`; registered manifest/recomputed scoring, sanitized projection, immutable hashes, same-batch lock and one transaction; idempotent/conflict/rollback checks |
| Gateway boundary and export integrity | `ai-agent/agent/main.py:1062`; `ai-agent/agent/evaluation_client.py:17`, `:47`; session/origin, fixed paths, strict upstream data, safe error mapping and qualified formula-escaped CSV; no new model tool or direct gateway DB access |
| UI freshness and failure behavior | `chatbot-ui/src/AnalyticsDashboard.tsx:58`, `:77`; abort plus selection-key checks, session clearing, missing metrics, real downloads, keyboard focus and 390px evidence |
| Legacy compatibility | Existing Core and gateway routes preserved, analytics settings optional; M1 customer/account and M12 invoice/rules/browser regressions passed; original historical artifacts unchanged |

Known limitations remain explicit:

- Live V010/V010_1, restricted reader configuration, artifact import and owner restart are pending; no live activation result is claimed.
- Historical catalog revision was not explicitly captured and remains unavailable; absent timestamps are excluded by date filters. Billing AI raw quality is provisional; priority 0/5 and G05/G06/G09–G12 remain deferred.
- Native browser zoom, screen-reader, cross-browser and actual human trials were not performed. Full end-phase regression and independent human review remain M15 work.
- No cost model is populated without approved measured inputs/assumptions. Human handling time, navigation, costs and ROI remain null.

See [verification and deployment handoff](P3_M14_VERIFICATION.md) for exact commands, provenance, screenshots and acceptance boundaries. No correction of separately deferred PoC 2 findings, architecture change, dependency installation, commit or push was made during this review.
