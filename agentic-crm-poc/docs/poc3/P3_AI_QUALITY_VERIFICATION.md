# AI quality and reliability correction — author verification

17 December 2026. Restricted local candidate; owner authorized these corrections and fresh verification. No live demo migration, business-data correction, configuration change, service restart, dependency/model installation, Git publication, human review or release acceptance was performed.

## Implemented changes

- **Exact owner requests:** descriptive “including tax” no longer routes a product objective to invoice lookup; “wants to pay … monthly” denotes an affordability constraint. Spaced/hyphenated prepaid/postpaid and lowercase explicit names are recognized. Separate actual payment/refund/activation/order requests remain unsupported. The Hindol gross INR499 request correctly yields no matching eligible configuration; Dev Patel gross INR599 yields POST-499 at INR588.82 for the fixture/account used, only after explicit scope and full needs confirmation. These are actual disposable Core/gateway functional checks with scripted extraction, not model-quality scores. Sources: [intent normalization](../../ai-agent/agent/contextual_intent.py), [routing/scope](../../ai-agent/agent/contextual_assistance.py), [exact request checks](../../integration-tests/ai-quality-gateway.mjs).
- **Model readiness:** application startup prepares the configured installed model with the exact existing context/options, using an empty prompt and a separate bounded 30-second preparation request. Managed cold requests return `MODEL_LOADING` and preserve unconfirmed explicit needs for manual review. No automatic user-message retry or silent budget increase. Transport/timeout/readiness failures are distinguished; successful calls log only load/prompt/generation metrics. Manual CRM remains available. Sources: [adapter](../../ai-agent/agent/ollama_client.py), [fallback](../../ai-agent/agent/explicit_needs.py), [Advisor](../../ai-agent/agent/product_advisor.py).
- **Billing revisions:** additive [V011](../../database/migrations/V011__billing_evidence_revisions.sql) maintains a monotonic account evidence revision across all seven billing source tables, in the same transaction as changes. `/comparison-snapshot` returns the existing comparison plus revision in one read-only REPEATABLE READ transaction. Revised clients bind every follow-up with `X-Billing-Revision` and recheck at completion. Same-ID, evidence-only and ABA corrections cannot publish a mixed ledger; mismatch/read failure discards findings. Existing `/comparison` and omitted-header callers retain their wire contract, but are not revision-bound. No real-client downgrade to the old endpoint. Sources: [Core queries](../../crm-backend/src/main/java/com/agenticcrm/core/BillingQueries.java), [controller](../../crm-backend/src/main/java/com/agenticcrm/core/BillingController.java), [client](../../ai-agent/agent/billing_crm.py), [engine](../../ai-agent/agent/billing_investigation.py), [rules](../../ai-agent/agent/billing_rules.py).
- **Billing ordering:** numeric contributor ranks improve guidance but did not reliably fix opaque-reference model selection. Production now applies `LARGEST_SUPPORTED_FIRST_V1` deterministically for the first supported evidence read. Subsequent reads remain bounded model choices; offsets and linked-order prerequisites remain available. Unsupported sources remain explicit gaps. Policy and actual model count are exposed; a zero-model case is deterministic. This is a hybrid correction, not evidence that the model independently prioritizes correctly or outperforms strong rules. Revision-bound contextual cards retain candidate/independent-review labelling. [Contextual adapter](../../ai-agent/agent/contextual_investigations.py), [display](../../chatbot-ui/src/ContextualInvestigationCards.tsx), [CA-CONTRACT-7](contextual-assistance-v7.openapi.json), [Core OpenAPI](../core-crm.openapi.yaml).
- **General intake disposition:** failed broad LLM routing/entity/reference policies are **REJECTED_NOT_PROMOTED**. Their old scores and artifacts remain unchanged. Runtime routes and verified scope are deterministic; the model only proposes needs inside its isolated capability. Ambiguous scope/reference requires explicit clarification or a current server-offered choice. This decision closes investigation/disposition work, not the failed historical model gates.

## Timeout investigation and measurement limits

The original two ~8.03/~8.02-second failures did not capture model-load/queue metrics. Their precise historical cause cannot be proved retrospectively. Controlled new experiments reproduced raw cold eight-second failures. An initial default empty load used context 4096, while application inference uses 8192: it was not valid evidence of a warm application model. Matched-context preparation then produced successful warm responses. An early batch also overlapped host maintenance Sleep/DarkWake; those failures remain retained. Later scored batches verified an owned idle-sleep assertion and recorded both wall and active time. This assertion cannot prevent deliberate system sleep or lid closure.

[Diagnostic 1](../../integration-tests/evidence/aiq-diagnostic-0f8d7366-042b-410f-bc84-c7ecbe6f357c.json), [matched-context diagnostic](../../integration-tests/evidence/aiq-diagnostic-d993afe0-21c1-4578-86a1-0f6997dadb26.json). Owner's Ollama server was never stopped/unloaded; experiments used owned temporary loopback servers and the installed Gemma digest. Cold readiness time remains separate from warm inference and from human CSR handling time. The raw cold eight-second gate remains failed; preparation/fallback is mitigation, not a cold success.

## Preserved scored failures

| Frozen batch | Observed result | Disposition |
|---|---|---|
| Historical CA-DOMAIN-MODEL-1 | 8/10 exact;48/60 fields | Retained; first two eight-second failures included. |
| AIQ-1 | Original6/10;broader6/20;priority4/5 pairs;scope27/30 | Retained failed batch; readiness/context/sleep limitations documented, no requests discarded. |
| AIQ-2 | Original10/10,60/60;broader19/20,114/120,1invalid;new5/6,35/36 | Original passes; both broader gates fail. Shared-pool invalid output and no-OTT-preference error retained. |
| AIQ-BILLING-1 | Rank-assisted AI71/75;strong rules75/75 | FAIL at95%. Four BIL-14 first reads chose discount instead of larger roaming; all four reconciled amounts correctly. |

[AIQ-1](../../integration-tests/evidence/aiq-report-3ace1f1c-e6a0-4395-97b2-23c368364a92.json), [AIQ-2](../../integration-tests/evidence/aiq-report-4cc30e0c-9d0e-4407-856e-869a2f2bf449.json), [billing1](../../integration-tests/evidence/aiq-billing-report-4407b671-a2fb-4e28-b5da-65d5e76eb8e3.json). Each has a unique pre-run freeze, source hashes, append-only starts/results and cleanup metadata. AIQ-2 priority5/5 short-alias pairs and4/4 extra contrasts did not establish success on real opaque aliases, as billing1 demonstrates.

## Final frozen results

Thresholds remain90% exact/95% fields/zero invalid extraction and95% billing correctness. Retuning never changes an already scored batch. Broader author cases are not an independent human holdout; inspected cases are reevaluations.

| Final panel | Result | Gate / attribution |
|---|---|---|
| AIQ-3 original | **10/10 exact,60/60 fields,0invalid** | PASS prepared/warm; versioned model plus conservative guards. |
| AIQ-3 inspected broader20 | **19/20,114/120,1invalid** | FAIL zero-invalid gate. B19 shared150GB pool lacks per-line quotas; invalid proposal rejected, manual structured review retained. |
| AIQ-3 previously new six | **6/6,36/36,0invalid** | PASS reevaluation; now inspected, never labelled unseen. |
| AIQ-3 eight new authored cases | **8/8,48/48,0invalid** | PASS; limited author panel, no independent/general-quality claim. |
| AIQ-3 short-alias model priority | **5/5 paired,4/4 extra** | PASS rank-assisted restricted experiment only; real opaque-reference model gate remains failed from billing1. |
| AIQ-3 deterministic routing/scope | **30/30 domains,30/30 explicit scope** | PASS scoped parser panel; no promotion of general LLM policy. |
| Explicit reference parser | **16/16** | PASS limited ID/ambiguity parsing. Stateful reference/ownership checked in contextual release/investigation regressions. |
| Managed adapter availability | Cold **MODEL_LOADING in0.64ms**;ready **6235.89ms**;warm **5933.40/3390.40ms** | PASS managed behavior. Cold preparation plus inference is not an eight-second end-to-end success. No user inference dispatched for cold request. |
| AIQ-BILLING-2 hybrid workflow | **74/75 (98.67%)** | PASS95% technical gate;45 deterministic-policy/early-exit cases,30 actual model cases (29correct);35model calls total. |
| AIQ-BILLING-2 strong rules | **75/75** | PASS;0model calls. No demonstrated AI correctness or speed advantage. |
| AIQ-BILLING-2 first lookup contrasts | **10/10 directions (5/5 pairs)** | Deterministic first-read policy, **not LLM priority success**. |

[AIQ-3 source freeze and results](../../integration-tests/evidence/aiq-report-02e95c66-382b-4089-aa8c-7987475e95e0.json), [reference panel](../../integration-tests/evidence/aiq-reference-report-add50495-ddb6-4621-a30b-0c50b0fd8831.json), [managed availability](../../integration-tests/evidence/aiq-availability-report-ba0f4a8c-c380-4245-904a-bc2fb00c5f29.json), [hybrid billing2](../../integration-tests/evidence/aiq-billing-report-c5d2f4b8-60b6-441b-bb00-acb0f64debeb.json). Each completed source freeze verified unchanged and its owned model server was cleaned. Business/audit/evidence-revision snapshots were unchanged across all150 billing trials. Preparation at the beginning of the separate billing2 run took5170.73ms. AIQ-3 prepared extraction calls ranged3039.68–3592.84ms; raw cold still failed at~8009ms.

One hybrid failure, BIL-05 repetition4, was `MODEL_INVALID_ACTION`: the engine returned PARTIAL with verified explained+150.00 and signed residual−30.00, instead of the expected partial+100.00/residual+20.00. It did not invent a reconciliation or claim EXPLAINED. Keep this failed case and its trace. Its safe fallback does not make it correct. Workflow p50/p95 were7.70/3539.71ms (includes45zero-inference cases); rules7.19/14.92ms. These are machine processing times after verified scope selection, **not human handling time**.

## Gate dispositions

| Finding / gate | Current disposition |
|---|---|
| Historical ~8s failures | Investigated with controlled reproduction and matched-context diagnosis; exact historical load/queue cause unverified. Managed readiness/fallback mitigation verified; raw cold deadline gate remains FAILED. |
| General LLM routing/entity/reference | REJECTED_NOT_PROMOTED; historical failed gates remain. Restricted deterministic scope/choice policy verified separately. |
| LEG-02 durable billing revision | Corrected and author-verified for new revision-bound client/engine; old omitted-header callers remain unbound; historical M13 evidence is not retroactively reclassified. Live deployment and independent acceptance pending. |
| LEG-01 largest-contributor model gate | Model gate remains FAILED on real opaque aliases; numeric ranks alone insufficient. Runtime behavior corrected by explicit deterministic first-read policy. Restricted hybrid technical gate passes; no raw AI priority/superiority claim. |
| Broader extraction zero-invalid | OPEN/FAILED: one invalid shared-pool case remains. Explicit manual confirmation/fallback is required; no unrestricted quality promotion. |
| Hybrid billing remaining model error | Retained failed trial within the predeclared95% technical threshold; owner/independent quality acceptance still pending. |
| Human/business/release gates | Pending owner-deferred observed trials, independent review and explicit acceptance; human n=0. |

## Automated regression evidence

283 agent/HTTP tests and TS/Vite production build passed. Core was rebuilt with JDK17/offline Maven. Core OpenAPI parses and its internal references resolve; CA-CONTRACT-7 describes additive quality/policy metadata. Actual disposable revision tests cover populated upgrade preservation, old wire compatibility, both read-pool bindings, all seven triggers, no-op/evidence-only/ABA changes, concurrent uncommitted versus post-commit reads, rollback and privilege restrictions. Engine unit checks cover stale final revisions and unavailable revalidation.

The sequential12-suite initial run retains10PASS/2FAIL: contextual investigation still asserted an AI call for a now-deterministic single cause, and the legacy scripted Ollama server lacked readiness endpoints. Fixtures were corrected to the exact new protocol; expectations still require exact business amounts, deterministic zero-model reporting, actual multi-cause AI, scope ownership, revision protection and no business writes. Both focused reruns PASS, including gateway/browser billing and order diagnosis plus31legacy intake HTTP checks. All12 affected suite modes therefore have passing final results. [Initial frozen12-suite run (10PASS/2FAIL)](../../integration-tests/evidence/aiq-regressions-2cdc51e5-581c-48a3-8e0b-ae38d6c28510.json), [focused2/2PASS rerun](../../integration-tests/evidence/aiq-rerun-0074f5e9-aa9e-45c0-a48d-65e8555bf49e.json). Both source freezes verified unchanged; failed initial artifacts remain unchanged.

Covered modes: hybrid billing2, revision/exact-owner-request API, contextual investigation/release/customer/commercial, subscription entry/order/fulfilment/inventory journey, M12 invoice/rules/browser, P2database/API/intake and PoC1 lookup/registration/atomic confirmation compatibility. Owned service/database/reader/profile cleanup assertions passed. Independent human review was not performed. [Saved build/contract checks](../../integration-tests/evidence/aiq-build-contract-verification.json). Final read-only process/database audit found no owned quality servers or disposable quality databases; owner Ollama and the owner-started Core process remained running.

## Acceptance and deployment boundary

Independent code/ground-truth review, observed CSR trials, owner acceptance, business-value gates and M15 remain pending as previously requested by the owner. Historical M13 billing formal n=0 remains unchanged. A new revision-bound technical panel does not retroactively validate historical trials or demonstrate human handling-time savings. LEG-03–07 remain deferred.

V011 has only been applied to verified disposable databases. Live use of the updated billing client requires a separately authorized V011 deployment before the rebuilt Core/agent is started, followed by the rebuilt frontend. Preparation uses the existing model and unchanged8-second inference timeout; startup alone is not a promise that the model is ready. Avoid losing an in-memory session that owns a pending confirmation. No live services were restarted and no code was committed/pushed in this work.


## Subsequently authorized live V011 —17 December2026

The owner explicitly requested live V011 after the implementation handoff. The target was independently verified from local configuration and PostgreSQL as `agentic_crm_poc`, `127.0.0.1:5432`, owned by the local operator, with existing Core app connections and all eight account/billing tables. V011 table/function were absent. A0600custom-format backup was created and its table-data listing verified: `/private/tmp/agentic_crm_poc_pre_v011_20261217_mbha1ue4.dump`,304372bytes,SHA256`1b2236c0fd653c6a0e9e01f41c047c725b5883bafce43be7684b345daa2f0a51`.

Applied once in one transaction with5-second lock/30-second statement limits and locks on accounts plus seven source tables. In-transaction row-count/content-digest comparison proved existing rows unchanged. All58accounts initialized at revision0; all seven AFTER-row INSERT/UPDATE/DELETE triggers enabled; reader SELECT/app DML/direct function EXECUTE restrictions, SECURITY DEFINER and fixed search path verified. The migration command returned0 and committed. The initial evidence parser failed on multiline JSON output after commit; V011 was not rerun. Independent read-only postflight confirmed the committed schema and saved [live evidence](../../integration-tests/evidence/v011-live-migration-2026-12-17.json).

No live billing mutation was performed to exercise triggers: their functional checks remain the disposable evidence above. No Core/agent/UI restart, worker/configuration change, other migration, Git commit/push or release acceptance. Restart updated Core/agent if currently running older builds, and refresh the frontend. Earlier “disposable only” statements record the initial implementation phase and are superseded for V011 by this authorized live follow-up.

Post-migration Core health GET timed out twice at5seconds. Existing owner JavaPID95176 remained listening on127.0.0.1:8080; PostgreSQL had zero blocked sessions and no open V011 transaction. Database migration succeeded; application health is unverified. No process was restarted.
