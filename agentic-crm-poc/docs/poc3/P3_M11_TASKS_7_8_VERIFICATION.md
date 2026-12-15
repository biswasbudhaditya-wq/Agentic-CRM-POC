# P3-M11 tasks 7–8 — order diagnosis UI and verification

15 December 2026. The owner authorized completion of the remaining M11 tasks. This is author-side verification. Independent human review and owner acceptance remain open.

## Delivered

- The order detail screen offers read-only rules and AI investigator modes. Results label the actual execution mode, order revision, verified or unverified root blockers, attempt evidence references, downstream waiting tasks and server-approved support referral. `PARTIAL`, `INCONCLUSIVE` and `NO_BLOCKER` have distinct copy. Model-offline fallback is explicitly labeled.
- The panel prevents duplicate submission while loading, reports transport failures without inventing findings, and offers a currency check and explicit restart after an order revision changes. An order or workspace scope change aborts or hides prior results. No retry, cancel, activation or other business write is offered by this panel.
- The disposable M11 runner now launches Vite preview after the Core/gateway API checks and runs a real headless Chrome check. It verifies that the database and Core/gateway/Vite processes are disposable and cleans them up.

## Evidence

| Check | Observed |
|---|---|
| `npm run build` in `chatbot-ui` | TypeScript and Vite passed. |
| `PYTHONPATH=. .venv/bin/python -m unittest discover -s tests -q` in `ai-agent` | 92 tests passed. |
| `JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home node integration-tests/run-m4.mjs --poc3-m11-diagnostic` | Passed on independently verified, disposable PostgreSQL 17.12. Core and gateway snapshot/scope/revision/fallback checks passed, followed by browser checks. The runner removed its test database and processes. |
| Browser desktop and 390 px | Rules result showed `EXPLAINED`, verified `SIM_UNAVAILABLE`, recorded evidence reference and resource referral. No horizontal overflow; the first action received keyboard focus. |
| Browser adverse paths | Transport error showed an error without a result. Delayed request showed loading and disabled both actions. Offline model produced `DETERMINISTIC_FALLBACK` with the same blocker. A changed order revision hid the old result until explicit restart. Selecting a different customer and reloading the order rejected the foreign scope without showing prior findings. |
| `git diff --check` | Passed. |

Screenshots: [desktop rules](../../integration-tests/evidence/poc3-m11-rules-desktop.png), [stale revision](../../integration-tests/evidence/poc3-m11-stale-desktop.png), [390 px fallback](../../integration-tests/evidence/poc3-m11-fallback-390px.png).

## Limits and handoff

The browser gate uses a scripted model outage, not a live Gemma run. The V3 standalone experiment is separately recorded in the [tasks 1–6 verification](P3_M11_TASKS_1_6_VERIFICATION.md). No live demo processes were restarted and no live database record was changed by the assistant for tasks 7–8. The owner later restarted live services and reported a Product Advisor manual fallback; its exact runtime reason was not captured. A direct local extraction of the same phrase then succeeded in 3.77 seconds. The owner subsequently authorized M11 commit and push. Human handling time, independent review and owner acceptance remain open.
