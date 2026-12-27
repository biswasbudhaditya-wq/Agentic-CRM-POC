# Cobalt & Navy — implementation verification

17 December 2026. Owner approved the Cobalt & Navy sample and explicitly authorized implementation. This replaces the green/yellow glass appearance across the live PoC 3 UI. Application styling is implemented locally; historical screenshots/previews and original CRM remain separate. No business/API/model/database/configuration/dependency change, live service restart or Git publication is part of this delivery.

## Changes

- Shared palette: navy `#0F172A` navigation/headings, cobalt `#2563EB` actions/selected navigation, white cards and `#F6F8FC` canvas, cyan `#0891B2` assistance accents. Body `#172033`, secondary `#596579`, input boundary `#8594AA`. Explicit green/amber/red semantics retain status meaning.
- Opaque 12px cards, restrained shadows, solid fields and clear selected-tab underline replace ambient green/yellow gradients and blurred working surfaces. Header/sidebar remain visually distinct from working content. Hero/assistance headings use system typography. Existing layout/routes remain.
- Contextual assistance and voice review use cyan accents/white working surfaces, with cobalt controls and meaningful warning/error notices. Recognizer behavior, experimental status and disabled-by-default configuration are unchanged.
- Customer status badges use the actual status for semantic styling; default-account badges remain blue informational labels. No status value or business state is changed.
- `.p3-cobalt-theme` identifies the current live theme. Existing `.p3-glass-theme` remains as a compatibility selector for domain components. Tokens are bridged in the shared scope, so catalog, matching, advisory, quote/order, inventory, billing, resources and analytics inherit the same palette.

Sources: [shared theme](../../chatbot-ui/src/customerWorkspace.css), [shell](../../chatbot-ui/src/TraditionalCrmLive.tsx), [customer badge](../../chatbot-ui/src/CustomerWorkspace.tsx), [current design](P3_CUSTOMER_WORKSPACE_DESIGN.md#current-owner-approved-cobalt--navy-direction), [owning theme rule](../BUSINESS_RULES.md#ui-01-owner-approved-cobalt--navy-replacement-17-december2026).

## Verification scope

TypeScript/Vite build and four existing customer-route test groups passed. The build retains the existing nonblocking ~505 KB bundle advisory. Existing customer-workspace browser checks were updated to the newly approved palette/opaque surfaces; all functional assertions remain. Rendered body, muted text, primary button and selected navigation contrast must meet 4.5:1. Eight global pages, five customer tabs, account changes, actual subscription/billing/order reads, keyboard focus, 390px and 200% CSS zoom/reduced-transparency/expiry are covered. Voice uses the existing real-AudioWorklet/synthetic-mic and scripted-ASR browser suite; no actual microphone/model accuracy rerun is needed for CSS.

Verification runs only on independently verified disposable Core/reader databases and owned services/profiles. Evidence uses a `cobalt-` prefix to preserve earlier green/voice artifacts. Started attempts and source/JAR fingerprints are retained in a unique frozen report. Final results and screenshots follow.

## Results and evidence

- **Build PASS:** `npm --prefix chatbot-ui run build` (TypeScript and Vite). Existing bundle-size advisory remains nonblocking.
- **Routes PASS:** `node --test integration-tests/customer-workspace-routes.test.mjs`, all four groups.
- **Workspace and voice PASS:** [initial frozen report](../../integration-tests/evidence/cobalt-theme-report-c0d98328-11ce-46de-afb2-389e77ab272b.json), both modes passed with unchanged source hashes. Voice covered gateway restrictions and browser capture/review/insert/cancel/timeout behavior using synthetic microphone audio and scripted ASR; it does not establish real-speaker transcription accuracy.
- **Final workspace PASS:** [focused frozen report](../../integration-tests/evidence/cobalt-theme-report-ffdd1af7-77eb-4805-a392-fc366df92ba4.json), after the decorative home-page rings were constrained to their own column. The unchanged source freeze includes the verification orchestrator. This CSS adjustment does not change voice capture or review behavior.
- **Rendered palette and contrast PASS:** [browser results](../../integration-tests/evidence/cobalt-customer-workspace-verification.json). Actual canvas `rgb(246,248,252)`, white cards, navy `rgb(15,23,42)` navigation/headings, cobalt `rgb(37,99,235)` primary/selected navigation. White on cobalt is approximately 5.17:1; tested primary/nav/body/muted text combinations exceed 4.5:1. No browser runtime exceptions.
- All eight global pages and five customer tabs passed the existing scope, recovery and read assertions. One explicitly confirmed account was created only in the disposable fixture; no customer/subscription/order/invoice creation. Owned temporary databases, reader logins and services were cleaned; owner services were not restarted.

Inspected actual rendered screenshots:

- [Home, desktop](../../integration-tests/evidence/cobalt-poc3-glass-home-desktop.png)
- [Customer workspace, 390px](../../integration-tests/evidence/cobalt-customer-workspace-tasks-1-3-390px.png)
- [Catalog, desktop](../../integration-tests/evidence/cobalt-poc3-glass-catalog-desktop.png)

The `glass` and `tasks-1-3` words in historical screenshot filenames are retained for tooling compatibility; the prefixed images show the current Cobalt & Navy implementation. Earlier artifacts remain available separately.

## Scope and acceptance

The color design is owner-approved; this document does not accept unrelated model/human/business/release gates. Voice remains experimental with its previously failed synthetic accuracy gate; stale advisory remains parked. No Core/agent restart or migration is required for this frontend-only delivery. Refresh the UI or serve the rebuilt frontend. Owner-controlled services are not stopped/restarted. Independent end-phase review, M15 and Git commit/push remain separate.
