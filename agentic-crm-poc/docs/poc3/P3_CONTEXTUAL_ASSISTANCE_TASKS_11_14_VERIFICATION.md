# Contextual assistance tasks 11–14 — verification and controlled handoff

17 December 2026 | Local implementation/automated verification complete. **Not an accepted release:** observed CSR trials and independent review/owner acceptance are pending by the owner's explicit instruction; the new live-model extraction gate failed. No live server/configuration/database change, source publication or M15/voice work occurred.

## Delivered implementation

**Task 11 — CA-R06 / CA-D16:** version-bound follow-ups retain the immutable original request and show the active objective separately. `his/her/their` can use only the unchanged verified customer/account; unknown/changed context asks or rejects. `that charge` offers server-owned line choices and rereads the exact invoice; no causal/payment inference is made. `other plan` exposes only offered candidates with current advisory/version/catalog validation. `make it ₹500`, named budget, data/line and OTT corrections preserve unmodified needs and require complete review again. Multiple budgets/lines require explicit targets. Neither a conversational yes nor a reference authorizes a quote, order or financial action.

Explicit topic changes on a versioned continuation require Continue/New choice; a fully explicit separate request may start a new run. Up to six prior objectives can be revisited through fresh verified reads. Old actions/results are not replayed as current facts. Registration is excluded from automatic history/linked replay. Existing draft/advisory conflicts, trusted-review revocation, exact versions and recovery guards remain in force.

A linked request has at most **two** sequential read/advisory steps. The invoice → cheaper-plan case retains the invoice and asks for independent product needs; invoice amount/data never become a budget/allowance. One full needs confirmation invokes actual Core matching. Earlier completed results survive a later failure/unsupported step with explicit PARTIAL status. Three independent intents or a hidden linked registration require a choice; no objective is truncated silently. A read plus prohibited action returns the read and an explicit unsupported step. Cross-account aggregation and automatic business writes are excluded. Side references cannot mark a still-unconfirmed product step complete.

Each step is a separate snapshot, not an atomic cross-domain transaction. Plan progress includes completion timestamps/source metadata. Shared bounds: two steps, 30 server elapsed seconds (including queue) and 16 reads across the plan; per turn eight reads/30 seconds; at most eight turns/model calls per run; per requested model call eight seconds. Domain budgets can stop earlier. CSR waiting is excluded from server processing telemetry and included only in later observed human time.

**Task 12:** adverse, schema, stale-reference, context, cancellation, unavailable/invalid dependency, replay and no-write checks are implemented/executed. Contextual JSON ingress rejects duplicate keys, controls/surrogates, nonfinite numbers, depth >32, >4096 nodes and >32 KiB bodies before dispatch. Output >256 KiB returns an explicit limit and invalidates old actions rather than silently truncating. Stop remains available through terminal-publication races. Saved trusted confirmation keys/transactions remain separate. The deliberate HTML-like billing label rendered as text, with zero injected DOM elements/script execution. Existing legacy direct-search NUL and session-loss recovery findings remain deferred; the new contextual guard does not relabel them fixed.

**Task 13:** source/prompt/tool/panel/fixture hashes, append-only started/outcome journals, applicable-dimension scores, requirement-group traceability, full affected regressions and a bounded local-model panel are delivered. The runnable counterbalanced observer study, correctness checks and reporter are prepared. The owner explicitly chose to perform observed trials/review later: **human n=0; independent reviewer n=0; no CSR handling-time/time-saving claim**. Preview acceptance variants are mapped to actual group-level evidence and explicitly retain exact-variant reviewer disposition, rather than being individually marked passed without execution.

**Task 14:** CA-CONTRACT-6, owning docs/memory, operator commands, limits, disable/legacy compatibility, review checklist and source-hashed handoff are prepared. `CRM_CONTEXTUAL_ASSISTANCE_ENABLED` defaults true; false disables contextual dispatch/UI without disabling existing CRM/chat/trusted handlers. Current own-run reads/cancellation remain separate from new work. Existing endpoints keep their semantics. No business migration/new dependency/framework/model is needed. Formal acceptance/promotion remains pending.

## Source map

- `ai-agent/agent/contextual_continuity.py`: closed two-step planner, scoped references, explicit topic/history decisions, partial-result retention and guarded matching reads.
- `contextual_assistance.py`: original/active objective, bounded plan/history, publication-safe stop, response bounds, disabled dispatch and sanitized turn telemetry.
- `contextual_commercial.py`, `contextual_investigations.py`: existing domain engines composed through counted/guarded clients/model calls; no new trusted action registry.
- `main.py`, `config.py`: bounded ingress, session-required availability endpoint and optional disable setting; legacy paths unaffected.
- `chatbot-ui/src/ContextualAssistant.tsx`, `contextualApi.ts`: typed plans/PARTIAL/MIXED/references, scope guards, explicit needs review and disabled UI.
- [CA-CONTRACT-6](contextual-assistance-v6.openapi.json); contracts 1–5 and historical frozen experiments preserved.

Telemetry contains only operation, ephemeral run/correlation IDs, assigned/actual turn mode, run mode, outcome, elapsed/queue/execution milliseconds, read-budget/model counts and step count. It excludes conversation, customer/account/identity references, source payloads and secrets. Runtime request mode is distinct from actual per-turn inference; automatic processing/workflow durations are not human AHT.

## Executed checks and observed results

| Verification | Result |
|---|---|
| Python agent/HTTP suite | **264 passed**, including 29 new continuity/boundary tests over the preceding 235 |
| Frozen intake/parser/replay suite | **20 passed**; old routing/model quality scores unchanged |
| TypeScript/Vite production build | Passed |
| Frozen functional panel | **13/13** enabled cases passed; separate ROLLBACK-01 disabled API/UI check passed |
| Applicable dimension assertions | Routing 5/5, scope 10/10, clarification 6/6, completion 6/6, numeric 4/4, evidence 9/9, fallback 1/1 — these are authored functional assertions, not a representative model benchmark |
| Release gateway/browser | Linked invoice/product review, no inferred budget/data, exact reviewed match, alternative/correction/charge references, replay, partial unsupported request, stale/cross-session denial, HTML-as-text, desktop/390px and zero quote/order POST passed |
| Disable/legacy compatibility | Backend 503 CAPABILITY_DISABLED; disabled composer; existing session/workspace/manual reads and normal model-offline legacy chat response passed |
| Business snapshot | Customers/accounts/invoices/lines/components/inventory/quotes/creation records unchanged by release requests; normal permitted lookup audit separate |
| Observer form/reporter | Synthetic mechanics/validation checks passed; **no human observations exported/scored** |
| Disposable human environment | `--poc3-contextual-human --check` startup/cleanup passed; production entry point, no model inference/no real trials |
| Full sequential affected regression | All seven modes passed: release, customer/registration/PoC1, invoice/product, order/M11, M12 billing, P2-M2 DB/role/fixture checks, P2-M3 117 HTTP checks |
| Acceptance traceability | 76/76 frozen specifications mapped to executed requirement/group evidence; exact preview-variant acceptance remains reviewer-pending |

The unit/HTTP checks cover explicit references, shared budget and step completion, unchanged facts on correction, oversized-result stale actions, JSON bounds, disabled paths and sanitized timing. Existing suites retain context change/expiry, queue saturation, duplicate/concurrent idempotent customer confirmation, model/Core failures, unknown draft writes and lost-response recovery. A side-read regression verifies that a charge lookup cannot falsely complete pending product advice.

The full disposable batch verified fresh JDBC application/billing pool bindings before writes, actual billing amounts/evidence, actual fulfilled/HELD orders and immutable historical fallout, read-only roles, no diagnostic mutation and final cleanup. The task 6 regression creates exactly its two expected explicitly confirmed synthetic customers only in its own disposable database. No live demo records or owner processes were touched.

## Live model subset — failed gate retained

[CA-DOMAIN-MODEL-1](../../integration-tests/contextual-assistance/release-model-panel-v1.json) froze ten authored needs-extraction regressions/six fields using the unchanged approved Gemma model, prompt and schema. Expected answers were never sent to the model. There was no warm-up/retry, install, model/configuration change or CRM access. Initial warm state was unknown.

- Exact cases: **8/10** versus frozen ≥90%.
- Fields: **48/60** versus frozen ≥95%.
- Invalid tool/schema replies: **0**.
- M01 and M02 returned `ModelUnavailable` at **8,032.98 ms** and **8,024.35 ms**. The remaining eight cases passed at approximately 3.2–3.7 seconds. Cold loading is a plausible explanation, not a verified root cause; these failures are not discarded or relabelled.

Result: **FAILED_GATE**. This subset is not a new general-intake holdout and does not close the previous CA-INTAKE-2 route/entity/reference failures. Product needs remain unconfirmed until reviewed; Core owns eligibility/prices and no quote/order tool is exposed. The model-quality gate needs explicit later disposition or a separately versioned investigation/rerun, not threshold tuning after scoring. Billing AI remains provisional and all seven historical findings remain open.

## Evidence, reproduction and failures retained

- [Functional panel](../../integration-tests/evidence/ca-release-panel-v1-latest.json), [append-only started trials](../../integration-tests/evidence/ca-release-trials-v1.jsonl)
- [Unit identities/outcomes](../../integration-tests/evidence/ca-release-unit-report.json), [group traceability](../../integration-tests/evidence/ca-release-traceability.json)
- [Sequential regressions](../../integration-tests/evidence/ca-release-regressions-latest.json), [regression journal](../../integration-tests/evidence/ca-release-regressions.jsonl)
- [Live-model result](../../integration-tests/evidence/ca-domain-model-latest.json), [all model trials](../../integration-tests/evidence/ca-domain-model-trials-v1.jsonl)
- [Linked browser](../../integration-tests/evidence/ca-release-browser.json), [disabled API](../../integration-tests/evidence/ca-release-disabled.json), [disabled browser/observer mechanics](../../integration-tests/evidence/ca-release-disabled-browser.json)
- [Linked desktop](../../integration-tests/evidence/ca-release-linked-desktop.png), [390px review](../../integration-tests/evidence/ca-release-linked-390px.png), [disabled screen](../../integration-tests/evidence/ca-release-disabled-desktop.png)

Freeze artifacts are unique `ca-release-freeze-<uuid>.json`; model freeze/results are also unique, with latest pointers for convenience. Every started trial remains in its journal. Initial release attempts passed the enabled panel/browser but hit Vite's single-preview lock before disabled tests: the service wrapper was initially passed to a child-process stop function. The harness now stops its owned `.child` before the second preview; subsequent complete runs passed and cleaned resources. No user server was stopped, no Vite safeguard bypassed, and no historical score was rewritten. Author review also corrected completion of a pending product step by a side reference and invalidated stale choices after oversized output.

From repository root, using existing operator prerequisites:

```sh
PYTHONPATH=ai-agent ai-agent/.venv/bin/python3 integration-tests/contextual-release-unit-report.py
JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home CRM_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin node integration-tests/contextual-release-regressions.mjs
node integration-tests/contextual-usability-report.test.mjs
```

The optional standalone model command uses only the existing local model; retain a new freeze and every failure if rerun:

```sh
PYTHONPATH=ai-agent ai-agent/.venv/bin/python3 ai-agent/experiments/contextual_release_model.py
```

## Later observed trials and independent review

Use [CA-RELEASE-1 protocol and review checklist](P3_CONTEXTUAL_ASSISTANCE_RELEASE_PROTOCOL.md), [offline observer form](design/contextual-observer.html), and the later disposable study mode:

```sh
JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home CRM_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin node integration-tests/run-m4.mjs --poc3-contextual-human
node integration-tests/contextual-usability-report.mjs /absolute/path/to/contextual-observations.json
```

The human mode prints its temporary URL; press Enter after exporting observations to stop/remove its owned resources. It does not target the live demo. Minimum planned panel is four participants × four paired scenarios × two conditions = 32 observed outcomes, counterbalanced. Include reading, clarification, editing, navigation and all waiting; failures/aborts remain. The reporter rejects missing observer attestation, invalid durations, duplicate assignments and unexpected payload fields. No observations have yet been supplied, so no comparative human result exists.

Independent review should assess exact preview-variant adaptations, scope/recovery/cancellation, model failure disposition, commercial/monetary evidence, logging, read-only guarantees and source freeze. Author review identified no unresolved new Critical/High defect in this slice; this is not independent acceptance. All related owner/human gates remain visible rather than marked complete.

## Operator handoff and outstanding scope

No new Core build/restart, business migration, dependency or live data correction is required. Rebuild/refresh UI and restart the AI agent on updated source to use the changes. Resolve existing pending confirmations before any planned gateway restart: demo sessions are in memory and the deferred original-session-loss limitation remains. Disabling contextual capability does not grant cross-session recovery.

To disable this UI/capability, use `CRM_CONTEXTUAL_ASSISTANCE_ENABLED=false` in the existing gateway startup environment; omit it/use true to enable. This was verified only on disposable gateways. Existing `/api/chat`, manual CRM, billing, Advisor and trusted handlers remain separate. No live environment was edited; source is not committed/pushed.

**SUB-ENTRY-01/02 remain queued and not implemented:** the Subscriptions-tab Add/New Subscription entry/customer journey and the contextual candidate → explicit quote/order journey. Read-only order assistance and product advice are not subscription creation. Existing approved prototype/theme still stands. M14 live activation/acceptance, M15, voice, independent acceptance and Git publication remain separate. This handoff is a locally verified, restricted candidate with a failed model gate and deferred human acceptance, not a promoted release.
