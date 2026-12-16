# P3-M12 tasks 4–6 — targeted billing rules

15 December 2026. Owner authorized implementation after reporting tasks 1–2 complete. This is author-side verification; independent review and owner acceptance remain open.

## Delivered

- Selected-session `POST /api/billing-analyses` accepts structured full, category, gap or recorded-line hypothetical objectives. It derives customer/account from the workspace and checks context version. It makes zero model calls and uses only the existing isolated billing reader.
- The PoC 2 `EvidenceLedger` validates the same roaming, discount, subscription and linked-order sources, and computes exact signed explained/unexplained amounts. A category focus changes read priority but retains every changed component for complete reconciliation. Gaps identify unresolved components, attempted outcome and expected source type; a zero residual with unresolved components stays `PARTIAL`.
- The supported hypothetical excludes all current-period recorded category line amounts with decimal arithmetic, including unchanged lines. It is labeled separately from actual invoice, rating and future charges. Final comparison and invoice-detail re-reads detect changed source data before releasing findings; a changed same-ID invoice or same-total changed lines yield `INCONCLUSIVE` without published comparison/evidence or hypothetical.

## Verification

| Check | Observed |
|---|---|
| Python unit discovery | 94 tests passed, including same-ID comparison change and same-total invoice-line change rejection. |
| `JAVA_HOME=... node integration-tests/run-m4.mjs --poc3-m12-invoices` | Passed on a JDBC-verified disposable PostgreSQL 17.12 database and separate billing login; all services, login and database cleaned up. |
| Rules API cases | Full CRM-000031 comparison `EXPLAINED`, signed delta `120.00`, model calls 0; targeted roaming focus delta `120.00`; arithmetic removal of recorded roaming `600.00` hypothetical current and `0.00` hypothetical delta. Excluding all OTHER lines, including the unchanged base charge, yields `120.00` hypothetical current and `-480.00` delta. CRM-000043 remains `PARTIAL` with `0.00` residual and two unresolved OTHER components. Invalid objective/category, stale context and foreign origin rejected. Billing table counts unchanged. |
| Existing PoC 2 scripted billing intake | 31 HTTP checks passed on a separate disposable database during task 3; new rules route does not alter the legacy handler. |

## Limits

The route is structured and backend-only in this slice. Task 7 must expose the objectives and result labels in the CSR billing UI and run desktop/narrow checks. The hypothetical supports only exclusion of *recorded* current-period category amounts; it cannot model taxes, future rating or plan changes. The historical Gemma priority gate remains failed and is not changed by deterministic ordering. No live processes or records were changed, and M12 work remains uncommitted.
