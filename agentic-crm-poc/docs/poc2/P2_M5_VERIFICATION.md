# P2-M5 verification — CSR workspace

Verified on 1 December 2026 with Chrome 158, Vite production preview, FastAPI, Core CRM, and disposable PostgreSQL 17.12. The browser suite used scripted model replies so it could independently check UI behavior. Customer search, real account resolution, bill comparison, evidence lookups, and registration went through the running services and database.

| Check | Observed result |
| --- | --- |
| Workspace modes | CRM agent opens by default. Billing opens by keyboard. Returning to CRM preserved the selected customer and the registration draft. A pending confirmation kept billing locked. |
| Browser interaction and style | Keyboard selection moved focus to the results. Activating an evidence link focused its source. The 390 px layout had no horizontal overflow. Computed colors matched the Ink Wash sky, deep blue, and white tokens. |
| Scope | Billing required an explicit customer choice or an explicit opt-in to the selected workspace customer. A mocked multiple-account result required selection and sent the offered account ID and version. |
| Results | The combined case showed ₹600.00 and ₹720.00 bills, a ₹120.00 increase, and linked evidence. The partial case showed two unresolved changes alongside a ₹0.00 residual. The equal-total case showed offsetting charge changes. The missing-invoice case showed an inconclusive result. |
| Interrupted runs | Duplicate submission triggered one request. Starting over discarded the pending result. Simulated transport failure and the 35-second request deadline displayed restart options. Clearing the CSR cookie produced a session-expired state and allowed an explicit new session. |
| Billing and PoC 1 regression | Billing left the database snapshot unchanged. The browser recovered a committed confirmation after an interrupted response and refresh. PostgreSQL showed one customer creation transaction with its linked default account. The pending reference was cleared after recovery. |

Reproduce with `npm run build` in `chatbot-ui/`, then run `node integration-tests/run-m4.mjs --poc2-m5` from the project root with the local test prerequisites. The milestone review found no Critical or High findings. The complete live-model panel and deterministic comparison are P2-M6 work. [Browser checks](../../integration-tests/poc2-m5-workspace.mjs) · [Workspace setup](../../README.md#use-billing-in-the-csr-workspace)
