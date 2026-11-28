# Agentic Telecom CRM PoC Implementation Plan

Start with M0 to establish development readiness. The PoC demonstrates CRM-backed customer search and explicit registration of an individual customer with a primary address and one automatically created default billing account. The current baseline places account creation in Core CRM's local database transaction. Enterprise billing ownership, additional addresses and accounts, and restart recovery across sessions remain design questions from the enterprise review. Escalate any decision that changes the agreed schema or contract before implementing the affected work.

## Development readiness · M0

| Check | Evidence to record |
| --- | --- |
| Local toolchain | Verify the actual versions of the JDK, Maven, Python, Node, npm, PostgreSQL, and Ollama. Record the compatible versions chosen for the build. Java, Maven, Python, Node, npm, and Ollama were found on PATH during planning. PostgreSQL CLI tools were absent from PATH. Check for a local installation or approved local setup. |
| Local services and data | Confirm loopback ports, local database access, available memory and disk, and how to configure local credentials through environment variables. Prepare isolated database fixtures using fictional data only. |
| Model capability | Verify that `gemma4:e4b` is installed and returns a structured `search_customer` call with the expected fictional arguments. Record the observed output, including any limitations. Run a small registration and missing-field probe before relying on model-driven registration. |
| Baseline and source control | Identify the active Git branch and repository root, account for existing user files, and confirm the documents under `docs/` as the working baseline. Record any material inconsistencies that affect the next milestone. |
| Verification scope | Use the acceptance criteria in [REQUIREMENTS.md](REQUIREMENTS.md) and [ARCHITECTURE.md](ARCHITECTURE.md) together with [TEST_SCENARIOS.md](TEST_SCENARIOS.md). Expand the runnable test coverage as each layer is built. |

M0 exit evidence includes the runtime inventory, local service readiness, the observed model probe, and any remaining blockers or decisions. Record development commands in [README.md](../README.md) as they become runnable.

### M0 evidence · 28 November 2026

| Check | Observed result |
| --- | --- |
| Machine | Apple Silicon, 16 GiB RAM, about 45 GiB available on the workspace volume. |
| Java and Maven | Default `java` reports 17.0.19. Maven 3.9.16 used JDK 26.0.1 by default. Maven reported JDK 17.0.19 when launched with `JAVA_HOME` set using `/usr/libexec/java_home -v 17`. Java 17 and Spring Boot 4.2.0 are agreed for M1. |
| Python and frontend | Python 3.9.6, Node 24.16.0, npm 12.2.3. Confirm compatibility with the selected framework versions before pinning dependencies. |
| Git and ports | The workspace root contains the Git repo on branch `main`, with no initial commit. The project and reference files are untracked. Ollama listens on 11434 and PostgreSQL now listens on IPv4 loopback port 5432. |
| PostgreSQL | Installed Homebrew PostgreSQL 17.12 and started it manually on `127.0.0.1:5432`. Created `agentic_crm_poc` and verified access. The dedicated `agentic_crm_app` role uses SCRAM authentication. Verified successful login, wrong-password rejection, and denial of access to another database. Datasource environment variables are wired in the backend configuration. Verify application startup after scaffolding M1. |
| Ollama | Local server 0.32.5 responded on port 11434. Installed `gemma4:e4b` advertises native tools and returned structured calls in all three probes. |

| Fictional probe | Observed result |
| --- | --- |
| Search for Rahul Das | `search_customer` returned `{"name":"Rahul Das"}` as expected. Ollama reported 10.42 s. |
| Full registration for Meera Rao | `prepare_customer_creation` returned the supplied mobile, identity reference, and address, but omitted the supplied `fullName`. Ollama reported 2.66 s. |
| Registration with only a name | `prepare_customer_creation` returned only `attributes.fullName = "Asha Sen"` as expected. Ollama reported 1.13 s. |

The three probes offered one relevant tool at a time, with thinking disabled and temperature set to zero. They verified model output without executing the tools or writing CRM data. Carry the omitted-name case into M2 regression coverage. CRM must report missing required fields and keep an incomplete draft ineligible for confirmation.

## Phase sequence

| Phase | Build | Exit evidence |
| --- | --- | --- |
| M0 — Development readiness | Confirm the toolchain, local service setup, design baseline, and model behavior. | Readiness checks recorded. Dependencies and decisions that affect implementation are visible. |
| M1 — Standalone Core CRM | Build PostgreSQL migrations and fixtures, then Spring Boot search, details, drafts, duplicate review, confirmation, and transaction status. | Run Core CRM tests with the agent and Ollama offline. Prove draft ownership, stale version rejection, duplicate prevention, atomic rollback, and one customer, primary address, and account per successful registration. |
| M2 — Agent service | Add FastAPI sessions, the Ollama adapter, tool validation, structured results, and trusted confirmation and duplicate-review handlers. | Through HTTP, verify allowed tools, invalid arguments, session isolation, dependency failures, and trusted actions that bypass the model. |
| M3 — Chatbot | Build the Ink Wash interface, search and detail views, the address and duplicate-review flows, and explicit confirmation and recovery states. | Verify CRM-backed rendering, loading and error handling, duplicate submission prevention, and stable recovery identifiers. Show that chat text alone cannot create a customer. |
| M4 — End-to-end verification | Run the full workflow with fictional fixtures, including concurrent submissions and a lost confirmation response. | Match UI results to API responses and stored records, verify rollback and one account per registration, and record correlation IDs and observed timings. Document what the tested workload demonstrates. |

M4 completed on 29 November 2026. The [verification record](M4_VERIFICATION.md) contains the browser, API, database, trace, and sign-off evidence.

## Milestone handoff

At the end of each phase, record the changes, test commands and outcomes, review findings, outstanding approvals, and next phase in [MEMORY.md](../MEMORY.md). Apply the code review and quality gate in [AGENTS.md](../AGENTS.md). Present findings for approval before remediation and request explicit human approval before committing.
