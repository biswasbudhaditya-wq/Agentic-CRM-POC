# P3-M7 task 7 — integrated verification

**Date:** 14 December 2026. **Scope:** integrated Advisor and regression verification on verified disposable PostgreSQL databases. No live demo data, migration, commit or push was changed.

## Requirement-to-test trace

| Requirement | Check | Result |
|---|---|---|
| Core owns eligibility, ranking and INR price | Six prespecified structured cases compare direct M5 `/product-matches` with session-scoped Advisor `/product-advisories`: status, ordered candidate references, leading offer and gross recurring price | 6/6 passed in deterministic model-offline mode; two prespecified no-match outcomes remained no-match |
| Advisory is read-only | Hash the complete rows of customers, billing accounts, audit events, quotes, product inventory, offerings and prices after scope selection and compare after direct matching and advice; assert quote/inventory counts unchanged | Unchanged for all six cases |
| Live model-to-Core path | Warm local `gemma4:e4b` separately, extract needs, require CSR confirmation, then read Core-ranked advice | Passed one live gateway scenario; model warm-up 9,582 ms, gateway trial 4,872 ms. These are technical timings, not CSR handling time |
| M2–M6 regression | M2 automated manual/gateway and UI recovery; M3 workspace; M4 catalog API; M5 API and browser; M6 schema and read/gateway/browser | Passed on disposable services. M1 account and PoC 1 confirmation, PoC 2 billing API and agent intake also passed |
| UI/build and Python regression | Frontend typecheck/build, 84 agent unit tests, JS syntax and diff whitespace | Passed |

The six integrated cases are ADV-01 (POST-499, ₹588.82), ADV-02 (first-period no match), ADV-03 (POST-299, ₹352.82), ADV-04 (PRE-349, ₹411.82), ADV-05 (FAMILY-899, ₹1,060.82) and ADV-06 (independent quota no match). Expectations are asserted independently of the two API responses. The fixture's second account is set to PREPAID only inside the disposable database. The integrated mode is deliberately **DETERMINISTIC**; it is not counted as six Gemma successes or as AI uplift. The prior [root-cause iteration-3 standalone score](P3_M7_ROOT_CAUSE_RERUN.md) remains a separate 30/30 business and 6/6 safety/fallback result in its combined guarded workflow. The [tasks 4–5 report](P3_M7_TASKS_4_5_VERIFICATION.md) retains cold and mismatched-warm live failures that safely returned `MODEL_UNAVAILABLE` at the eight-second cap.

Evidence: [integrated six-case log](../../integration-tests/evidence/poc3-m7-task7-integrated-20261214.log), [warmed live log](../../integration-tests/evidence/poc3-m7-task7-live-20261214.log), [regression first-pass JSON](../../integration-tests/evidence/poc3-m7-task7-regressions-20261214.json), [M2 automated rerun](../../integration-tests/evidence/poc3-m7-task7-m2-regression-20261214.log), [M5 browser rerun](../../integration-tests/evidence/poc3-m7-task7-m5-regression-20261214.log), and [M6 read/browser rerun](../../integration-tests/evidence/poc3-m7-task7-m6-regression-20261214.log). `integration-tests/poc3-m7-integrated.mjs` and `--poc3-m7-integrated` in `run-m4.mjs` make the parity check repeatable. All disposable databases and services were removed by their harnesses.

The first regression pass incorrectly invoked `--poc3-m2-browser`, an interactive demo command that waits for Enter. The external 180-second cap timed it out and briefly left a Vite preview lock, causing M5/M6 browser startup failures. The noninteractive `--poc3-m2-manual` mode and separate M5/M6 browser reruns passed. The first-pass failures remain in the JSON evidence and are not product failures.

**Limits:** This is a technical integrated gate with six paired cases and one warmed live gateway case. It does not measure CSR handling time or human usability, prove repeated live-model reliability, or replace the M13 comparative business panel. The PoC 2 first-lookup priority defect remains deferred and failed at its own gate. Task 8 handoff and independent human review remain open; M7 is not accepted yet.
