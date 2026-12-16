# P3-M12 task 3 — finalized invoice views

15 December 2026. Owner reported tasks 1–2 complete and authorized task 3. This is author-side verification; independent review and owner acceptance remain open.

## Delivered

- Core CRM exposes customer/account-scoped finalized invoice list with bounded period cursor and detail with signed component lines. It uses the existing separate billing read credential and repeatable-read pool. Draft and foreign-account invoice IDs return 404. List and detail reject mismatched line totals. Existing latest-bill and comparison routes were not changed.
- FastAPI derives customer and account from the selected demo session, validates Core responses and checks selection version before and after each read. No AI model, trusted business write or new database grant is involved.
- `/poc3/billing` shows latest finalized amount, a paged historical list and read-only line detail. It clears old data on context changes and labels the records as historical synthetic billing, separate from product-order fulfilment.

## Verification

| Check | Observed |
|---|---|
| JDK 17 Maven package | Passed. |
| UI `npm run build` | TypeScript and Vite passed. |
| Python agent unit discovery | 92 tests passed. |
| `JAVA_HOME=... node integration-tests/run-m4.mjs --poc3-m12-invoices` | Passed on a newly created and JDBC-verified disposable PostgreSQL 17.12 database with V001–V003_1 and PoC 2 billing seed. Separate billing login and pool binding were verified; test services, database and login were removed. |
| Core/gateway API | Multiple and zero finalized invoices, descending pagination, a `-120.00` discount line and exact line totals, draft exclusion, foreign account and invalid credential rejection, stale gateway context, and unchanged invoice row count passed. |
| Headless Chrome | Selected-account list/detail, draft exclusion, empty account, scope switch and desktop/390 px no-overflow passed. |
| `JAVA_HOME=... node integration-tests/run-m4.mjs --poc2-m4-intake` | Existing scripted PoC 2 billing intake and follow-up regression passed: 31 HTTP checks on a separate disposable database. |
| OpenAPI YAML parse and `git diff --check` | Passed. |

Screenshots: [desktop detail](../../integration-tests/evidence/poc3-m12-invoice-detail-desktop.png), [390 px detail](../../integration-tests/evidence/poc3-m12-invoice-detail-390px.png).

## Limits

This task provides traditional invoice reads only. Targeted billing objectives, reusable rules comparator and AI comparison modes remain later M12 tasks. No live demo server was restarted and no live database record was changed by this implementation. M12 changes are uncommitted. Historical PoC 2 comparison findings retain their existing disposition.
