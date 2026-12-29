# Inline microphone — implementation and verification

29 December 2026. Owner requested a clickable microphone inside the AI Assistance textbox in place of separate Start/Stop voice buttons. Implemented and author-verified; owner/independent review remains pending.

## Delivered

- One44pxicon button inside the request textbox: microphone while idle, red Stop icon while recording. Labels/tooltips and pressed/busy state expose its current purpose to assistive technology.
- Keyboard-operable `type=button` control; it cannot submit the enclosing Ask form. Text padding reserves room for the button on desktop and narrow screens. Existing controlled request text remains editable during capture.
- Existing30second timer, explicit cancellation, permission/transcription feedback and separate editable transcript review remain below. Pending permission/transcription/review disables starting a second capture. Insertion and Ask stay separate explicit steps.
- No recognizer, backend API, model, dependency, configuration, Core or database changes. No speech output, continuous listening or voice-controlled business action was added.

Source: [VoiceInput](../../chatbot-ui/src/VoiceInput.tsx), [composer integration](../../chatbot-ui/src/ContextualAssistant.tsx), [voice styling](../../chatbot-ui/src/voice.css), [shared theme](../../chatbot-ui/src/customerWorkspace.css), [browser regression](../../integration-tests/voice-browser.mjs).

## Verification

| Check | Result |
|---|---|
| `npm run build --prefix chatbot-ui` | PASS TypeScript/Vite; pre-existing >500KB bundle advisory remains |
| `run-m4.mjs --poc3-voice` | PASS isolated real gateway/browser suite with verified disposable JDBC bindings, synthetic microphone and scripted ASR |
| Inline control geometry | PASS inside textarea,44pxminimum target/reserved padding, desktop/390px and no horizontal overflow |
| Keyboard/state behavior | PASS Enter activates microphone without submitting Ask, correct Stop accessible label/pressed state and disabled microphone during review |
| Existing capture and review | PASS permission denied/late permission cleanup, actual AudioWorklet/resampling/WAV upload, stop/cancel, released tracks, editable/append/replace transcript,30second automatic stop |
| Existing safeguards | PASS4000character combined limit, context check before insertion, page hide cleanup, one explicit Ask and zero quote/order/draft POSTs |
| Author visual review | Desktop/narrow idle and recording screenshots inspected |

Two test-expectation failures are retained. First, the new keyboard test used `rawKeyDown` without the established Enter text event and did not trigger native button activation; the harness was corrected to `keyDown` plus carriage-return text and `keyUp`. Second, the old voice suite expected the active typed text to remain after a cross-tab context change; this predates the approved SNAG-008 correction. It now verifies an empty active composer and the typed text retained separately as Previous request. Application behavior was not changed to satisfy either expectation. The corrected suite uses the same frontend build.

The suite starts temporary Core/gateway/preview services and synthetic browser profiles only, then asserts service/database/reader cleanup. Owner live services and real microphone were untouched. These results are functional/safety evidence, not new recognizer accuracy, real-speaker usability or independent review evidence. Existing failed ASR quality gates remain recorded.

## Evidence and handoff

[Desktop microphone](../../integration-tests/evidence/voice-microphone-2026-12-29/voice-microphone-desktop.png) · [390px microphone](../../integration-tests/evidence/voice-microphone-2026-12-29/voice-microphone-390px.png) · [Recording stop state](../../integration-tests/evidence/voice-microphone-2026-12-29/voice-microphone-recording.png) · [Review](../../integration-tests/evidence/voice-microphone-2026-12-29/voice-review-desktop.png).

[Final suite log](../../integration-tests/evidence/voice-microphone-2026-12-29/verification.log), [initial harness failure](../../integration-tests/evidence/voice-microphone-2026-12-29/initial-keyboard-harness-failure.log), [old context expectation failure](../../integration-tests/evidence/voice-microphone-2026-12-29/previous-scope-expectation-failure.log), [browser results](../../integration-tests/evidence/voice-microphone-2026-12-29/voice-browser.json), [gateway results](../../integration-tests/evidence/voice-microphone-2026-12-29/voice-gateway.json) and [source/evidence manifest](../../integration-tests/evidence/voice-microphone-2026-12-29/manifest.json).

Refresh `/poc3` to load the updated frontend. No server restart or migration is needed for this change. Existing voice availability/configuration still applies. No commit/push was performed.
