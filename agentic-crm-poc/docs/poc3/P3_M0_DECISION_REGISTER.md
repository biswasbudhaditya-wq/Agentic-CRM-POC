# PoC 3 M0 owner decisions

**Recorded:** 10 December 2026. **Source baseline:** `78700072b416ae6c34f7cb4d7aab1f4a44f6b6b8` on `poc3-development`.

The owner approved the following M0 decisions and authorized P3-M1. M1 tasks 1–3 were implemented first; the owner then authorized tasks 4–7 (account APIs, access/telemetry checks, verification and review). Approval does not authorize a commit, push, subsequent milestone, or unrelated defect remediation.

| ID | Approved direction |
|---|---|
| M0-01 | Preserve V001/V002. Use V003 for multiple billing accounts; split quotes into M5, order plus initial task graph into M8, executor records into M10, and use later migration numbers through V010 for evaluation. |
| M0-02 | Each customer with accounts retains exactly one default. Legacy customer detail selects it explicitly; registration still creates one default account atomically. |
| M0-03 | Core CRM binds order confirmation to the exact reviewed quote and configuration version, including standalone callers. |
| M0-04 | One billing account per order. Subscriptions on different accounts require separate orders. |
| M0-05 | Use stable TMF648 v4 for the quote reference; retain the selected stable versions and document local operation/representation deviations. No conformance claim. |
| M0-06 | Use the proposed comparative automated panel and separate human-trial method; freeze exact thresholds and expected results before scored runs. |

All seven outstanding PoC 2 findings remain open for end-phase review and correction. Until then, write tests must use independently verified disposable database bindings, and the failed Gemma priority gate remains failed. Findings overlapping later milestone requirements or evaluation must remain visible in those gates; no passing result may be inferred from deferral.

The four pre-existing untracked files at the workspace root and under `docs/poc2/` are outside the P3-M1 change boundary. No existing user work is to be overwritten. The V003 physical design is scoped to the approved M1 account/default behavior; later API, UI, quote, order and evaluation decisions remain for their milestones.
