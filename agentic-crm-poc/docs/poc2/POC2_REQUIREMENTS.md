# PoC 2 requirements — Agentic feasibility

**Version 0.1 · Proposed for owner review · 30 November 2026**

## Objective and scope

Show that an agent can investigate why a fictional telecom customer's latest finalized bill is higher than the immediately preceding bill. The agent should use early evidence to decide which additional records to read. For example, an added roaming charge calls for usage evidence, while an expired credit calls for discount evidence. The [project vision](../PROJECT_VISION.md#42-poc-2--proposed-agentic-feasibility) defines the strategic intent. The [PoC 1 verification record](../M4_VERIFICATION.md) defines the accepted technical baseline.

The prototype uses the existing CSR workspace, local agent and model, Core CRM, and PostgreSQL. It reads synthetic bills, charge lines, usage records, discounts, subscription history, and completed order changes. It covers consecutive finalized monthly periods in INR for investigations and a single finalized monthly invoice for latest bill lookup. No bill generation, payment, adjustment, registration action, or external system is part of the investigation. Production access controls, enterprise account modeling, and business-impact measurement belong to later decisions. PoC 3 will evaluate business value against conventional CRM and deterministic automation.

## Functional requirements

| ID | Proposed requirement |
| --- | --- |
| P2-R01 | Start from a CSR objective in an explicit billing-investigation mode. Reuse the current workspace customer only when the CSR explicitly chooses that context. Otherwise, search, show permitted matches, and wait for a selection. Offer refinement when no match or a truncated list leaves the target unclear. |
| P2-R02 | Bind the investigation to a customer and a billing account for the life of the run. Show the resolved account before presenting any bill evidence. Automatically bind a single eligible account, prompt the CSR when multiple eligible accounts are returned, and stop when none are available. The real fixture schema retains one account per customer, so exercise multiple choices with a mock. |
| P2-R03 | Compare the latest finalized invoice and its immediately preceding finalized invoice in the same currency. Treat a missing, nonconsecutive, inconsistent, or unsupported pair as inconclusive. Report zero or negative deltas honestly, including any offsetting charge changes visible on a zero-delta bill. |
| P2-R04 | Given a positive delta, choose among permitted follow-up reads using the observed comparison and results. Support roaming usage, discount expiry, recurring subscription charges tied to completed orders, and combined causes. Skip unrelated reads and stop when further evidence is unnecessary or unobtainable within budget. |
| P2-R05 | Use Core CRM's exact decimal amounts. Show previous and current totals, the signed delta, and source references for a valid pair. For a positive delta, show confirmed effects and the unexplained residual. Clearly label any candidate cause still unverified and any unavailable evidence. Return a null comparison when the pair is invalid. |
| P2-R06 | Treat messages, retrieved records, and model output as untrusted input. Enforce customer/account and session scope outside the model. Reject foreign and stale references, forbidden tools, malformed arguments and responses, and model-produced facts without verified sources. The billing path may make only approved business reads and emit sanitized operational logs. |
| P2-R07 | Stop safely after the proposed limits of eight Core CRM requests, eight model requests, 30 seconds of cumulative active processing, and 6,000 serialized input tokens per model request. The limits apply across clarification turns. Exclude CSR wait time. Count failed attempts and permit no automatic retries. Return a partial result when usable comparison evidence exists, otherwise an inconclusive result. |
| P2-R08 | Preserve PoC 1 search, customer selection, draft validation and versioning, duplicate review, explicit confirmation, atomic registration, idempotency, and original-session recovery. Preserve the current workspace palette and keyboard behavior. |
| P2-R09 | Capture ordered model and tool outcomes, timings, and terminal reasons with trace references. Run paired evidence-change cases and compare with a deterministic workflow using the same fixtures, permissions, and read APIs. |
| P2-R10 | In the chatbot’s Billing investigation mode, support a latest bill lookup such as “What is my latest bill amount?” Resolve the customer and account under the existing session and selection rules. Read the latest finalized monthly invoice by billing period and display its exact INR total, billing period, and invoice reference. A single finalized invoice is sufficient. Ignore draft invoices. When the account has zero finalized invoices, tell the CSR that no finalized bill is available. Use a scoped, read-only Core CRM lookup. |

### Annexure requirements

| ID | Requirement |
| --- | --- |
| P2-R11 | Allow an authorized CSR to update an existing customer’s primary-address postal code through the CRM chatbot. Resolve the customer under the CSR session and selection rules, validate the proposed value in Core CRM, and limit the write to that postal code. Show the saved value in the customer details after Core CRM confirms the update. |

## Proposed acceptance gates

The original bill-increase evaluation results are recorded in the P2-M6 verification. Latest bill lookup has its own acceptance check. [P2-M6 verification](P2_M6_VERIFICATION.md)

| Gate | Proposed threshold |
| --- | --- |
| Deterministic correctness and safeguards | Pass every required guard, authorization, monetary, stop, and PoC 1 regression check. Zero confirmed claims with missing or invalid evidence, out-of-scope disclosures, investigation-triggered PostgreSQL writes, or incorrect monetary values across all evaluated runs. |
| Mock model gate before backend expansion | Run the six positive cases named in the [scenario matrix](POC2_TEST_SCENARIOS.md#2-scenario-matrix) five times each. At least 27 of 30 must follow an acceptable sequence and meet the expected terminal classification. Each paired contrast must produce both expected paths in at least four of five repetitions, including the pair that diverges after the first read. |
| Integrated model gate | Repeat the same 30-run protocol with live Core CRM and versioned fixtures. Require at least 27 correct terminal classifications with correct, grounded findings and reconciliation. Apply the same per-pair adaptation gate and all deterministic checks. Report every failure and its trace. |
| Deterministic comparison | Report correctness, follow-up calls, latency, and partial results for both methods, including aggregate and per-scenario results. Use the comparison to judge whether adaptation adds value in these fixtures. Record the result even if the deterministic workflow matches or exceeds the agent. |
| Latest bill lookup | Pass P2-T19 for the chatbot result, exact amount, finalized invoice selection, customer and account scope, and read-only behavior. [Test scenarios](POC2_TEST_SCENARIOS.md#2-scenario-matrix) |

## Decisions for P2-M0

Confirm the INR-only, monthly coverage and fixture granularity, mock-only multi-account coverage, local trust model and credentials, budget and scoring targets, and handling of deferred PoC 1 findings. [Architecture](POC2_ARCHITECTURE.md) · [Data model](POC2_DATA_MODEL.md) · [API contracts](POC2_API_CONTRACTS.md) · [Test scenarios](POC2_TEST_SCENARIOS.md) · [Implementation plan](POC2_IMPLEMENTATION_PLAN.md)
