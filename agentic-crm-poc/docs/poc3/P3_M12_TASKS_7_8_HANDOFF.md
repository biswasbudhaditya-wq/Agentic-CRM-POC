# P3-M12 tasks 7–8 — billing interface and handoff

15 December 2026. The owner authorized completion of the remaining M12 tasks. This is author-side verification; independent human review and owner acceptance are open.

## Delivered

- `/poc3/billing` retains finalized invoice list/detail and adds an account-scoped rules comparison with full, category, evidence-gap and hypothetical-exclusion objectives. The panel shows signed total, explained and unexplained amounts, verified evidence, unresolved components, scope, actual deterministic mode and correlation reference. Hypothetical figures are explicitly marked as arithmetic rather than an invoice or rating result.
- The browser client checks response scope and expected fields. Selection changes abort in-flight reads and clear published results. A missing account, loading state, transport error and inconclusive result have separate messages. The panel offers no billing write action and makes no model call.
- Existing PoC 2 AI billing investigation remains in the original CRM agent workspace. The new deterministic screen does not alter that handler or its result format.
- The PoC 2 M6 safeguard parser now filters investigation logs by run ID. Sanitized request telemetry introduced after PoC 2 uses the same operation name and had caused false assertions against HTTP `SUCCEEDED` outcomes. The expired-session probe now checks that no *investigation run* log was emitted, while allowing request telemetry.

## Verification

| Check | Observed |
|---|---|
| `npm run build` in `chatbot-ui` | TypeScript and Vite passed. |
| `PYTHONPATH=ai-agent ai-agent/.venv/bin/python -m unittest discover -s ai-agent/tests -p 'test_*.py'` | 94 tests passed during tasks 4–6; no Python source was changed by tasks 7–8. |
| `JAVA_HOME=/Library/Java/JavaVirtualMachines/openjdk-17.jdk/Contents/Home node integration-tests/run-m4.mjs --poc3-m12-invoices` | Passed on independently JDBC-verified disposable PostgreSQL 17.12 with separate billing reader. Finalized invoice, rules API and Chrome desktop/390 px checks passed; test database, login and services were removed. |
| Browser | Enter-key form submission; full reconciliation; roaming focus; hypothetical label and signed amounts; partial result with two evidence gaps and zero residual; scope switch clearing old result; no horizontal overflow at desktop or 390 px. |
| `--poc2-m3` | 117 standalone billing HTTP checks, 15 fixture cases, PoC 1 compatibility and read-only snapshot passed. |
| `--poc2-m4-intake` | 31 legacy scripted investigation checks passed. |
| `--poc2-m6-safeguards` | Initial 4/16 integration run failed because its log parser consumed newer sanitized telemetry. After parser correction, 16/16 integration and 29/29 unit checks passed. Evidence: `integration-tests/evidence/poc2-m6-safeguards-20261215T114220434Z-fd6e8c5a.json`. The initial failure is retained in the earlier timestamped evidence files. |
| `git diff --check` | Passed. |

Screenshots: [desktop analysis](../../integration-tests/evidence/poc3-m12-billing-analysis-desktop.png), [390 px analysis](../../integration-tests/evidence/poc3-m12-billing-analysis-390px.png), [desktop invoice](../../integration-tests/evidence/poc3-m12-invoice-detail-desktop.png), [390 px invoice](../../integration-tests/evidence/poc3-m12-invoice-detail-390px.png).

## Author review and remaining gates

No new Critical or High source finding was found in the task 7 UI and task 8 test changes. The following limits remain visible:

- **Medium, UI result presentation:** The approved UI design proposes one shared result component for rules and AI billing. The PoC 2 AI investigation retains its existing separate workspace and response shape. Both paths are available, but visual parity and a shared component are unverified. Review the design deviation before M12 acceptance; do not refactor the legacy path solely for presentation without owner disposition.
- **Medium, model priority:** The historical Gemma first-lookup priority gate remains 0/5. The new deterministic priority implementation does not change the model result. A fresh live Gemma panel and formal paired scoring are not part of this handoff; they belong to the evaluation gate.
- **Medium, historical comparison revision:** The new rules path re-reads comparison and hypothetical invoice detail before publishing. The legacy PoC 2 AI path has not been changed to guarantee a same-ID revision check. Its affected formal evaluation remains provisional pending disposition.
- **Verification coverage:** The final browser run used a scripted offline model endpoint. No live Gemma trial, two-account invoice UI fixture, human handling-time study or independent code review was performed here. P3-T64 decoded NUL remains deferred by prior owner decision.

No live demo services were restarted, no live records were changed, and M12 remains uncommitted and unpushed. Owner acceptance and Git publication require separate authorization under `AGENTS.md`.
