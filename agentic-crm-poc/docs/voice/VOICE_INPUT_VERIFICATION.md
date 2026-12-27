# Voice input implementation and verification

17 December2026. Owner explicitly authorized voice implementation after the earlier local approach was approved and parked. This delivery is an **experimental local candidate**. No owner service/configuration restart, microphone access, cloud transcription, Core/database migration, Git publication, human observation or release acceptance was performed. The Anil stale-advisory issue remains parked.

## Delivered

| Component | Implementation |
|---|---|
| Capture | Explicit microphone start, AudioWorklet mono capture, bounded resampling/PCM16 WAV, timer and30-second auto-stop, Stop/Cancel, permission/device failure fallback. Late permission, page hide, hidden tab, context change and unmount dispose owned media. [Recorder](../../chatbot-ui/src/voiceCapture.ts), [worklet](../../chatbot-ui/src/voiceCapture.worklet.js). |
| Review | Separate editable transcript; explicit Use/Append/Replace/Discard, combined4000-character check, fresh workspace verification before insertion, no automatic Ask. Original typed text retained on cancel/error. The main composer remains keyboard-editable. [VoiceInput](../../chatbot-ui/src/VoiceInput.tsx), [Contextual Assistance](../../chatbot-ui/src/ContextualAssistant.tsx). |
| Gateway | Session/origin/current-context checks, strict bounded WAV and upload deadline, immediate busy rejection, replay window, private transient files, hard recognition deadline, owned cancellation/process cleanup, final revalidation, no raw transcript/audio logs. Local recognizer gets no CRM environment credentials. [HTTP boundary](../../ai-agent/agent/voice_http.py), [service](../../ai-agent/agent/voice.py), [contract](voice-v1.openapi.json). |
| Local recognizer | whisper.cpp v1.9.6/source`96ec4d9823e9d0211944172da35f9f29134af990`, isolated CMake4.2.3 build tool, pinned base/small models. No Python/npm/system package added. Local artifacts ignored under`.voice-runtime/`. [Setup](../../scripts/setup_voice.py), [dependency pins](voice-dependencies.json). |
| Scope boundary | Contextual Assistance only; its existing product/billing/order/customer workflows receive text only after explicit Ask. No read-aloud, telephony, always-on capture, voice authentication, trusted voice action or change to Gemma. Default`CRM_VOICE_ENABLED=false`; existing keyboard/Core behavior independent. |

The approved deep-green/light-green/light-yellow glass theme is retained. Desktop/390px browser rendering was inspected. [Desktop screenshot](../../integration-tests/evidence/voice-review-desktop.png), [390px screenshot](../../integration-tests/evidence/voice-review-390px.png).

## V1 standalone synthetic panel — preserved failed gate

[Freeze/results](../../integration-tests/evidence/voice-asr-report-b278ed74-6b8e-4d55-8042-5f88d176b185.json), [dataset](../../integration-tests/voice/standalone-v1.json), [runner](../../ai-agent/experiments/voice_standalone.py). Six fictional utterances×two installed synthetic voices×two models×CPU/Metal =48started trials. No human speakers, customer audio or independent holdout. Every request launches the CLI/loads its model; “warm” means subsequent OS-cache calls, not a resident streaming recognizer. Full-stack synchronized load/memory pressure was not benchmarked.

| Candidate | Exact utterances | Critical fields | First-process ms | Subsequent p95 ms | Predeclared gate |
|---|---:|---:|---:|---:|---|
| Base CPU |7/12|58/64(90.625%)|5369.80|510.80|FAIL accuracy|
| Base Metal |7/12|58/64(90.625%)|906.08|305.72|FAIL accuracy|
| Small CPU |9/12|60/64(93.75%)|1311.26|1373.68|FAIL accuracy|
| Small Metal |9/12|60/64(93.75%)|686.70|520.97|FAIL accuracy|

The proposed95%critical-field threshold was **not lowered**. Small/Metal is selected only as the best development candidate; `selected.json` explicitly records`syntheticGatePassed:false`,`experimental:true`,`humanQualityGate:NOT_RUN`. It is not automatically enabled or quality-accepted. In the selected configuration, Aman’s “Dev Patel/prepaid” became “Dave Patel/free paid”; a six-digit reference lost a zero; Samantha’s “Dev Patel” became “Dev Paddle”. Manual review is mandatory. Runtime never invents/corrects names, account references or number semantics. The proposed real-speaker480-clip panel, CSR96-attempt study and business-value gate remain pending. Synthetic latency does not establish CSR handling-time savings.

Dependency/model build/download failures were development setup failures, not recognizer trials: interrupted/truncated GitHub archives were detected, full archive validation and exact extraction-root selection corrected setup, then the pinned build completed. They were not removed from a scored ASR denominator. No original model-quality trials were rewritten.

## Actual local ASR through HTTP

[VOICE-RUNTIME-1](../../integration-tests/evidence/voice-runtime-report-f0b0fcfa-147a-411d-bfbf-6962708c1566.json) used the selected real recognizer through an owned gateway with **Core and Gemma deliberately offline**. Two synthetic clips returned200in736.65/449.25ms, workspace unchanged, transcripts absent from logs, owned gateway cleaned, source freeze verified. The Anil45GB/699gross request transcribed correctly; the identifier clip retained its recognition error as editable text. These two successful HTTP transactions are functional smoke evidence, not two perfectly recognized quality cases.

## Automated safety and regression checks

298 agent/HTTP tests and the TypeScript/Vite production build passed. Vite reports a nonblocking~504KBchunk advisory; no unrelated bundling refactor was introduced. Tests cover format/size/duration/silence, authentication/origin, disabled/missing model, replay/concurrency, owned/foreign cancellation, session/context invalidation, task cancellation/timeout/child kill, private cleanup, transcript/control limits, and no CRM/LLM dispatch. [Service tests](../../ai-agent/tests/test_voice.py), [HTTP tests](../../ai-agent/tests/test_voice_http.py).

Actual headless Chrome AudioWorklet capture used a **synthetic microphone** plus scripted ASR to distinguish media/UI correctness from recognizer quality. Verified permission denial, late grant cleanup, stop/release, editable review, explicit append/replace, zero automatic Ask, one explicit Ask only, cancellation, length limits, actual30-second stop and page-hide cleanup. The final version also verifies a server-side workspace change before transcript insertion. [Gateway checks](../../integration-tests/voice-gateway.mjs), [browser checks](../../integration-tests/voice-browser.mjs).

Initial integration attempts retained: first browser harness generation failed before execution; next attempt exposed a real bug in same-origin availability GET handling (browser GET omits Origin). Fixed to allow authenticated same-origin/none GETs while denying foreign/cross-site requests; added regression coverage. The subsequent full media flow passed. [Final frozen six-suite run](../../integration-tests/evidence/voice-regressions-3889430f-ea4f-4989-bef7-36271309c484.json) passed6/6 with the full runtime/UI/runner/JAR source freeze unchanged: voice API/browser, contextual release, customer/registration, commercial/product/invoice, billing/order investigation and subscription journey. The final voice browser run also passed the cross-tab insertion check;6voice POSTs, exactly1explicit assistant POST, zero automatic/trusted writes and no runtime exceptions. Disposable service/database/reader/profile cleanup assertions passed. Initial failures are not counted as recognizer successes.

## Readiness and open gates

| Gate | Disposition |
|---|---|
| Local technical implementation | Delivered as experimental/off-by-default; no business authority. |
| Synthetic critical-field quality | FAILED93.75%vs95%; retained, not owner-accepted by this report. |
| Real microphone/speaker/noise/device quality | NOT_RUN; operator review required, no guaranteed recognition claim. |
| Human usability/handling-time/business value | NOT_MEASURED; runnable pack prepared, no invented participants/savings. |
| Independent code/ground-truth review and owner acceptance | PENDING. |
| Existing contextual/general/billing AI gates, M15 | Unchanged; voice does not close them or fix parked stale-advisory behavior. |

[Operator setup, manual cases and comparison pack](VOICE_MANUAL_REVIEW.md). Enable explicitly on the owner’s restarted updated agent with`CRM_VOICE_ENABLED=true`, then refresh the frontend. No Core/database change is required for voice. No live service was restarted or owner environment file modified. With the flag off or assets unavailable, typing remains available.

Final read-only audit confirmed AppleM5/17179869184bytesRAM, zero owned recognizer/test processes, zero transient voice jobs and no remaining disposable voice database. Owner gatewayPID40225 remained running. [Build/contract/cleanup checks](../../integration-tests/evidence/voice-build-contract-checks.json). No real microphone was accessed during automated work.
