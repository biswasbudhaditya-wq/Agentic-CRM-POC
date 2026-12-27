# SNAG-007 catalog lookup correction — 23 December 2026

**Fixed: implementation and author verification complete.** Owner deployment/retest and independent acceptance remain separate. Owner explicitly authorized correcting both customer-independent catalog queries and stale active request display, and requested marking the snag fixed.

[Sanitized verification evidence and source hashes](../../integration-tests/evidence/catalog-lookup-20261223.json).

## Corrected behavior

- `Product Family 899`, `Show me the detail of Family-899 product`, `Explain family 1199 members plan.`, exact `F899-M` references and explicit published-name searches such as `Show Connect 499 product details` resolve as general catalog reads.
- General catalog reads need a valid demo session, but no selected customer/account or Product Advisor/model dependency. They bypass a pending customer/objective clarification while preserving the earlier task in request history. Existing session drafts, advisory and quote are not replaced or confirmed by a catalog inquiry.
- Family group/primary/member definitions come from Core catalog metadata. UI labels distinguish shared group allowance, line count, primary/member roles, OTT and net recurring/one-time charges with their published tax rates. Zero-charge components do not establish that the complete product is free. No invented benefits, gross quote, personal eligibility or resource/activation guarantee.
- Search matches canonical aliases/references and tokens of published offering names, not arbitrary fuzzy names or LLM guesses. At most two named products may be compared. Named searches inspect at most four pages of 20 active definitions, with one pinned catalog revision and UTC effective date. More than 20 matching definitions require refinement. Incomplete search produces a bounded-search limitation, not false absence. Generic catalog browsing retains explicit pagination.
- Complete absence yields a no-active-match result; ambiguous names show matching definitions and request refinement. Dependency failure, changed revision, repeated cursor, duplicate records and stale scope do not become no-match claims.
- Latest `activeMessage` is shown as the request. Immutable `originalMessage` is kept under **Initial request in this conversation** when different. Unrecognized ordinary follow-ups also update active wording; identity/registration/advisory clarification semantics remain scoped.
- Personal suitability/eligibility, billing/inventory reads and unsupported write requests retain their separate paths. No customer/account selection, model inference, matching, quote/order submission or fulfilment is performed by catalog reads.

## Files and contract

`ai-agent/agent/catalog_lookup.py`, `contextual_assistance.py`, `contextual_continuity.py`, `contextual_commercial.py`; `chatbot-ui/src/ContextualAssistant.tsx`, `ContextualCatalogFacts.tsx` and shared contextual CSS. [CA-CONTRACT-10](contextual-assistance-v10.openapi.json) documents the behavior and limits with unchanged V9 API paths/request/response schemas. V1–V9 are retained.

## Verification

| Check | Result |
|---|---|
| Full agent/ASGI unit suite | 355 PASS: prior 334 plus 19 catalog regressions and 2 HTTP tests |
| Frontend TypeScript/Vite build | PASS; existing bundle-size advisory remains |
| Focused route/navigation compatibility | 10 PASS |
| Contract schema preservation/JSON | PASS |
| Live read-only catalog probe | 4/4 requests PASS; 4 catalog HTTP reads against CAT-DEMO-1; 0 model calls/customer selections/business writes/database mutations |
| Native Chrome rendered follow-up | PASS against isolated all-API-mocked frontend |

Commands:

```bash
cd ai-agent
PYTHONDONTWRITEBYTECODE=1 .venv/bin/python -m unittest discover -s tests
```

```bash
cd chatbot-ui
npm run build
```

From the repository root:

```bash
node --experimental-strip-types --test integration-tests/customer-workspace-routes.test.mjs integration-tests/contextual-customer-navigation.test.mjs
PYTHONDONTWRITEBYTECODE=1 PYTHONPATH=ai-agent ai-agent/.venv/bin/python ai-agent/experiments/catalog_lookup_probe.py
```

The live probe runs the corrected resolver in-process and reads the running gateway's existing catalog API using a separate in-memory demo session. It does not deploy/restart the owner's gateway. It verified both Family 899 phrasings, Family 1199 member-plan wording and the family comparison, with original/active wording and no customer selection. No database binding or credentials were needed. This is read-only catalog integration evidence, not a full disposable write-regression rerun.

The Chrome preview deliberately began with a legacy clarification fixture, then replayed the corrected resolver's actual catalog response for the new phrase. Observed **Product Family 899** as the active request, collapsed initial-request history, **Published product details**, no selected customer/account, all three family components, 3 lines, 150GB shared pool, Basic OTT on primary and 899.00 net recurring primary price with 18% published tax. The old objective question disappeared. The added tab was closed and owned preview server stopped; owner services were not stopped/restarted.

Initial regression checks caught `Show the other plan` being treated as a new catalog query; reference wording is now excluded unless an explicit product reference is supplied, preserving the existing offered-alternative/revision checks. The old scope-only catalog test was updated to provide a valid catalog read fixture and assert an actual read without customer lookup. Final suite passes without weakening those safeguards.

## Owner restart and retest

1. Resolve pending/uncertain CRM confirmations, restart the updated AI agent with usual settings (including the voice flag if required), and refresh the rebuilt frontend. Core restart, migration, model/dependency/configuration change and Git publication are unnecessary/not performed.
2. With no customer selected, ask `Product Family 899`: published family facts should appear directly. Repeat with Family 1199 and a published individual plan name/reference.
3. From an existing objective/customer clarification, ask a catalog question: no customer/workflow selection should be demanded, and the latest wording should be primary. Earlier task wording remains explicitly historical.
4. Ask for an unknown plan and compare two known plans; distinguish no active match from failed/incomplete reads. Catalog facts must not become a personalized eligibility result, configured quote or order.

Current scope is active published definitions and bounded exact/token-name matching. Historical/retired/date-specific queries, fuzzy spelling and arbitrary conversational catalog analytics are not claimed. Other snags, the deferred voice-control enhancement and earlier AI/voice/human/release gates retain their prior status.
