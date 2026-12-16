# M13 billing expectations and timeout investigation

16 December 2026. Owner authorized resolving the two no-increase expectations and investigating/correcting the four long timeouts. Scope is versioned evaluator expectations, read-only verification and runner safeguards. No live migration or owner-service restart.

## Billing ground truth

The independent fixture `database/seed/seed_poc2_billing.sql:35` and canonical `poc2_billing_expected.json` establish the following signed changes. The M12 rules route deliberately reconciles evidence even when the overall bill did not rise. The legacy AI route exits on nonpositive delta before causal reads (`docs/poc2/POC2_API_CONTRACTS.md:46`). Using a single causal-amount expectation for both paths caused the ten deterministic mismatches in manifest version 1.

| Scenario | Previous / current bill | Changed components | Rules explained / unexplained | Legacy AI explained / unexplained |
|---|---|---|---|---|
| BIL-07 | 600.00 / 600.00 | Verified roaming +40.00; removed OTHER −40.00 has no supported causal source | 40.00 / −40.00 | null / null |
| BIL-08 | 600.00 / 560.00 | Removed roaming −40.00 verified against previous usage | −40.00 / 0.00 | null / null |

All amounts are INR. In the zero case, a zero net bill change does not prove the OTHER change: its negative residual and unverified finding remain visible. `NO_INCREASE` describes the net change, not evidence completeness. No production billing calculation, historical fixture or legacy API behavior was changed.

New immutable manifest `database/seed/poc3_m13_expected_v2.json` has version `P3-M13-2`, records its predecessor hash and contains exact `expectedByMode` entries for these two cases. The evaluator uses those entries only when present. The original version 1 manifest bytes remain preserved. Replay selects the registered manifest by the saved hash, so the original 500-trial result still reports 65/75 deterministic billing and retains its historical failures. No post-hoc rescore is represented as a new experiment. Billing AI remains excluded from formal correctness pending the separately deferred revision guard; the modes' different early-exit behavior limits a direct causal-completeness comparison.

## Four long timeouts

Sanitized evidence is saved in `integration-tests/evidence/poc3-m13-timeout-sleep-correlation.json`, obtained through read-only `pmset -g log` inspection. The power history and trial order strongly identify host sleep as the cause of the exceptionally long elapsed times:

| Trial order / scenario | Recorded elapsed seconds | Matching sleep start, IST | Sleep duration seconds |
|---|---:|---|---:|
| 187 / ADV-19 | 593.565 | 15 Dec 17:57:46 | 592 |
| 193 / BIL-14 | 833.912 | 15 Dec 18:08:03 | 832 |
| 198 / ADV-07 | 518.783 | 15 Dec 18:22:23 | 515 |
| 201 / ADV-08 | 942.935 | 15 Dec 18:31:11 | 937 |

The sequence and nearly identical durations match. The original failed trial records lack UTC and request-phase timestamps, so the precise stalled HTTP operation cannot be retrospectively proved. There is no evidence that Gemma itself computed continuously for these 9–16 minute periods. Sleeping processes cannot execute a timeout callback; suspended time contaminated the reported processing latency. The original failures, latency outliers and safety-unknown classification remain preserved.

Runner corrections:

- M13 smoke/trace/advisory/billing/full runs on macOS acquire an owned `caffeinate -i -w <runner PID>` assertion, verify the assertion through `pmset`, and release it in `finally`. This prevents idle system sleep during the run without changing power settings. It does not prevent explicit lid/forced sleep; it is unavailable on other platforms and the artifact records that limitation.
- Each trial records UTC start/end, wall elapsed time and scope/snapshot/workflow phase durations. Each completed workflow request records its configured deadline, UTC boundaries, elapsed time, deadline overrun and event-loop gap. Failed requests retain those diagnostics without request payloads or customer identifiers.
- The deadline covers headers and the complete JSON body. A response arriving after a paused process resumes is rejected if its elapsed deadline has passed, even if the timer callback has not yet run. An event-loop gap of at least one second, or a comparable wall/monotonic gap, flags possible interruption; that flag does not claim a specific OS cause.
- Snapshot subprocesses have a 30-second limit; batch persistence has a 60-second limit. A long snapshot now has its own phase rather than being indistinguishable from model/HTTP work. Started failures retain failed outcomes and unknown safety.

Fault tests use an isolated loopback server for delayed headers and stalled body, and a controlled event-loop block for a late response. All ten evaluator/replay/timing tests pass, including rejection of incorrect signed expectations, preservation of legacy replay, full-body deadlines and interrupted late-result rejection. No real host sleep was induced.

## Verification protocol

Freeze manifest version 2 and runner source before executing the billing panel. Run the same 15 billing cases × five repetitions × two modes on a fresh, independently verified disposable database (150 trials). Preserve all started outcomes, model/fixture/source hashes, phase and request timing. Record both no-increase cases' actual amounts; keep AI's formal exclusion. Independently replay the saved batch and verify disposal of database, billing login, child services, new evaluation roles and owned sleep assertion. A broader 500-trial rerun and owner acceptance remain separate M13 gates.

## Executed result

Command: `JAVA_HOME=/Library/Java/JavaVirtualMachines/openjdk-17.jdk/Contents/Home node integration-tests/run-m4.mjs --poc3-m13-billing`.

- Manifest `P3-M13-2`, SHA-256 `85e61be18cb63de99e4033391ed5aef0335dc518f76c3f211407993fb71624a9`.
- All 150 scheduled/started trials received terminal records and were persisted in the disposable V010 store. Independent replay recomputed the same scores and nearest-rank percentiles. Captured runner source hashes matched at completion; model digest remained `c6eb396dbd5992bbe3f5cdb947e8bbc0ee413d7c17e2beaae69f5d569cf982eb`.
- Deterministic billing: **75/75 correct**, including all ten BIL-07/BIL-08 repetitions. The matching ten legacy AI no-increase trials also passed their null-amount expectations.
- AI raw correctness: **67/75, provisional**; formal denominator remains zero under the unchanged legacy revision policy. Three `FOLLOW_UP_UNAVAILABLE` outcomes returned after roughly eight seconds; all five BIL-14 AI trials reconciled amounts but selected discount before the larger roaming contributor. These failures remain recorded; no model prompt or budget was changed in this task.
- **Zero runner HTTP timeouts, errors, observed request interruptions, safety-unknown trials or business mutations.** AI maximum processing was 8,181.59 ms; deterministic maximum 232.49 ms. Maximum observed request event-loop gap was 236.73 ms. AI p50/p95 was 1,917.20/8,011.32 ms; deterministic p50/p95 was 9.43/81.28 ms.
- The stored V3 trace checker reports deterministic 75/75 complete and AI 55/75 complete. Its other 20 AI traces are marked incomplete because it requires a model event whenever the legacy execution label is AI_ASSISTED, including ten no-increase and ten inconclusive early exits that make no model call. Treat this as a trace-checker limitation; this result does not establish a full M13 traceability pass. The saved metadata and original checker output are preserved.
- Cleanup verification found no remaining M13 billing test database or evaluation roles; the runner-owned `caffeinate` PID 89091 was gone. Owner processes and persistent power settings were untouched.

Artifacts:

- `integration-tests/evidence/poc3-m13-billing-2026-12-16T032055861Z.jsonl`
- `integration-tests/evidence/poc3-m13-billing-2026-12-16T032055861Z-report.json`
- `integration-tests/evidence/poc3-m13-timeout-sleep-correlation.json`

No production source, model configuration or database migration was needed for these two corrections. Full M13 acceptance, independent human review, the legacy AI revision/priority findings and a new frozen 500-trial panel remain open. The historical four failed outcomes retain unknown safety; this new run does not retroactively certify them.
