# M4 end-to-end verification

Evidence collected on 29 November 2026 in the local PoC using synthetic records. The test runner created a fresh database per suite group and checked the running JDBC connection in `pg_stat_activity` before issuing test writes. Each group started with 50 customers, 50 primary addresses, 50 default billing accounts, and zero drafts, creation transactions, and audit records.

## Runs and database assertions

| Check | Outcome | Observed elapsed |
| --- | --- | --- |
| JDK 17 Core CRM package, chatbot production build, and agent unit tests | Passed. All 12 agent unit tests passed. | |
| Standalone Core CRM search and draft suites | Passed. Verified name, mobile, and reference lookup, result limits, allowed detail fields, lookup audit, draft versions, expiry, and session ownership. These suites use Core CRM directly. | 142 ms search suite, 225 ms draft suite |
| Standalone confirmation suite | Passed. Concurrent same-key requests returned identical results. Different keys for one draft and competing duplicate registrations produced one successful commit per case. Forced billing and audit write failures rolled back the whole registration. The suite finished with 59 customers, 59 addresses, 59 accounts, nine successful transactions, and nine successful creation audit events. | 902 ms |
| Core CRM database outage | Passed. A separate Core CRM instance pointed to an unavailable database port returned HTTP 503 with matching correlation ID in the response header and body. | |
| Agent chat, session, trusted actions, and recovery | Passed. Verified live Gemma, session expiry and ownership, trusted actions with Ollama unavailable, distinct failure responses, invalid tool rejection before CRM access, and same-key replay after a deliberately dropped commit response. | 8,367 ms live chat, 4,225 ms session including expiry wait, 105 ms trusted actions, 387 ms recovery |
| Bundled chatbot workflow through Vite | Passed. Verified empty and multiple matches, CRM-backed card markup, missing fields, hard and possible duplicates, stale address versions, and confirmation recovery. The database contained 52 customers and two fully linked registrations, each with its primary address, default account, committed draft, successful transaction, and success audit. | 24,475 ms |

The full API run used Node 24.16.0, PostgreSQL 17.12, Ollama 0.32.5, and `gemma4:e4b`. The Maven build used the existing local dependency cache. Reproduction commands are in the [README](../README.md#run-m4-end-to-end-verification).

## Production bundle in Chrome

Chrome verified keyboard submission and selection, the rendered Ink Wash palette, and the narrow layout. A shared name returned two selectable results. Mobile and customer-reference queries each returned the expected single seeded result. The selected detail showed the stored primary address and default account. Supplying all missing fields advanced the same incomplete draft, with the customer count still at 50.

After explicit duplicate review, Chrome submitted one confirmation. The test dropped the successful response. Refresh preserved the transaction reference, and **Check status** returned the customer and billing account. PostgreSQL contained 51 customers, 51 addresses, 51 accounts, and one successful creation transaction. The matching audit row linked the commit trace to the reviewed draft and its transaction.

Separate agent instances pointed to unavailable Ollama and Core CRM endpoints. Chrome displayed a distinct message for each HTTP 503. The outage database contained zero creation transactions.

## Trace evidence

| Operation | Correlation ID | Observed result |
| --- | --- | --- |
| Search through the bundled chatbot proxy | `c8f0a560-be76-4774-a58b-74d606750db1` | The HTTP response, agent tool log, and Core CRM lookup audit shared the ID. The round trip took 1,034 ms. |
| Core CRM database connection unavailable | `532e213a-e3e2-4ad6-a751-a48d938220e5` | HTTP 503 `DATABASE_UNAVAILABLE` with the same ID in the response header and body. |
| Chrome confirmation and status recovery | `d06ffec0-5baf-406d-818b-7d4adc93fc86` | The commit response and PostgreSQL success audit shared the ID. The elapsed time from the Confirm click to recovered success after refresh was 456 ms. |
| Chrome with Ollama unavailable | `2bf147ef-390a-494f-ad74-b5e0d39a988b` | The browser displayed the Ollama-specific error. |
| Chrome with Core CRM unavailable | `dea87d49-7d1f-47a4-be0b-0b2ba030d356` | The browser displayed the Core CRM-specific error. |

Elapsed times describe these local runs. The PoC has no production latency or throughput target.

## Sign-off

M4 verification completed on 29 November 2026. The build, deterministic acceptance checks, live Gemma workflows, and Chrome checks passed. The milestone review found no new Critical or High issues. The four previously reviewed findings remain deferred by the user. The M4 runner uses separate disposable databases and verifies the binding independently of the existing standalone test entry points. A Git commit requires separate human approval.
