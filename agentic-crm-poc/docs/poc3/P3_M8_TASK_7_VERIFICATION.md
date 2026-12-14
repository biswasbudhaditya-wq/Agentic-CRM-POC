# P3-M8 task 7 — integrated verification

**Date:** 14 December 2026. **Branch:** `poc3-development`. The panel used verified disposable PostgreSQL 17.12 databases and temporary service/browser processes. It did not write test orders to the live demo database.

## Requirement-to-test trace

| Requirement | Check and observed result |
|---|---|
| P3-T36–T38, T48; atomic capture and replay | `--poc3-m8-capture` passed on fresh and PoC 2 upgrade paths. Concurrent exact-key submissions created one order; changed key/body conflicted; consumed/expired/version-mismatched quote failed; injected history failure rolled back order, tasks and quote consumption; explicit same-key retry then succeeded. |
| Scoped current and original reads | Core original transaction, owned order, account list and customer order detail passed. Foreign transaction and owner/customer-scoped order reads returned 404. Original replay remained distinct from current order state. |
| Needs-bound trusted submission | `--poc3-m8-gateway` passed with Ollama offline: current quote review authorization, stale version conflict, exact replay, original transaction, current list/detail and cross-session transaction isolation. Model registry contains no order submission tool. |
| P3-T67–T68; browser recovery and expiry | `--poc3-m8-browser` passed exact quote review, keyboard focus, simulated committed write with lost response, saved transaction lookup, one acknowledged order, pending task timeline, desktop/390 px overflow, account list and expired quote disabled using a controlled browser clock. |
| Database invariants | One accepted gateway order, one submission transaction and one CONSUMED quote; zero non-PENDING tasks and zero product inventory rows. Customer, account, catalog offering and inventory counts matched before/after. Fresh and upgrade capture checks verified sealed graph, cycle rejection, same-quote items, restricted app role and no activation. All disposable databases/services were removed. |
| M1–M7 and PoC 1/2 regression | Passed M1 account/legacy confirmation, M2 manual/recovery, M3 workspace, M4 API/browser, M5 API/browser, M6 read/gateway/browser, M7 six-case deterministic parity and Advisor wizard, PoC 2 billing API/outage, scripted intake and browser. M1 includes PoC 1 read/registration checks. |
| Builds and static checks | Java 17 package, React production build, 84 FastAPI unit tests, JS syntax, OpenAPI YAML parse and `git diff --check` passed. |

Individual sanitized logs are under [`integration-tests/evidence/`](../../integration-tests/evidence/) as `poc3-m8-task7-<mode>-20261214.log`. The [M8 browser log](../../integration-tests/evidence/poc3-m8-task7-poc3-m8-browser-20261214.log), [capture log](../../integration-tests/evidence/poc3-m8-task7-poc3-m8-capture-20261214.log) and [gateway log](../../integration-tests/evidence/poc3-m8-task7-poc3-m8-gateway-20261214.log) are primary evidence. Screenshots are linked from [tasks 4–6 verification](P3_M8_TASKS_4_6_VERIFICATION.md).

The first M5 and M7 browser regression runs failed because their assertions targeted the retired quote detail component and copy. The quote and price rendered correctly. Assertions were updated to the current order review component; both tests passed on rerun. The failed first-pass outcomes remain visible in the earlier tool output, while the named log files contain the final passing reruns. An expiry review found that an OPEN quote could cross its timestamp while a page stayed open; the UI now disables confirmation at the timestamp and the browser expiry check passed. Core had already rejected expired quotes.

**Limits:** This panel does not measure CSR handling time, AI business uplift or repeated live Gemma reliability. The M7 live-model and historical PoC 2 priority defects remain in their prior reports. Independent human review and owner acceptance are separate gates. There is no M8 fulfilment or activation; M9 and M10 own those changes.
