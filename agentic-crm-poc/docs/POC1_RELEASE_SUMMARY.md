# Agentic Telecom CRM PoC 1 release summary

**Release candidate** `poc1-v0.1.0` · **Closure** 29 November 2026

## Outcome

PoC 1 demonstrated end-to-end technical feasibility with fictional data on a local machine. A CSR can search for a customer through the chatbot, view CRM-backed details, and explicitly confirm a versioned registration draft. Core CRM creates the customer, primary address, and default billing account in one PostgreSQL transaction. The CSR can recover an uncertain confirmation from the original session.

| Milestone | Closure evidence |
| --- | --- |
| M0 · Development readiness | Verified the local toolchain and Gemma native tool calling. |
| M1 · Standalone Core CRM | Verified search, draft validation, duplicate rules, and atomic registration through the CRM API. |
| M2 · Agent service | Verified session ownership, allowlisted tool calls, trusted actions, and structured dependency errors. |
| M3 · Chatbot | Verified Ink Wash rendering, keyboard interaction, draft review, explicit confirmation, and recovery after refresh in Chrome. |
| M4 · End-to-end verification | Verified the complete flow, simultaneous confirmations, rollback, lost-response recovery, database assertions, and correlation traces. |

M0 through M4 are complete. The user accepted M4 verification from an architectural perspective. The [M4 verification record](M4_VERIFICATION.md) is the final test evidence. It documents local timings, database assertions, and the workload verified.

## Known limitations

| Deferred finding | Effect in PoC 1 |
| --- | --- |
| Standalone smoke-test database targeting | The standalone draft and confirmation scripts accept separate HTTP and SQL targets. A mismatch can send fixture writes to the regular PoC backend. The [M4 runner](../integration-tests/run-m4.mjs) provisions dedicated services and verifies their database binding before smoke-test writes. |
| Session loss during an unresolved confirmation | If the original agent session expires or is lost, the pending confirmation reference is retained. In that browser tab, the pending record can continue to disable chat and search after starting a new session. |
| Default billing account disclosure | Confirming a registration creates the default account automatically. The review card omits this side effect, and the CSR first sees the account in the success result. |
| NUL handling in search | A decoded NUL in a direct Core CRM name or customer-reference search can reach PostgreSQL as invalid text and surface as HTTP 500. |

## Proposed Git release

| Item | Proposal |
| --- | --- |
| Branch | `main` |
| Initial commit | `Release Agentic Telecom CRM PoC 1` |
| Annotated tag | `poc1-v0.1.0` |
| Initial commit scope | The `agentic-crm-poc/` source, tests, and deliverable documentation. Review the separate top-level architecture draft and PDF for publication independently. |

Commit, tag, and push each require explicit approval. See the [README](../README.md) for reproduction and the [implemented architecture](ARCHITECTURE.md) for system boundaries.
