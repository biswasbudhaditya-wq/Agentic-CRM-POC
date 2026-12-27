# Agentic Telecom CRM PoC 2 release summary

**Source baseline:** `poc2-development` at `ceeaf888eb0dcd451b43937e1a23b3eb8aabbd4c` · **Summary date:** 9 December 2026 · **Release status:** Review complete; release sign-off and tag pending

## Outcome

PoC 2 adds a local, fictional-data billing workspace to the accepted PoC 1 customer-search and registration demo. A CSR can select an existing customer and billing account, investigate a bill increase, and see an exact INR reconciliation supported by scoped Core CRM evidence. The CSR can also ask for the latest finalized bill and see its amount, period, and invoice reference. Billing investigations and bill lookups are read-only. PoC 1 registration, explicit confirmation, and recovery remain available.

The project source, migrations, synthetic fixtures, tests, contracts, and sanitized verification evidence were committed and pushed on `poc2-development`. This source publication did not close the open acceptance gate or constitute release sign-off. The separate top-level architecture draft and PDF were outside the commit scope. [Implementation plan](POC2_IMPLEMENTATION_PLAN.md) · [Source commit](https://github.com/biswasbudhaditya-wq/Agentic-CRM-POC/commit/ceeaf888eb0dcd451b43937e1a23b3eb8aabbd4c)

## Delivered scope

| Area | Delivered behavior |
| --- | --- |
| Billing data and Core CRM | Versioned billing tables and 15 synthetic INR scenarios; a separate read-only billing database role; customer, account, invoice-comparison, and evidence routes with scope checks. |
| Agent | Session-bound customer and account selection; bounded Gemma follow-up tools; server-side evidence checks and signed monetary reconciliation; partial or inconclusive outcomes when evidence or dependencies are unavailable. |
| CSR workspace | Explicit Billing mode, customer and account choices, evidence references, restart actions, keyboard support, and responsive rendering. |
| Latest bill lookup | Scoped read of the newest finalized monthly invoice, including accounts with only one finalized invoice; a clear empty result when none exists. Draft invoices are ignored. |
| PoC 1 compatibility | Customer search, draft and duplicate review, atomic registration, explicit confirmation, and same-session recovery remain covered by regression checks. |

[Requirements](POC2_REQUIREMENTS.md) · [API contracts](POC2_API_CONTRACTS.md) · [Architecture](POC2_ARCHITECTURE.md)

## Verification

The [P2-M7 verification and review report](P2_M7_VERIFICATION.md) is the formal release-review evidence for the bill-increase implementation. It records clean builds, the full PoC 1 regression, browser and outage checks, database safeguards, and a fresh seeded comparison of Gemma with fixed rules. Both core panels scored **30/30**; the three original adaptation contrasts scored **5/5** each. The same-tool first-lookup priority contrast scored **0/5** against a **4/5** gate, so the adaptation gate remains unmet. All ten priority trials still reconciled the full INR 120.00 with zero residual and no billing writes. [P2-M6 evaluation](P2_M6_VERIFICATION.md)

The latest bill lookup was added after that P2-M7 baseline. Its follow-up verification passed P2-T19, including single and multiple finalized invoices, a newer draft invoice, no finalized invoice, ambiguous customer choice, foreign account choice, and unchanged database snapshots. The follow-up recorded clean builds, 55 agent tests, 117 standalone billing API checks, 31 scripted intake checks, four live bill-increase cases, Chrome workspace checks, and the full PoC 1 M4 regression. A live demo returned INR 720.00 for the single-invoice customer CRM-000039. [Follow-up verification](POC2_IMPLEMENTATION_PLAN.md#follow-up-functionality) · [Test scenarios](POC2_TEST_SCENARIOS.md)

Before the 9 December source commit, the 55 agent tests, five evaluator tests, TypeScript and Vite production build, and Maven backend package also passed. The 30-trial formal evaluation was not rerun after the latest bill feature; the follow-up checks above cover that change. [Reproduction commands](../../README.md)

## Open findings and limits

| Severity | Finding and current effect |
| --- | --- |
| Acceptance gate | Gemma chose roaming first in all same-tool priority pairs, including cases where discount expiry contributed more. The 0/5 result remains below the 4/5 gate. |
| Medium | An in-place correction of a finalized invoice could change a comparison while retaining its invoice ID; a later follow-up could then be combined with an earlier agent finding from a different comparison revision. |
| Medium | Direct standalone confirmation smoke scripts do not independently verify that their HTTP and SQL targets refer to the same disposable database. The integrated runner does verify both bindings. |
| Medium | Losing the original session during a pending confirmation can leave that browser tab's workspace locked. Same-session recovery passed. |
| Low | Chrome's isolated profile cleanup hit an `ENOTEMPTY` race once in a supplemental outage run. |
| Low | The PoC 1 confirmation review does not tell the CSR that a default billing account will be created. |
| Low | A decoded NUL in PoC 1 direct search can reach PostgreSQL and surface as HTTP 500. The new billing search rejects control characters. |

These findings were recorded for later review; no remediation or release acceptance is claimed here. See [P2-M7 review findings](P2_M7_VERIFICATION.md#4-review-findings) and [PoC 1 deferred findings](../POC1_RELEASE_SUMMARY.md#known-limitations). Post-registration customer updates, starting with primary-address postal code, are deferred to the future annexure phase. [Annexure plan](POC2_IMPLEMENTATION_PLAN.md#future-annexure-phase)

## Release handoff

The PoC 2 source is published on `poc2-development`. Release sign-off, a release tag, and any promotion to `main` remain separate decisions. Recheck affected tests after approved fixes to the open findings. [P2-M7 release handoff](P2_M7_VERIFICATION.md#5-release-handoff)
