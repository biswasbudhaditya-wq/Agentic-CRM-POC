# P3-M7 task 6 — Product Advisor wizard

**Date:** 14 December 2026. **Scope:** owner-authorized UI-07 wizard in the existing PoC 3 React workspace. No new dependency, Core CRM source change, migration, commit, push or demo database write.

The new `/poc3/advisor` screen offers conversational needs extraction and a structured confirmation form for account type, 1–4 line data requirements, optional OTT, shared data, independent quota, roaming and gross budget basis. Model suggestions are labeled unconfirmed and never matched until the CSR confirms the form. The screen shows model outage and manual fallback, Core-ranked candidates, exact recurring and first-period gross prices, alternatives, no-match and bounded/invalid outcomes. Editing needs hides stale candidates and price review until a new confirmation and match. A CSR can switch explicitly to the existing deterministic match screen. Quote preview rechecks Core price; the separate Save button sends the run/version binding through the trusted quote route. It does not order or activate a subscription.

The browser API validator now checks advisory responses. The workspace validator accepts the current advisory summary. The existing M5 quote helper accepts optional advisory binding without changing manual matching behavior. The wizard uses the established Ink Wash palette and shared price table.

Verification:

- `npm run build` passed TypeScript typecheck and Vite build.
- `node integration-tests/run-m4.mjs --poc3-m7-wizard` passed on a verified disposable PostgreSQL/Core CRM binding with the model deliberately unavailable. The browser selected a real fictional account, showed safe model fallback, confirmed structured needs, matched POST-499 at ₹588.82/month and ₹647.82 first period, cleared its candidate after a ₹500 correction, showed no match, restored the ₹600 need, previewed price and explicitly saved one draft quote. Customer/account/product-inventory counts stayed fixed; only the explicit quote POST created one quote. Database and services were removed.
- Desktop and 390 px screenshots: [desktop](../../integration-tests/evidence/poc3-m7-advisor-desktop.png), [390 px](../../integration-tests/evidence/poc3-m7-advisor-390px.png). Both had no document horizontal overflow. Existing M5 quote gateway/browser regression passed after navigation and workspace changes.

The local agent and built frontend must be restarted or refreshed to serve this code. A live Gemma-to-Core gateway path was verified in [tasks 4–5](P3_M7_TASKS_4_5_VERIFICATION.md); the wizard browser check deliberately exercised model outage and deterministic fallback. Broader live-model UI trials, keyboard walkthrough, automated comparative panel and human usability review belong to tasks 7–8. Independent human code review remains pending under the owner's deferred-review approach.
