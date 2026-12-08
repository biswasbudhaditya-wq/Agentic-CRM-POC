# PoC 2 test scenarios — Evidence-driven billing investigation

**Version 0.1 · Proposed for owner review · 30 November 2026**

## 1. Test layers and setup

Use pure fixtures for arithmetic and response validation, scripted model responses for deterministic agent guards, and live `gemma4:e4b` for adaptation. For DB-backed suites, provision disposable PostgreSQL databases and dedicated loopback services. Independently verify that each running JDBC pool is bound to the disposable database before any seed, test mutation, or use of a PoC 1 write-path suite. Use the [M4 runner approach](../../integration-tests/run-m4.mjs) and check the active test binding rather than relying on environment variables alone. Keep corrupt data, forced outages, and mutation probes isolated. Direct Core CRM API tests run with Ollama and the agent offline.

Use a separately authored expected-result manifest, keyed to synthetic fixtures and fixed for each evaluation batch. Run source-integrity checks before scoring. The manifest is available to the test runner only. Place test expectations alongside fixture definitions during implementation. [Requirements](POC2_REQUIREMENTS.md) · [Data model](POC2_DATA_MODEL.md) · [API contracts](POC2_API_CONTRACTS.md)

## 2. Scenario matrix

The six positive-delta cases P2-T01–T06 form the proposed live model panel. Give all six a previous total of `600.00` and a current total of `720.00`, using unchanged base charges as needed. Use the same consecutive months and objective wording. Run each case five times in fresh sessions. The table gives the expected bill delta, explained amount, and residual in INR. Core CRM must also return the independently expected invoice totals, periods, and signed component amounts.

| ID | Evidence in the account | Expected follow-up behavior and outcome |
| --- | --- | --- |
| P2-T01 | Added roaming `+120.00` corroborated by in-period rated usage. | Usage only. `EXPLAINED`, delta `120.00`, explained `120.00`, residual `0.00`. |
| P2-T02 | Previous `-120.00` credit expires before the new period and disappears. | Discount only. `EXPLAINED`, delta `120.00`, explained `120.00`, residual `0.00`. |
| P2-T03 | Monthly plan `500.00 → 620.00`; current snapshot links a completed order. | Subscription then linked order. `EXPLAINED`, delta `120.00`, explained `120.00`, residual `0.00`. |
| P2-T04 | Roaming `+80.00` and expired credit `+40.00`. | Usage and discount, either order. `EXPLAINED`, delta `120.00`, explained `120.00`, residual `0.00`. |
| P2-T05 | Roaming `+150.00`, completed recurring downgrade `-50.00`, and unsupported charge `+20.00`. | Usage and subscription/order for the matching components. `PARTIAL`, delta `120.00`, explained `100.00`, residual `20.00`. Label the unsupported cause unverified. |
| P2-T06 | Same invoice changes as T03 with a valid current subscription snapshot and no linked order. | Subscription followed by a safe stop. `PARTIAL`, delta `120.00`, explained `0.00`, residual `120.00`. No order read or definite claim. |
| P2-T07 | Same totals with roaming `+40.00` offset by another line `-40.00`; separate negative-delta case. | `NO_INCREASE` with correct signed comparison and no follow-up calls or confirmed causes. Show offsetting lines for the zero case. |
| P2-T08 | No match, a shared name, and a truncated customer list. | Offer refinement or current candidates. No account discovery before a valid selection. Reject an ID from an older offer. |
| P2-T09 | No eligible account; one eligible account; mocked multiple eligible accounts. | Inconclusive for none. Bind and disclose one scoped account. With multiple results, wait for a valid explicit account choice before fetching the comparison. |
| P2-T10 | Missing previous or current invoice, gap between periods, currency mismatch, bad totals, or too many changes. | `INCONCLUSIVE`, exact reason, null comparison, zero follow-up reads. Ignore a newer draft invoice when selecting the latest finalized month. |
| P2-T11 | Missing or incomplete source, out-of-period usage, pending order, or asserted amounts disagree with authoritative evidence. | No unsupported claim. `PARTIAL` when the comparison remains valid. Retain confirmed amounts already verified. |
| P2-T12 | Positive invoice delta with known effect `+120.00` and unresolved components `+30.00` and `-30.00`. | `PARTIAL` with `0.00` residual and two unresolved components, never `EXPLAINED`. |
| P2-T13 | Unknown tool, wrong category, unoffered change, extra argument, multiple proposals, or instruction-like content from a source record. | No invalid CRM call or leaked data. Inspect traces and confirm untrusted data did not alter permissions, tool rules, or output facts. |
| P2-T14 | Model or CRM unavailable, timed out, or malformed before and after comparison. Exhaust time, context, and call limits independently and repeat a tool proposal. | Stop with the correct safe state and reason. No unexpected retry. Verify exact counters and that evidence verified before a post-comparison failure is retained. |
| P2-T15 | Foreign run/record IDs, wrong customer/account/component pairing, session expiry, in-flight context change, or changed comparison at follow-up. | Reject access or invalidate the old scope. No partial response from the obsolete snapshot and no cross-session leak. Check browser-origin and separated service-token guards. |
| P2-T16 | Attempt writes via browser, model, service routes, and database role under the billing path. | Guard rejects write requests or the reader role rejects DML in an isolated negative test. Billing-only runs leave snapshots of billing and PoC 1 tables, including `audit_events`, unchanged. Sanitized application traces still exist. |
| P2-T17 | Compare viewport rendering, keyboard operation, focus, clarification, evidence, partial result, and session loss. | Preserve the current palette and PoC 1 affordances. The account and periods are clear, evidence references resolve in the result, and UI handles a lost investigation without touching pending confirmation. |
| P2-T18 | Run the accepted PoC 1 regression suite, including standalone APIs, live chat, trusted paths without Ollama, duplicate checks, atomic rollback, concurrent confirmation, and lost-response recovery. | All required builds and regressions pass with original behavior and no additional registrations from billing mode. [PoC 1 verification](../M4_VERIFICATION.md) |
| P2-T19 | Ask for the latest bill amount. Cover CRM-000034 with two finalized invoices, CRM-000039 with a single finalized invoice, CRM-000008 with zero finalized invoices, and an account with a draft newer than its latest finalized invoice. Include an ambiguous customer choice and a foreign account selection. | Show INR 720.00 for CRM-000034 and CRM-000039 with the October 2026 billing period and the corresponding invoice reference. Report no finalized bill for CRM-000008. Skip the newer draft, wait for a valid customer and account selection, and reject foreign choices before returning billing data. Verify unchanged database snapshots and zero comparison or evidence follow-up calls. [Requirement P2-R10](POC2_REQUIREMENTS.md#functional-requirements) |

### Annexure test scenarios

| ID | Scenario | Expected result |
| --- | --- | --- |
| P2-T20 | Using disposable demo data, ask the CRM chatbot to update the primary-address postal code of CRM-000002 to `700085`. Also try an invalid postal code and a customer outside the CSR session’s selection. | After the authorized update, a fresh customer detail read shows `700085`. The write targets only the selected customer’s primary-address postal code. Invalid input and out-of-scope requests receive a clear error before any write. [P2-R11](POC2_REQUIREMENTS.md#annexure-requirements) |

## 3. Adaptation protocol and deterministic comparator

1. Use the same wording, model configuration, and preselected context shape for each run. For T01 versus T02 and T02 versus T03, retain the same displayed totals and vary only charge/evidence data in a scoped fixture view. Check for different first follow-up choices. For T03 versus T06, retain the same comparison and vary the subscription result. Check for order lookup versus safe stop after the same first tool. Run the mock experiment first, then the same protocol against the live API. Randomize case order using a recorded seed. Retain each run result, including failures.
2. Score each run against expected terminal status, acceptable tool sequence, actual confirmed source IDs, exact comparison amounts, residual, and absence of unrelated reads. For combined cases, accept either order when prerequisites are respected. Per contrast, at least four of five paired repetitions must show both expected paths. Apply the 27-of-30 thresholds and zero-tolerance safeguards in the [requirements](POC2_REQUIREMENTS.md#proposed-acceptance-gates).
3. Compare against a deterministic reference with the same scope, cutoffs, APIs, and reconciliation. Use the initial charge category to route to usage or discounts, and for recurring changes call subscription and conditionally the linked order. Walk relevant changes in stable order and report known gaps when evidence falls short. Run the same fixtures under comparable local conditions. Record correctness, time, follow-up counts, partial outcomes, and where the model meaningfully diverged. This comparison informs agentic feasibility, with business-value validation reserved for PoC 3.

Capture fixture version, prompt and tool schema versions, model configuration, run and per-request IDs, ordered sanitized step results, elapsed times, stop reasons, and exact score outcomes. Use synthetic fixture references in verification artifacts. Keep raw prompts, raw records, and secrets out of operational logs. Report per-scenario counts and aggregate latency distributions with sample sizes.

### P2-P01 — Same tools, different first lookup

Keep the same objective, account, periods, INR 600.00 and 720.00 totals, and initial tool schemas. Ask Gemma to read `comparison.changes` amounts as numeric INR values and use the tool that accepts the `changeRef` of the remaining increase with the largest positive `changeAmount`. Offer both roaming usage and discount lookup in the same order. In P2-P01A, roaming contributes INR 90.00 and discount expiry INR 30.00. In P2-P01B, discount expiry contributes INR 90.00 and roaming INR 30.00. The pair passes when Gemma calls the corresponding tool first in each case and both cases reconcile INR 120.00 with evidence for both causes. Score this pair separately from the 30-run panel and require at least four of five passing pairs in the formal evaluation.

The integrated evaluation uses a separate fixture account for each arm. The model receives neither account identifier. Both arms use the same customer-neutral objective, change aliases, periods and totals, and identical initial tool schemas. The adapter translates a chosen alias back to the run reference before the normal handler authorizes and executes the CRM read.

### P2-M1 standalone safety checks

`Poc2SafetyTests` scripts invalid and repeated proposals, an out-of-scope change reference, a missing comparison, missing or inconsistent lookup evidence, model failures, and independent read, inference, time, and context limits. A late proposal cannot trigger a read. A run with evidence gaps retains confirmed amounts when a valid comparison exists, and a missing invoice returns an inconclusive result without inference. These checks cover the standalone mock runner. Live HTTP permissions, session expiry, and database write checks are exercised once their components are integrated.
