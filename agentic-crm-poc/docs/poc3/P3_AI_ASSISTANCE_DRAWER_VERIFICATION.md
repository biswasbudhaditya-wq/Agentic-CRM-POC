# AI Assistance sliding pane — 20 December 2026

Owner explicitly authorized hiding the legacy assistant, renaming Contextual Assistance to AI Assistance and moving it to a right-side sliding pane. This supersedes the earlier bottom-of-page presentation only.

## Implementation

- `chatbot-ui/src/AssistanceDrawer.tsx` and `assistanceDrawer.css`: right-side pane, Hide/launcher controls, Escape dismissal, focus return, inert/hidden collapsed contents, independent scrolling and reduced-motion support. Same component stays mounted across hide/show and manual navigation.
- `TraditionalCrmLive.tsx`: pane shared across live PoC 3 screens; legacy disclosure hidden and inert. Original CRM route, backend APIs, manual search/registration, existing trusted actions and pending transaction keys remain intact.
- `ContextualAssistant.tsx` and `VoiceInput.tsx`: updated visible labels. Hiding does not invalidate a text conversation or cancel an already-running text request; existing context/session guards still apply. Voice capture and uninserted transcript review are disposed when hidden, visibly explained in the pane. Inserted typed text remains.
- Initially open at desktop widths >=1000px, collapsed below. At >=1400px the workspace reserves 480px; smaller screens overlay the workspace. Existing Cobalt & Navy variables are reused. Inline registration cards/forms stack in the narrower pane.
- Current voice and disabled-capability browser runner label expectations were updated. Historical evidence/frozen evaluation artifacts are unchanged.

## Verification

- `cd chatbot-ui && npm run build`: TypeScript/Vite PASS; existing >500kB bundle advisory remains.
- `node --experimental-strip-types --test integration-tests/customer-workspace-routes.test.mjs integration-tests/contextual-customer-navigation.test.mjs`: 10/10 PASS.
- Updated browser runner JavaScript syntax checks PASS; their full disposable service/database suites were not rerun for this presentation-only change.
- Rendered interaction checks used CUA native Chrome control, because the browser access host remains unavailable. A separate loopback Vite preview at port 3107 mocked every `/api/` response before proxying; no Core CRM, Ollama, transcription service or database was contacted. Session/workspace/availability responses were synthetic; unsupported API calls returned 503.
- Observed desktop screenshot: right-side pane, readable cobalt/navy styling, main workspace beside it, accessible Hide control and no legacy assistant disclosure in the accessibility tree.
- Typed an unsent product request, hid and reopened the pane: exact text retained. While hidden, accessibility tree exposes only the launcher. Escape from the textbox hides the pane and returns focus to that launcher.
- At 300% preview-site zoom, observed narrow-layout menu, usable pane Hide control, wrapped content and retained text. Hid the pane, opened manual customer search, reopened: same unsent text retained. This is a zoom-based layout check, not a measured 390px viewport or a complete mobile/device matrix.
- Preview zoom restored to its original 90%, the added preview tab closed and owned preview server stopped. Owner services were not restarted/stopped; source hot reload may update the owner's frontend naturally.

## Remaining checks and handoff

Refresh the normal CRM page. No Core/AI-agent restart, migration, configuration/dependency change or Git publication is needed/performed.

Owner should verify a completed advice conversation survives Hide/reopen, inline registration/duplicate review/confirmation recovery works inside the pane, and real voice capture stops on Hide. These live/domain checks and independent acceptance were not claimed by the mocked UI preview. SNAG-007 catalog routing, prior AI/voice gates and other queued defects remain separate and open.
