# Contextual assistance task 6 — customer workflows and factual reads

17 December 2026 | Implemented locally and author-verified. Owner acceptance and independent human review pending. No live migration/restart, commit or push.

## 1. Delivered behaviour

- Customer search returns actual Core candidates and requires explicit selection, including unique name matches. Selection displays the verified customer profile in the common assistant.
- Customer/account facts use existing Core APIs without inference. Account lists support pagination without changing the selected account or creating records.
- Subscription list/detail is bound to the verified customer and account. Offered subscription references are server-owned choices, not new workspace-selection kinds. Detail retains assigned product history and agreed price snapshots, including terminated base plans; no current catalog price is substituted.
- Registration uses the existing PoC 1 prompt, tool argument validation and draft binding through an isolated capability. Only `prepare_customer_creation`, `update_customer_draft` and `get_draft_status` can be proposed, with NEW restricted to prepare and CONTINUE restricted to update/status. No search, duplicate override, trusted confirmation or order tool is exposed to that model call.
- Drafts/status render through a typed `REGISTRATION_REFERENCE` card. The **same existing `LiveRegistration` component and parent handlers** are hosted inside the common panel: field corrections, validation, duplicate candidate inspection, distinct-customer decision, exact-version confirmation and original transaction recovery. No second registration-write or confirmation implementation was introduced.
- Existing active drafts require explicit Review, Continue, Separate new draft or Keep draft while reading customer information. The old record is not cancelled/overwritten when a separate draft is authorized. Committed/stale prior drafts block replacement until reviewed. Customer reads can retain an active draft explicitly. Opening the existing review form is a UI-only action; a posted OPEN_REGISTRATION action is rejected rather than replaying an uncertain draft save.
- Bare yes/confirm cannot create a customer. Pending confirmations keep their saved key/transaction and block new assistant operations; the inline trusted review remains available for status recovery. After an authoritative success, the completed registration prompt is cleared.
- Product advice, invoice/billing answers and order investigation remain their later contextual tasks. Voice stays parked.

## 2. Changes and contract

| File | Change |
|---|---|
| `ai-agent/agent/contextual_customers.py` | Isolated registration capability, bounded existing model invocation, validated draft binding, scoped inventory record checks |
| `ai-agent/agent/contextual_assistance.py` | Customer/search/registration/subscription domains, actual read cards and pagination, explicit draft conflicts, subscription choice/version validation, atomic terminal publication |
| `ai-agent/agent/main.py` | Inject existing model into the isolated draft capability and reuse existing quote-review invalidation before an authorized draft write |
| `ai-agent/agent/crm_client.py` | Optional per-call timeout on draft and subscription methods; unchanged legacy default of five seconds |
| `chatbot-ui/src/contextualApi.ts` | Validate actual customer/account/subscription/draft DTOs and execution modes; truthful uncertain-request errors |
| `chatbot-ui/src/ContextualAssistant.tsx` | Typed customer/inventory cards, inline shared registration review, pending guards and post-success cleanup |
| `chatbot-ui/src/TraditionalCrmLive.tsx` | Reuse one registration element/handler set across page/common panel, preserving form state and trusted recovery |

[CA-CONTRACT-3](contextual-assistance-v3.openapi.json) adds the customer/read/draft cards/actions with references to existing Core DTOs. Contract versions 1–2 and Task 2 frozen experiment files remain preserved. `/api/chat`, duplicate-review, confirmation and transaction endpoints retain their semantics. No business schema or Core API migration is introduced.

Read allowlist: customer search/detail/accounts, active owned draft read and current-account subscription list/detail. Foreign subscription scope is rejected before the Core call and again in the returned DTO. Registration writes use a separate capability; they are not added to that read allowlist. Model proposals are schema-checked and bound to the current owned draft ID/version before existing trusted quote-review invalidation can occur.

Registration inference runs outside the session lock with an eight-second ceiling. Context/cancellation/session checks run again before a draft request. Existing draft saves use at most three seconds per call within the contextual turn deadline. An already-issued draft save may complete despite a network failure; it is never retried automatically. The UI reports an unverified draft outcome rather than claiming success. This inherited draft-preparation recovery limitation is distinct from customer confirmation, whose existing original-key status/replay flow remains verified.

The draft result, updated session context and run binding are published together under the session lock. Polling stays RUNNING until the worker finalizes the terminal run version, avoiding a completed-card/old-version race. Trusted duplicate review or confirmation can invalidate the old assistant run; the shared registration component remains mounted with its own authoritative state and saved recovery identifiers.

The existing general routing experiment was not promoted or retuned. This task uses conservative deterministic intake and the already established customer-domain prompt/schema. It does not claim that the failed general-intake quality gate is fixed.

## 3. Executed verification

| Check | Result |
|---|---|
| `.venv/bin/python3 -m unittest discover -s tests -q` from `ai-agent/` | **148 passed**: 129 previous tests plus 19 task 6 tests |
| Frozen intake/contract/replay suite | **20 passed**; no historical model scores/artifacts changed |
| `npm run build` from `chatbot-ui/` | TypeScript and production Vite build passed |
| Task 6 disposable gateway/browser runner | Passed real Core, FastAPI, production React and PostgreSQL with scripted extraction; no Ollama service used |
| Core customer-read regression | Passed authorization, search/detail and allowed lookup audit checks |
| Core registration-draft regression | Passed validation, ownership, expiry, concurrent edits, duplicate review and no customer/address/account/transaction mutation from draft operations |
| Core confirmation regression | Passed recovery, authorization, draft guards, concurrent retries/conflicts and atomic rollback |

Task 6 unit coverage includes deterministic facts/empty inventory, scoped payload rejection, registration-only tools, owned draft/version continuation, active-draft conflict, committed/stale draft protection, bare assent, unknown draft outcome without auto-retry, cancellation before write, late-version publication, and preventing product-for-new-customer wording or mixed registration/product objectives from silently creating a draft.

The task 6 database was independently verified by the existing integrated runner before fixture writes. It applied only disposable V004–V006/catalog/inventory fixtures on top of the preserved baseline. The real gateway returned profile/account and operational subscription data; no record or expected result was fabricated by the model fixture. Existing model extraction was scripted from explicit fictional JSON input **only**, with no expected Core outcomes. This proves integration/control behaviour, not live Gemma extraction accuracy or human usability.

The browser verified:

1. Actual customer search/detail, account facts, subscription list/detail and terminated product history.
2. A hard identity duplicate disables confirmation.
3. Preparing a separate draft requires explicit conflict resolution.
4. A possible duplicate requires inspection and the existing trusted distinct-customer decision before confirmation enables.
5. A real confirmation returns 201 in the gateway, then its response is deliberately dropped before browser receipt.
6. Saved recovery identifiers remain unchanged; the common composer is paused while the outcome is uncertain.
7. Check status retrieves the original authoritative transaction and displays the created customer/default account. Exactly **one** browser confirmation POST occurs; no fresh confirmation is issued for recovery.
8. Recovery storage clears only after verified success, the completed prompt clears, and desktop/390px rendering has no horizontal overflow or runtime exception.

The gateway additionally tested foreign draft rejection, bare yes leaving the draft uncommitted, and concurrent exact-key confirmation returning one identical outcome. The task database ended with exactly two successful creation transactions for the two explicitly confirmed synthetic identities; operational inventory count was unchanged. Normal authorized audit is intentionally retained.

Initial fixture validation rejected hyphens after the `DEMO-` prefix; synthetic input was corrected to the existing Core rule, not the validator weakened. Integration also exposed early terminal-state publication and a browser wait matching text from the previous card; the controller publication and harness wait were corrected. All failed runs cleaned their disposable resources. Final verification passed; no failed trial was relabelled as success.

## 4. Commands, evidence and cleanup

From the project root with the documented disposable operator prerequisites:

```sh
JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home CRM_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin node integration-tests/run-m4.mjs --poc3-contextual-customers
```

The mode sequentially creates/removes the task 6 database, then fresh `phase4` and `phase5` databases for the existing read/draft/confirmation smoke suites. Core JDBC binding is checked for each database before writes. The task fixture is `experiments.contextual_customer_fixture:app`; it is not the production entry point. Owned Core/gateway/Vite/Chrome processes, the owned browser profile and disposable databases are removed in cleanup. Live services/data and the existing Ollama process/configuration were untouched.

- [Gateway evidence](../../integration-tests/evidence/ca-task6-gateway.json)
- [Browser evidence](../../integration-tests/evidence/ca-task6-browser.json)
- [Desktop duplicate review](../../integration-tests/evidence/ca-task6-registration-desktop.png)
- [390px verified recovery](../../integration-tests/evidence/ca-task6-registration-390px.png)

Author review: no unresolved Critical/High finding identified in this delivered slice after targeted corrections. Independent human review and owner acceptance remain pending. Cross-browser/screen-reader/human handling-time trials and a new live-Gemma accuracy panel were not performed. Historical PoC 2 findings, failed intake/billing priority gates, M14 live activation and M15 remain at their prior status.

## 5. Live use and next scope

Owner should restart FastAPI and refresh/serve the rebuilt UI. No new migration or Core rebuild is required; inventory reads use the already delivered V006 APIs. Ollama is needed for natural-language registration draft assistance; customer/account/inventory reads and the existing manual form remain independently usable without it.

Task 7 (invoice answers) is next in the plan, followed by task 8 (actual inline Product Advisor needs review/matching). Neither was started. No branch, commit, push or voice implementation occurred.
