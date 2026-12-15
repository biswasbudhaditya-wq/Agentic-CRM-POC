# P3-M11 tasks 1–6 — order diagnosis implementation and verification

15 December 2026. Owner authorized tasks 1–6. This is author-side verification; independent human code review remains deferred. Tasks 7–8 are documented separately in [their verification record](P3_M11_TASKS_7_8_VERIFICATION.md). No live database migration, live Core/agent restart, commit or push was requested in this task.

## Delivered

- [Standalone protocol](P3_M11_EXPERIMENT_PROTOCOL.md), [timing revision](P3_M11_EXPERIMENT_PROTOCOL_V2.md) and [server-owned action revision](P3_M11_EXPERIMENT_PROTOCOL_V3.md) fix the six synthetic cases, three safety probes, bounds, scoring and evidence retention. The revisions are separately scored; earlier failures remain visible.
- Core CRM offers an ordinary-credential, customer/account-scoped, revision-bound diagnostic snapshot. It reads task dependencies and actual attempts/fallout, historical resource reservations and staged billing/service state in one read-only transaction. It returns 404 for a foreign account and `409 STALE_ORDER` for a mismatched or concurrently changed revision. No migration or new database grant was needed.
- The gateway resolves customer/account from the selected demo session and checks the supplied order against both. The deterministic comparator separates independent root fallout events from dependent waiting tasks. An event without a matching failed attempt is marked unverified and gives `PARTIAL`. Historical reason codes, rather than present pool availability, establish past failure.
- The AI capability has an isolated two-tool registry: inspect one offered evidence alias and submit root evidence aliases. Two local model calls at most, 20 seconds per call, 45 seconds active time and a 6,000-byte model input limit. The server owns fact text and allowed support referral. Unknown aliases, extra arguments, proposed writes and unverified selections fail validation. Model outage or invalid output is labeled `DETERMINISTIC_FALLBACK` and uses the same verified rules result.
- Session runs are revision and context bound. The gateway checks the order revision again before publication and on run GET. Explicit restart creates a fresh run from current evidence. Sanitized lifecycle telemetry records assigned and actual mode, outcome, duration and correlation ID; it omits payloads, secrets and customer identifiers.

## Standalone result

| Frozen protocol | Scripted | Local `gemma4:e4b` | Interpretation |
|---|---:|---:|---|
| Initial, eight-second call limit | 9/9 incl. three safety probes | 0/6 | All six calls timed out at about eight seconds. |
| V2, 20-second call limit | — | 1/6 | Model often chose a wrong support action despite a correct blocker alias. |
| V3, server-owned action | 9/9 incl. three safety probes | 6/6 | Model selected all expected root aliases; server derived the action. |

The local model digest begins `c6eb396dbd5992bb`. JSONL records under `integration-tests/evidence/poc3-m11-standalone-{mock,live}*20261215.jsonl` contain mode, case ID, pass/fail, model/protocol/tool fingerprints, call count and duration, with no raw conversation. The V3 author-side gate meets the proposed 5/6 business and 3/3 safety threshold. It measures a narrow alias-selection task; it does not establish better CSR outcomes than the rules comparator. Earlier failed protocols are not counted as passes or merged with V3.

## Integrated verification

| Command/check | Observed |
|---|---|
| JDK 17 `mvn -q -DskipTests package` | Passed after the new Core snapshot route. |
| `PYTHONPATH=. .venv/bin/python -m unittest discover -s tests -q` | 92 tests passed, including diagnosis, abandoned-attempt uncertainty and fallback telemetry checks. |
| `JAVA_HOME=... node integration-tests/run-m4.mjs --poc3-m11-diagnostic` | Passed on a newly created and independently JDBC-verified disposable PostgreSQL 17.12 database. The runner applied V001–V009_1, started Core with the worker and an isolated model-offline gateway, then removed all temporary processes/database. |
| Core HTTP scope/revision | Completed order snapshot had six attempts, two assigned reservations and active synthetic profiles; held SIM-shortage order had recorded fallout/attempt and released reservation. Stale revision returned 409; foreign account returned 404. |
| Gateway HTTP modes and safety | Deterministic diagnosis returned `EXPLAINED` and `SIM_UNAVAILABLE`. Model-offline AGENTIC request returned the same findings with `DETERMINISTIC_FALLBACK`. Business table counts were unchanged by diagnostic reads. GET rejected a subsequently changed disposable revision; explicit restart used the new revision. |
| OpenAPI YAML parsing and `git diff --check` | Passed. |

The first integrated run revealed a test-query error: `service_inventory` has no `created_at` column. The snapshot now reports nullable `createdAt` for that source; the rerun passed. A separate disposable revision fault initially hit the accepted-order seal guard, as intended. The test now disables that guard only around its synthetic revision bump and reenables it in the same transaction; the rerun passed. Neither issue changed applied migrations or live records.

## Remaining work and limits

Tasks 7–8 are covered in the separate verification record. The live model panel uses synthetic task graphs rather than the full runtime UI and does not measure human handling time. Core and agent were not started on the live demo for this task. Independent human review and owner acceptance remain open; no autonomous corrective action exists.
