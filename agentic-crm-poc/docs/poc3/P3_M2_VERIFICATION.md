# P3-M2 verification and review — 11 December 2026

## Scope and status

The owner authorized the remaining P3-M2 tasks after the initial screen and customer workflow. The traditional CRM is implemented locally at `/poc3`; the static contract preview remains at `/poc3-preview`, and the original chatbot remains at `/`. The manual route supports customer search and explicit selection, Customer 360, registration with version and duplicate review, customer-scoped account reads, and reviewed creation of a nondefault POSTPAID or PREPAID account. These handlers do not call the model. P3-M2 acceptance is provisional pending independent human review; LEG-06 remains open under the owner's end-phase deferral. No P3-M3, commit, push, dependency change, or demo database migration was performed.

## Implementation evidence

| Area | Files |
|---|---|
| Live workspace and account recovery | `chatbot-ui/src/TraditionalCrmLive.tsx`, `traditionalApi.ts`, `accountPending.ts`, `crmRecords.ts`, `traditionalLive.css` |
| Trusted gateway account create | `ai-agent/agent/main.py`, `crm_client.py` |
| API and experience contracts | `docs/poc3/POC3_API_CONTRACTS.md`, `POC3_UI_DESIGN.md`, `README.md` |
| Integration and response-loss checks | `integration-tests/poc3-m2-manual.mjs`, `poc3-m2-ui-recovery.mjs`, `run-m4.mjs` |

The browser saves the original transaction ID and idempotency key before account submission, never automatically retries an uncertain write, and permits an explicit same-key retry for the originally selected customer. Core CRM remains authoritative for account ownership, default selection, atomic ledger/audit persistence, and replay. The new account creates no subscription or bill.

## Verification executed

All write-path checks used the integrated runner against an independently verified disposable PostgreSQL 17.12 cluster on loopback, port 55433. The runner verified active Core CRM JDBC bindings and a freshly seeded fixture baseline before writing. Ollama was unavailable for the manual tests. The user demo database was not migrated or used.

| Check | Observed result |
|---|---|
| `chatbot-ui: npm run build` | Passed TypeScript and Vite production build. |
| `ai-agent: .venv/bin/python -m unittest discover -s tests -p 'test_*.py'` | Passed 55 tests. |
| `node --check` on the M2 runner and both M2 test modules; `git diff --check` | Passed. |
| `PGPORT=55433 PGHOST=127.0.0.1 JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home node integration-tests/run-m4.mjs --poc3-m2-manual` | Passed: model-offline search, selected customer scope, account create/read/replay/conflict/default/audit, draft validation/versioning/duplicates, confirmation and response-loss recovery. The seed baseline was 50 customers, 50 accounts, 50 defaults and zero account transactions. The frontend loss simulation dropped a successful response after Core committed, retained the original identifiers, and recovered exactly one account by explicit replay. Disposable DB dropped. |
| Same runner with `--poc3-m1` | Passed account, migration, PoC 1 read/confirmation and billing discovery regression. Disposable DB dropped. |
| Same runner with `--poc2-m3` | Passed 117 standalone billing HTTP checks, 15 fixture cases, read-only repeatable-read and PoC 1 compatibility. Disposable DB dropped. |

Two setup-only Python attempts failed because one used the system Python without dependencies and the other ran the virtual environment from the wrong package root. The corrected command above passed all 55 tests; neither attempt wrote data.

## Browser and database observations

The `--poc3-m2-browser` runner launched Core CRM, FastAPI and Vite preview against its own verified disposable database. In Chrome, live search for a synthetic customer returned masked results; deliberate selection showed the default account. The account screen required review before confirmation, created a PREPAID nondefault account, showed the Core-verified result, and retained one default among two accounts. Registration with synthetic data showed READY state, blocked confirmation after unsaved edits, required inspection and a distinct-customer decision for a possible duplicate, and returned a verified customer reference. A 390 px viewport showed the registration and account views; keyboard Tab exposed the skip link and navigation, and Enter activated Customers. A final CSS rule wraps long account references on narrow screens; this specific post-check rule was not separately screenshot-verified.

The browser database assertion for the observed transactions returned `1|2|1|1|1|1`: one account transaction, two accounts for the selected customer, one default, one newly registered synthetic customer, one successful customer transaction and one linked account audit. The browser runner exited normally and dropped its disposable database.

## Diff review and remaining gates

Reviewed the gateway, trusted client, UI, recovery storage, runner, tests and updated contracts for scope/ownership, origin check, idempotency, uncertain results, masking, model independence, default preservation and regression exposure. No new Critical or High defect was found in this pass. The following limits remain visible:

- **LEG-06, Low:** the registration review still lacks the automatic default billing account notice. The owner deferred all seven PoC 2 findings to end-phase review; the affected M2 acceptance point is not marked passed.
- **LEG-04, Medium:** loss of the original session can prevent recovery of its pending write. The UI retains the transaction reference and does not claim success or replay under another owner; full session-loss handling belongs to the approved later review/design gate.
- The anonymous demo CSR session is not authentication. A login screen alone would not protect the API; gateway authentication and server-side authorization require a separate approved design before non-demo exposure.
- Formal independent human code review and owner acceptance remain pending. The earlier M1 review gate is also pending; no release or publication claim follows from these local checks.

The temporary PostgreSQL cluster and test artifacts are stopped and removed after verification. No repository commit or push was made.

## Public reference correction — 11 December 2026

The owner requested numbered public references and correction of already created UUID-derived references before P3-M3. Additive `V003_1__number_public_references.sql` preserves UUID IDs, records old/new mappings, renumbers existing nonnumbered customer and account references, updates account creation transaction snapshots, and initializes independent customer/account sequences. Core CRM now allocates `CRM-` and `BA-` references with at least six digits. Old customer references remain searchable through the mapping. Account pagination uses the new reference order, so a cursor issued before migration must be restarted.

On an isolated PostgreSQL 17.12 cluster, the corrective migration changed one synthetic legacy customer to `CRM-000051`, two accounts to `BA-000051` and `BA-000052`, and the account replay snapshot to `BA-000052`; the next values were 52 and 53 respectively. The Core CRM Maven package, `--poc3-m1`, `--poc3-m2-manual` and `--poc2-m3` passed after the change; the billing suite again passed 117 HTTP checks. The M1 forced-rollback test was updated for the numbered format. The initial demo endpoint check was blocked by sandbox loopback permissions. A later escalated read verified the live `agentic_crm_poc` database, its 53 customers, three UUID-derived customer references and three UUID-derived account references. A restorable pre-migration dump was written to `/private/tmp/agentic_crm_poc_pre_public_refs_20261211.dump` and its archive list parsed successfully. V003 and V003_1 were applied together in one `psql -1` transaction. Post-migration reads showed 53 customers, 53 accounts, zero nonnumbered references, three customer and three account mapping rows, zero mismatched account transaction snapshots, and no customer with an invalid default-account count. The corrected references are `CRM-000051`–`CRM-000053` and `BA-000051`–`BA-000053`. No commit or push was made.

After the owner restarted Core CRM, `/api/health` returned 200. A direct live API check created one fictional customer as `CRM-000054` with default `BA-000054`, then a separate PREPAID account `BA-000055`. An independent SQL read confirmed two accounts and exactly one default. The running agent on port 8000 returned 404 for `/api/manual/drafts`, so it needs a restart from current source before live UI registration can be verified. The direct Core CRM check did not depend on the gateway or Ollama.

After the owner restarted the agent, its health endpoint returned 200. A demo session searched and selected `CRM-000054` through `/api/manual/*`, listed `BA-000054` and `BA-000055` with exactly one default, and reached the manual draft route (malformed body correctly returned 400 without creating a draft). This was a live gateway check with no new business write. The browser access host remained unavailable, so rendered UI behavior was not rechecked in this follow-up.
