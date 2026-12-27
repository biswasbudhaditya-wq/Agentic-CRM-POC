# Contextual customer search correction — 19 December 2026

## Cause and correction

The owner reported that a name alone could return customer choices while `Find customer Hindol` returned `No customer matched`. During a customer clarification, the previous handler sent the entire reply as the search name. A fresh request extracted `Hindol` correctly. A bare name in a fresh request previously had no recognized objective.

The corrected gateway recognizes short standalone names and exact public customer references as search requests. It extracts the same identity from supported full lookup phrases in initial requests and clarification replies. Original product objectives remain intact through scope clarification. Invalid prose and conflicting references request clarification instead of reusing previous failed criteria. Choosing an offered customer remains explicit.

The correction uses deterministic parsing. It does not call the model for customer lookup. Existing domain routing, scope/version checks and trusted-action boundaries remain in place. Request/response schemas and the CA-CONTRACT-7 OpenAPI wire shapes are unchanged.

## Verification

Before correction, the new regression cases reproduced the full-sentence-as-name defect, missing fresh bare-name routing and ambiguous-reference handling. The initial test harness also imported an existing TestCase directly, causing duplicate discovery; imports now use module aliases. Earlier larger test counts are not unique-test totals.

Final command from `ai-agent/`:

```sh
PYTHONDONTWRITEBYTECODE=1 .venv/bin/python -m unittest discover -s tests
```

Final result: **306 tests pass**, comprising the existing 298 tests and eight new tests (seven controller/parser tests and one HTTP route test). The tests use scripted CRM responses that honor actual substring search semantics, including zero-result responses for whole sentences.

Covered cases: fresh `Hindol` and `Hindol Sen`; `Find customer Hindol`; `Find Hindol`; `Search for customer Hindol`; `Customer Hindol`; named/called variants; exact CRM references; full-sentence clarification; retry after no match; retained product objective; conflicting references; invalid prose; apostrophes/hyphens/Unicode names; existing invoice and unsupported-write routing; explicit customer selection; HTTP start/turn handling. No model inference or live business writes were performed by this suite.

Prior read-only inspection verified live `Hindol Lahiri`, `CRM-000052`. That check supports fixture existence, not a claim that the running gateway has loaded this patch. Browser verification was unavailable because the browser access host was unavailable in this session. Independent human acceptance remains pending.

## Owner testing

Restart the owner-controlled FastAPI agent with the usual configuration, preserving the existing voice flag if voice testing is required. Resolve any pending confirmation before restarting because sessions are in memory. Refresh the browser. No Core CRM restart, UI build or database migration is needed for this gateway-only correction.

1. Enter `Hindol` in a fresh contextual request. Expect a selectable Hindol Lahiri / CRM-000052 result.
2. Enter `Find customer Hindol`. Expect the same candidate, including after an earlier no-match result.
3. Start product advice without a selected customer. When asked which customer, reply `Find customer Hindol`. Expect choices with the original needs retained.
4. Select the intended customer explicitly and continue testing. Customer 360 navigation is still the separate open SNAG-003.
