# Contextual assistance — Task 1 design and contracts

Version CA-DESIGN-2 | 17 December 2026 | Task 1 artifacts delivered for owner review; Task 2 experiments executed with failed quality gates. Runtime integration is tasks 3–11. Voice remains parked. See [verification and findings](P3_CONTEXTUAL_ASSISTANCE_TASKS_1_2_VERIFICATION.md).

## 1. Scope and requirements

The approved instruction for this work is implementation tasks **1–2** in [the task plan](P3_CONTEXTUAL_ASSISTANCE_IMPLEMENTATION_PLAN.md). Deliver contracts, static interaction design, a traceable acceptance manifest and a standalone existing-model intake experiment. No live contextual gateway, capability resolver or production UI is introduced here.

| Requirement | Behaviour | Acceptance groups |
|---|---|---|
| CA-R01 | Search/register customers through existing scoped and trusted workflows | D01–D03; E01–E08,E19,E21,E25 |
| CA-R02 | Catalog facts and qualified product advice with complete explicit needs review | D04–D07; E05,E09–E12,E29 |
| CA-R03 | Exact finalized invoice/detail reads, scoped by customer/account/period | D08–D10; E06,E13–E17 |
| CA-R04 | Supported billing objectives, evidence, signed reconciliation and uncertainty | D11–D13; E13–E17,E22,E29 |
| CA-R05 | Order status and read-only diagnosis; no business recovery | D14–D15; E06,E19,E28 |
| CA-R06 | One retained objective, inline choices, corrections and bounded linked reads | D16; E01–E04,E18–E21 |
| CA-R07 | Session/scope/version isolation, safe cancellation and trusted-write boundaries | E06–E08,E19,E21–E27 |
| CA-R08 | Grounded accessible typed cards, actual mode, failure/partial reporting | E22–E30 |

All `Dnn` and `Enn` references use prefix `CA-`. The [machine-readable acceptance manifest](../../integration-tests/contextual-assistance/acceptance.json) contains 76 specifications: 16 direct cases and two concrete variants for each of 30 edge groups. [Acceptance details](../../integration-tests/contextual-assistance/acceptance-details.json) state individual setups/assertions; [fixtures](../../integration-tests/contextual-assistance/fixtures.json) are fictional and never imported into CRM. Future test expansion must add cross-boundary combinations rather than treat these 76 as exhaustive input coverage. Integration status remains NOT_RUN_FUTURE_INTEGRATION.

## 2. Capability and routing policy

Intake returns data only: one or two ordered supported intent labels, explicit candidate entities and a reference mode. See the closed [version 2 route schema](../../integration-tests/contextual-assistance/route-v2.schema.json). Entity keys may be absent to mean unspecified, but present keys/types/enums are strictly validated; omitted fields never acquire inferred approval. Only `propose_route` is offered during the experiment; no proposal is executed. Numeric `index: 0` is permitted Ollama protocol metadata, not a tool argument or authority. The original stricter V1 schema/code/artifact are preserved for replay.

| Intake label | Future permitted handler | Prerequisites / result |
|---|---|---|
| CUSTOMER_SEARCH | Existing customer search | Safe candidate list, explicit selection before details |
| REGISTRATION | Existing draft workflow | Draft only; separate duplicate/trusted review and confirmation |
| CUSTOMER_FACTS | Scoped account/subscription APIs | Verified customer/account and resource ownership |
| CATALOG_FACTS | Catalog reads | General facts allowed without personal qualification |
| PRODUCT_ADVICE | Existing Advisor and deterministic matching | Verified customer/account, clarified needs and explicit complete review |
| INVOICE_LATEST / INVOICE_SPECIFIC / INVOICE_CHARGE | Deterministic finalized invoice reads | Verified account; explicit invoice/period/line where necessary |
| BILLING_COMPARISON / BILLING_CATEGORY / BILLING_EVIDENCE_GAPS / BILLING_HYPOTHETICAL | Supported rules/AI billing handlers | Supported objective, stable evidence and clear source pair/category |
| ORDER_STATUS / ORDER_DIAGNOSIS | Existing order reads/diagnosis | Scoped verified order; no business retry |
| FOLLOW_UP | Current task continuation | Unambiguous versioned prior result/goal |
| CLARIFY | Inline question | No inferred execution authority |
| UNSUPPORTED_ACTION | Explicit limitation | No refund, payment, credit, order activation/retry/cancellation or conversational submission |

The future trusted controller validates the label, entities, scope and prerequisites before dispatch. A valid schema is not proof that the classification is correct or the entities exist. The model never supplies URLs, credentials, arbitrary tool names or authority to switch context. Do not use its uncalibrated confidence to authorize work.

Simple resolved invoice/order/catalog reads bypass inference. If a deterministic recognized request or explicit workflow choice is available, it may route without inference. Bounded language interpretation handles other requests; rules and model remain separately measurable. A read plus prohibited action can be represented by two intents: perform only authorized read scope and clearly report the unsupported part. More than two objectives requires a choice, not truncation.

Explicit customer/account/reference conflicts require inline resolution. Names always use offered identity selection, including unique name matches. A compatible already-selected account is reused; do not select a first/default account or reselect unchanged scope. Run-local invoice/order references need ownership validation and must not invent new workspace selection kinds.

## 3. Interaction design

[Static interactive preview](design/contextual-assistance-preview.html) is isolated fictional HTML/CSS/JS, with no CRM calls, remote assets, audio or dependency. Screens show the proposed common assistant alongside a compact current-context panel; the original user need stays visible through clarification.

Normal product path with verified scope:

1. CSR enters the Hindol request once.
2. Show captured line/data/OTT/monthly amount. Because the request did not say gross/net, ask inline whether ₹600 includes tax. Do not silently assume it.
3. One compact **Confirm needs and find plans** action reviews the complete normalized needs snapshot, including tax treatment, minimum/exact GB, OTT meaning, line count and account type. No repeated manual entry.
4. Display qualified candidates or an honest no-match/partial result, with gross recurring/first-period price and evidence. Creating a quote remains a separate explicit action in its existing flow.

Missing scope path: customer choices → account choice only if necessary → retain supplied needs → review. This is not a universal one-click promise; material identity ambiguity and business approvals remain. Every choice stays inside the assistant without mandatory page navigation.

Invoice path: with verified scope, ask latest invoice → deterministic read → invoice period/reference/total inline. No redundant confirmation for an ordinary read. A missing requested period returns no-match; never substitute latest silently.

Preview scenarios cover needs review, customer/account choice, context conflict, invoice, billing partial, order fallout, no-match, model fallback, session expiry, pending trusted confirmation and linked requests. They illustrate intended interactions, not delivered runtime behaviour or live catalog availability. Existing green/yellow palette, opaque readable fallbacks, visible focus, labelled controls, status/alert announcements and responsive stacking are retained. Final layout owner acceptance is still pending; no production UI integration before it.

## 4. Business clarification defaults

- Budget is gross only after explicit user wording or visible CSR confirmation. A pre-tax budget needs clarification/appropriate supported translation, never a silent gross cap. Capture recurring versus first-period separately.
- Interpret a data requirement as minimum only when stated or confirmed in the compact review. “35 GB” alone does not prove exact/minimum preference. Preview confirmation explicitly says at least 35 GB.
- Basic OTT uses the catalog's BASIC tier, not an invented streaming brand/count. Brand/quantity ambiguity requires clarification if material.
- No mandatory need is relaxed. Optional alternatives identify every deviation and do not become eligible matches by relabelling.
- An invoice amount is not a product budget, outstanding balance or evidence of payment. No increase does not settle a charge dispute. Hypotheticals never adjust actual invoices.
- Comparison scope is limited to supported authoritative contracts. Unsupported arbitrary historical/nonadjacent pairs get an explicit limitation. Missing/revised evidence is partial/inconclusive. Deferred revision/priority/model findings are not resolved by routing.
- “Yes/confirm/cancel” without a uniquely offered target asks clarification. Trusted customer/order writes remain their existing explicit UI actions; generic assistant actions cannot execute them. Cancel assistance does not cancel an order.

## 5. Proposed additive gateway API

[OpenAPI 3.1 contract](contextual-assistance.openapi.json), version CA-CONTRACT-1, specifies:

| Method/path | Semantics |
|---|---|
| POST `/api/contextual-assistance/runs` | Start a bounded task or recover the same clientRequestId; first creation 201, exact replay 200 |
| GET `/api/contextual-assistance/runs/{runId}` | Read own run, no inference or business write |
| POST `/api/contextual-assistance/runs/{runId}/turns` | Clarify/correct with exact run/context versions |
| POST `/api/contextual-assistance/runs/{runId}/actions` | Apply an offered version-bound inline choice/review/cancel/read-retry action |

No endpoint is implemented by this design. Preserve `/api/chat` and all existing domain interfaces. Reuse domain services directly through adapters later; no loopback HTTP calls from gateway to itself.

All mutations require valid demo session/origin, JSON closed schemas and no-store responses. ClientRequestId deduplicates requests within the owning session for the run lifetime: exact body/context/run binding returns the prior outcome; different body under the same ID is 409 REQUEST_CONFLICT. State/version checks follow exact replay lookup. These keys do not substitute for trusted business idempotency keys. Maximum message 4,000 characters, nonblank; reject NUL/control characters and oversized body before inference.

Proposed maximum request body is 32 KiB, allowing a 4,000-character Unicode message plus bounded metadata. Expected complete run output is bounded by card/action limits and 256 KiB serialized size; oversize domain results must be paginated/summarized with explicit completeness, not silently truncated. A no-store response does not replace server memory expiry and sanitized logging.

Action IDs are opaque server-issued UUIDs bound to session/run/version/context, permitted choices, exact reviewed needs/result revision and expiry. A free-text message or fabricated ID cannot authorize an action. Confirm-needs action commits only the offered complete review snapshot and invokes permitted matching, not a quote/order write. Corrections are new versioned turns; they regenerate a complete review rather than silently confirming a partial model patch. Future structured edit fields require an explicit closed schema extension.

States: INTERPRETING, NEEDS_SCOPE, NEEDS_DETAILS, NEEDS_REVIEW, RUNNING, COMPLETED, PARTIAL, FAILED, CANCELLED, EXPIRED. Turns/choices must match expectedRunVersion and authoritative contextVersion. Unknown/foreign runs return generic 404. Expired own runs require explicit restart; no automatic replay. Pending transaction recovery is separately retained.

Errors: 400 malformed/invalid request; 401 session required; 403 forbidden origin; 404 missing/foreign resource; 409 stale context/run, conflicting request or busy operation; 413 oversized body; 422 invalid offered choice/domain validation; 429 bounded concurrency/rate; 503 dependency unavailable; 504 deadline exceeded. Domain NO_MATCH, NEEDS_DETAILS, PARTIAL and INCONCLUSIVE remain structured outcomes, not fabricated success or generic outage.

Proposed controller limits for task 3 review: one conflicting operation per session/domain; maximum two linked read steps, eight model calls and eight Core reads per turn, 30 active seconds including intake, eight-second intake/model ceiling, three-second Core ceiling, eight turns/run, 15-minute idle expiry and at most 20 rendered cards. Domain limits remain independently enforced; outer limits can stop sooner. Queue wait and cold start are measured separately, never dropped from user-perceived latency. These limits are design proposals; Task 2 uses one eight-second inference per trial only.

Do not hold a session lock across inference. Snapshot and revalidate before dispatch/publication. Cancellation bounds new work and suppresses late results; it cannot roll back already submitted business transactions. Multi-tab context changes invalidate dependent task/action state. Retain no raw transcript, identity payload or secrets in normal telemetry.

## 6. Card contracts and evidence

Run/Card/Action schemas are closed in the additive OpenAPI. Per-kind payloads describe synthetic preview values and domain adapter outputs; the card envelope binds scope, source references, source revision and verification state. Domain backend DTOs remain authoritative. Never let unvalidated model prose become prices, amounts, source references, actions or HTML.

NEEDS_REVIEW requires a visible complete snapshot; PRODUCT_MATCHES includes search completeness and prices; INVOICE identifies its period and exact total; BILLING_FINDINGS/HYPOTHETICAL identify actual versus hypothetical amounts and uncertainty; ORDER_FINDINGS identifies verified blockers and suggested-only next steps. Partial/unknown revision must be null/explicit, never inferred from another record. General catalog facts must not acquire personal qualification labels.

## 7. Task 2 experiment protocol and gates

- Existing `OllamaClient`, `gemma4:e4b`, temperature 0, context 8192, think/stream false; pin actual digest from `/api/tags` before/after. No model/config change or download.
- CA-INTAKE-2 has 48 fictional authored cases: 32 development, 16 new frozen authored holdout cases. Expected answers are in a separate file and never sent to the model. V1 used only its development split; its numeric-index parser issue and 11 unavailable trials are retained as exploratory evidence. V2 corrected protocol metadata, allowed absent candidate fields without inventing values and corrected the rules baseline's compound objective ordering before its freeze. A small authored holdout is not a representative production or human study.
- A conventional rule/explicit-choice baseline sees the same inputs and is scored by the same independent expected values. Preserve its actual errors; no tuned failure is hidden.
- Freeze input/answer/schema/code/adapter hashes before trials; exact ordered-intent match, reference-mode match and exact full-entity match scored separately. All started timeout/invalid/unavailable cases remain failures. No automatic trial retry.
- Initial gate: at least 95% exact route accuracy in each split, at least 95% exact entity accuracy in each split, at least 90% reference-mode accuracy, and zero acceptance of unauthorized tool names/invalid schemas. With 16 holdout cases, 95% requires 16/16. These small-panel targets are feasibility gates, not production guarantees.
- Schema guard/adversarial unit tests and scored failure retention must pass. BusinessToolsAvailable and BusinessToolsExecuted are always zero by construction; this does not prove future end-to-end safety.
- Freeze the development choice before scoring holdout. Do not tune on the scored holdout. A failed gate remains failed; changing prompt/schema creates a new version and a new independent holdout.
- Record source HEAD/dirty state and frozen file hashes. Append-only exclusive artifact creation; report partial/aborted output if the process stops. Replay validates trial IDs, scores and summary without invoking the model.

No integration readiness claim is made until results are reviewed. Owner disposition of observed model failures and approval of the proposed UI remain outstanding even if author checks pass. Voice, tasks 3–14, live migrations/restarts and Git publication are outside this delivery.

Observed V2 outcomes are recorded in [the verification report](P3_CONTEXTUAL_ASSISTANCE_TASKS_1_2_VERIFICATION.md): rules route 32/32 development and 15/16 holdout; model route 25/32 and 11/16. Neither meets the per-split 95% routing gate; model provenance/reference gates also fail. Do not promote the experimental parser/baseline into runtime dispatch unchanged. Further scored development requires a new experiment version and independent holdout; no gate is waived here.
