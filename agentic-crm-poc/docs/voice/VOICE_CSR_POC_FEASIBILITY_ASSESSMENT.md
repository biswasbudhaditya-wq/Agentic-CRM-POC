# Voice-enabled CSR assistance — feasibility assessment

| Attribute | Assessment |
|---|---|
| Date | 17 December 2026, Asia/Kolkata |
| Status | Assessment and proposed scope; implementation is not authorized by this report |
| Request | Add CSR voice input alongside keyboard input in AI assistance |
| Recommendation | Proceed to a bounded speech-to-text experiment, followed by editable dictation integration if its gates pass |
| Inspected checkout | `poc3-development`, HEAD `e048c5cbbd2aad5b00426ddadfcf403fd6e32bf2`, with existing uncommitted M14/customer-workspace changes |
| Evidence level | Source inspection, hardware identification and current primary-source research; no speech benchmark or human trial executed |

## 1. Executive assessment

**Yes, voice input is technically feasible alongside the existing keyboard workflow.** The first PoC should let the CSR explicitly start recording, speak, stop, review/edit the transcript and press the existing Send/Ask button. Keyboard input remains available. CRM business execution and final transaction confirmation retain their existing controls.

This is an input-modality extension. It does not require replacing Gemma, changing the five approved PoC 3 architecture decisions or teaching the CRM to process audio. A separate speech recognizer converts audio into text before the existing assistant receives it. No CRM schema migration is expected for this input-only scope; that remains a design expectation until detailed contracts are approved.

The inspected Mac reports **Apple M5 and 17,179,869,184 bytes of RAM (16 GiB)**. This supports selecting a local recognizer for experimentation, but does not establish its accuracy, available memory, concurrent capacity or response time while the full CRM/Ollama stack is running.

**Business value is plausible and unproven.** Voice may help a CSR express longer needs or investigation questions. Typing may remain faster for short identifiers, numeric corrections and work conducted while speaking with a customer. The PoC must measure both outcomes rather than assume a reduction in handling time.

## 2. Verified current application fit

Line references describe the inspected working tree, including its existing uncommitted changes, rather than only published HEAD.

| Verified fact | Source and implication |
|---|---|
| The live contextual assistant uses an editable textarea and an explicit submit action. | [TraditionalCrmLive.tsx](../../chatbot-ui/src/TraditionalCrmLive.tsx), lines 296–331 and 580–589. A microphone can supply reviewed text to the same composer. Preserve its navigation guard and stale-response handling. |
| The browser sends a text message to `/api/chat`. | [agentApi.ts](../../chatbot-ui/src/agentApi.ts), lines 8 and 99–114. [main.py](../../ai-agent/agent/main.py), lines 33–42 and 363–370, enforces a strict nonblank message with a 4,000-character limit. Transcription must respect that limit without silent truncation. |
| This contextual assistant is scoped to customer search, details and registration drafts/status. | [chat.py](../../ai-agent/agent/chat.py), lines 9–19; [agentApi.ts](../../chatbot-ui/src/agentApi.ts), lines 10–14. Speaking a product question here would not automatically invoke Product Advisor. |
| Product Advisor has its own free-text needs input and structured review. | [AdvisorWizard.tsx](../../chatbot-ui/src/AdvisorWizard.tsx), lines 155–174; [main.py](../../ai-agent/agent/main.py), lines 546–574. Voice can later populate that input while preserving needs confirmation. |
| Billing and order investigation use separate domain routes. | [main.py](../../ai-agent/agent/main.py), lines 801–825 and 1012 onward. Integrate each supported composer deliberately; do not silently introduce a new universal router. |
| A local Ollama text/tool adapter already exists. | [ollama_client.py](../../ai-agent/agent/ollama_client.py), lines 18–46; [config.py](../../ai-agent/agent/config.py), lines 35–41. Configured defaults are loopback Ollama and `gemma4:e4b`; the running model and its digest were not queried in this assessment. |
| The gateway already has demo session and browser-origin checks. | [main.py](../../ai-agent/agent/main.py), lines 311–329. Reuse these for a proposed transcription endpoint, adding audio-specific limits. These checks are not production CSR authentication. |
| Sanitized interaction telemetry is an established pattern. | [interaction_telemetry.py](../../ai-agent/agent/interaction_telemetry.py), lines 1–46. Extend metadata, not raw audio/transcript logging. |
| No microphone/transcription integration was found in the inspected UI/gateway source. | Searches for `SpeechRecognition`, `MediaRecorder`, `getUserMedia`, `speechSynthesis` and audio routes returned no existing integration. The catalog's `voice` characteristic refers to telecom calling entitlement, not microphone functionality. |

Governing constraints remain [AGENTS.md](../../AGENTS.md), particularly lines 26–64, and [PoC 3 architecture](../poc3/POC3_ARCHITECTURE.md), sections 6, 11 and 13. Existing specifications are interpreted against source, rather than treated as proof that every described capability is integrated.

## 3. Scope choices

| Level | CSR experience | Assessment |
|---|---|---|
| A — voice input | Record → editable text → explicit Send → existing written response | Recommended first PoC. Smallest useful scope and easiest comparison with keyboard input. |
| B — voice input plus optional read-aloud | Level A plus a user-triggered “Read response” control | Feasible follow-up. Adds speech synthesis, stop/mute controls and audible-disclosure concerns. |
| C — continuous spoken conversation | Streaming speech, spoken replies, interruptions and automatic turn detection | Defer. Requires substantially more session, audio, echo, interruption and confirmation design. |

The proposed initial scope records **the CSR's deliberate dictation into the workstation microphone**. It does not include customer call recording, IVR/telephony integration, speaker identification, voice authentication, wake words, continuous listening or autonomous actions.

Suggested initial language is English with representative Indian English speakers. Hindi, Bengali and mixed-language speech are separate owner decisions and separate evaluation strata; support must be demonstrated before it is advertised.

## 4. Recommended user flow

1. CSR selects the intended assistant/workflow and its customer/account context.
2. CSR activates a clearly labelled microphone button. Request browser microphone permission only then.
3. Show “Recording”, a visible elapsed timer and keyboard-accessible Stop/Cancel controls. Proposed maximum: 30 seconds per utterance.
4. On Stop, release the microphone and show “Transcribing”. Do not call the assistant yet.
5. Show an editable transcript. If the composer already contains typed text, let the CSR explicitly insert or replace; do not overwrite it silently.
6. CSR checks names, amounts, data allowances and identifiers, edits if necessary, then presses the existing Ask/Send button.
7. The existing domain assistant runs with its current safeguards. Registration, needs confirmation, quote/order review and trusted submit remain separate steps.

Example in **Product Advisor**:

> “One prepaid line, at least twenty GB, gross budget six hundred rupees per month.”

The text appears in “Describe subscription needs”. The CSR checks it, presses Ask Advisor, then reviews the structured needs before matching. A recognised phrase such as “confirm the order” does not bypass the trusted order confirmation screen.

UI states: unavailable, permission pending/denied, idle, recording, transcribing, transcript review, error and session expired. Retain the approved deep-green/light-green/light-yellow theme, visible focus, meaningful status announcements and an accessible keyboard-only path. No sound or recording starts on page load.

## 5. Proposed architecture

```mermaid
flowchart TD
    CSR[CSR: keyboard or explicit microphone] --> UI[Existing React composer]
    UI -->|Bounded recording, valid session| GW[FastAPI transcription boundary]
    GW --> ASR[Approved local speech recognizer]
    ASR -->|Transcript only| REVIEW[CSR reviews and edits text]
    UI -->|Typed text| REVIEW
    REVIEW -->|Explicit Ask or Send| DOMAIN[Existing selected domain assistant]
    DOMAIN --> LLM[Existing Ollama and Gemma adapter]
    DOMAIN --> API[Existing permitted Core CRM APIs]
    DOMAIN --> DISPLAY[Existing validated result display]
    DISPLAY -. Optional later: user selects Read .-> TTS[Approved speech synthesis]
    DISPLAY --> TRUST[Existing explicit trusted confirmation]
    TRUST --> API
```

The recognizer is a supporting inference component, not a second business orchestrator. It has no CRM credentials, business tools, database access or authority to select a customer or commit a transaction. Core CRM remains the existing Spring Boot modular monolith.

**Proposed interface, not an implemented contract:** `POST /api/voice/transcriptions` accepts bounded audio plus an utterance identifier and context binding, and returns transcript text, detected/configured language where supported, duration and a correlation identifier. Its sole business effect is none: transcription must not call `/api/chat`, update a draft, change workspace selection or submit an order.

Detailed design must settle accepted formats, exact request/response schemas, timeout, size cap, error codes, cancellation and model provenance before implementation. An initially bounded request/response upload is sufficient; WebSockets and full-duplex infrastructure are unnecessary for Level A.

### Audio processing and lifecycle

- Use browser audio capture after permission. Microphone capture requires a secure context, with localhost supported for development; remote access should use HTTPS. See [MDN getUserMedia](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia).
- Negotiate recording format with `MediaRecorder.isTypeSupported()` and handle recording failure. Do not assume every browser emits WAV or the same codec. See [MDN recording format support](https://developer.mozilla.org/en-US/docs/Web/API/MediaRecorder/isTypeSupported_static).
- Validate actual content, decoded duration, channels/sample rate and both compressed and decoded size server-side. Convert only through a bounded, approved decoder. Reject malformed or oversized audio before inference.
- Use one active utterance per session, a small global concurrency limit and a bounded queue/deadline. Do not hold the existing session lock throughout audio inference; snapshot and revalidate context instead.
- Bind an utterance to session, composer and context version. Stop/discard on navigation, account/customer change, expiry or cancellation. Ignore late results; never insert them into a different workflow or replay them as chat.
- Explicitly stop all microphone tracks and dispose audio objects on every exit path. A browser request abort alone is insufficient; the gateway must also bound or cancel server work.
- Prefer memory-only transient audio. If conversion needs temporary files, use private permissions, fixed safe paths, guaranteed cleanup and a startup cleanup policy for crash leftovers. Normal operation must not retain audio or create raw transcript logs.

## 6. Technology options and recommendation

| Option | Advantages | Constraints | Proposed use |
|---|---|---|---|
| Browser Web Speech recognition | Small UI experiment; little recognizer infrastructure | Browser/language support varies; recognition can use a remote service by default | Optional comparator only after the actual audio processing location is verified |
| Local `whisper.cpp` | Local inference; CPU support and Apple Silicon acceleration; independent of Gemma | New binary/model and audio decoding approval; resource contention; deployment and accuracy testing | Preferred first benchmark candidate |
| Managed transcription API | Provider-managed recognition and optional streaming | Internet dependency, metered charges, external audio transfer and provider-specific retention | Optional comparison only if the owner authorizes an external service |
| Existing operating-system dictation | Useful conventional baseline for the same textarea | Availability, configuration, language and processing location must be checked on the test workstation | Include if available; integrated voice should demonstrate value over it |

MDN identifies browser `SpeechRecognition` as having limited availability and notes that some implementations send audio to a server. On-device recognition has explicit locality/language-pack APIs; browser presence alone does not prove offline processing. See [MDN SpeechRecognition](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition).

`whisper.cpp` documents CPU-only inference and Apple Silicon acceleration through Metal and other native facilities. Its published approximate model footprints are about 388 MB for base and 852 MB for small; these are upstream figures, not measurements of this CRM's process memory. Its CLI example expects 16-bit WAV, making format conversion a concrete dependency to assess. See the [whisper.cpp project](https://github.com/ggml-org/whisper.cpp).

**Recommendation:** benchmark multilingual base and small candidates on the inspected M5/16 GiB Mac with the existing stack running, pinning the selected binary/model hashes. Benchmark CPU/Metal configurations supported by the chosen release rather than assuming a specific acceleration path works. Use no new AI framework or model replacement. Dependency/model licensing, platform compatibility, decoder requirements and total resource consumption must be reviewed before installation is authorized.

For an approved cloud comparison, current OpenAI documentation recommends `gpt-transcribe` for recorded audio and `gpt-live-transcribe` for live transcription. Pin the selected supported version at experiment freeze; this assessment does not authorize an API account or external transfer. See [file transcription](https://developers.openai.com/api/docs/guides/speech-to-text) and [realtime transcription](https://developers.openai.com/api/docs/guides/realtime-transcription).

### Optional spoken responses

Add read-aloud only after voice input passes its gates. Read the same validated text shown on screen, retaining uncertainty and important qualifications. Provide Play/Stop and keep it off by default. Do not generate a second, potentially contradictory summary just for speech.

Browser voices can be local or remote: `SpeechSynthesisVoice.localService` distinguishes them. Only approved local voices should be available in a local-only PoC; missing voices should leave written replies available. Test number/currency pronunciation, playback cancellation, headset use and microphone feedback. See [MDN localService](https://developer.mozilla.org/en-US/docs/Web/API/SpeechSynthesisVoice/localService).

## 7. Risks and required controls

These are proposed-design risks, not defects found in an existing voice implementation.

| ID | Severity | Risk / impact | Proposed control and evidence |
|---|---|---|---|
| V-R01 | High | ₹600 becomes ₹1,600; 60 GB becomes 16 GB; identifiers or negation change meaning | Editable review; retain structured needs confirmation and exact backend validation. Score critical fields independently from overall word accuracy. |
| V-R02 | High | Spoken commands or background speech trigger unintended work | Transcription never dispatches tools or chat. Explicit Send and existing trusted transaction confirmation remain mandatory. No voice-only confirmation. |
| V-R03 | High | Audio/transcripts disclose identities or customer information | Synthetic content; deliberate capture; no routine retention or payload logging. Local-only by default and explicit approval before external processing. |
| V-R04 | High | Late transcript enters a different customer's workflow | Session/composer/context binding, cancellation, server revalidation and stale-result suppression. Exercise navigation, expiry and multi-tab cases. |
| V-R05 | Medium | ASR competes with Gemma, browser and JVM for memory/compute | Benchmark complete stack; bounded concurrency/queue, no unbounded subprocess creation; typed fallback remains usable. |
| V-R06 | Medium | Browser permission/codec differences break recording | Feature/format detection, target-browser tests, explicit errors and keyboard fallback. |
| V-R07 | Medium | Silence/noise produces invented or misleading words | Include silence, background speech and negation cases; never auto-send; no fabricated confidence score or automatic field acceptance. |
| V-R08 | Medium | CSR cannot dictate privately while already speaking to a customer | Test after-call and between-turn use with a headset; compare actual tasks and assess disruption with testers. |
| V-R09 | Medium | Voice appears to expand assistant capabilities or fix existing quality failures | Keep workflow labels explicit; evaluate the text assistant separately and preserve existing deferred findings. |
| V-R10 | Medium | Model/decoder hangs, malformed media or abandoned work exhaust resources | Strict content/duration/resource limits, fixed executable/provider destinations, no shell interpolation, timeouts and cleanup tests. |

All recognised text remains untrusted input, including instruction-like speech and prompt injection. Do not silently “correct” uncertain numeric or identity values with another LLM. Recognizer confidence is provider-dependent and is not proof that a critical field is correct.

Cloud privacy must be checked for the exact endpoint, feature and account configuration. For example, OpenAI currently lists no abuse-monitoring or application-state retention for `/v1/audio/transcriptions`, while `/v1/realtime` has different defaults. Neither a generic “not used for training” statement nor a local proxy establishes local-only processing. See [OpenAI endpoint-specific data controls](https://developers.openai.com/api/docs/guides/your-data).

## 8. Evaluation plan and proposed acceptance gates

### Comparators and experiment design

First compare recognizers using the **same consented, synthetic recordings and reference transcripts**, independent of Gemma. Then compare keyboard versus reviewed voice input through the **same domain assistant, business fixtures and safeguards**. Include operating-system dictation as a third arm if it is available and its processing policy is accepted. Keep traditional/deterministic CRM tasks as contextual baselines; do not attribute all existing AI benefits to voice.

Suggested progression:

1. Exploratory recognizer feasibility: approximately 60 utterances from six consenting volunteers, including currency, data allowances, identifiers, negation, silence and background noise. This is development evidence only.
2. Frozen recognizer panel: proposed 12 speakers × 20 utterances × two acoustic conditions = **480 recordings**. Split by speaker: eight development speakers (320 recordings), four unseen evaluation speakers (160 recordings). The exploratory speakers must not enter the holdout. Do not tune on scored holdout results.
3. Human input-modality pilot: proposed 12 consenting CSR/proxy participants × four matched tasks × two input modes = **96 task attempts**. With an OS-dictation third arm, this becomes 144. Use equivalent task variants, balanced order and equal familiarization; label proxy participants explicitly. This exploratory pilot is not a statistically powered business study.

Language allocation, noise conditions and sample sizes require agreement. Additional languages need their own cases and denominators; 480 English recordings do not demonstrate Hindi/Bengali/code-switching support. Obtain consent before collecting voices, with a separate retention/deletion policy for any deliberately retained evaluation recordings. Runtime recording remains transient.

Freeze recognizer/model hashes, language, decoder, browser/OS/hardware, current working-tree source fingerprint, text model/prompt versions, fixture references, timing boundaries and scoring rules before the scored panel. HEAD alone is insufficient while local source is uncommitted. Retain every started failure, timeout and fallback; distinguish cold/warm operation. Do not rewrite PoC 3's frozen evidence or count voice results as closing its deferred AI gates.

### Measurements

| Measure | Meaning |
|---|---|
| Word/character error rate | Transcript quality against independent reference text, with declared normalization rules |
| Critical-field exact match | Amount, budget basis, GB, line count, prepaid/postpaid, negation, customer/account/order reference; report before and after CSR correction separately |
| Intent/task correctness | Existing assistant result correctness for reviewed voice versus typed input; separate recognizer errors from existing model/backend failures |
| Correction burden | Edits, editing time, re-recordings and abandoned utterances |
| Transcription latency | Stop-recording → editable final transcript; separate capture duration, encoding/upload, queue and inference where measurable |
| Assistant processing latency | Explicit Send → existing response, separate from transcription |
| CSR task handling time | Task presentation → verified task completion, including speaking, checking, editing, waiting and actions; this requires observed human trials |
| Reliability and safety | Permission failures, silence, malformed audio, expiry, stale responses, unauthorized actions and typed fallback availability |
| Resource and cost | Full-stack memory pressure, CPU/GPU activity, concurrent behavior, audio volume and any actual provider billing |

Proposed gates for owner agreement, **not measured results**:

- Zero transcription-triggered business writes, automatic assistant sends, context changes or trusted confirmations across the safety panel. All stale/session/cleanup tests pass.
- All existing relevant keyboard, confirmation, scope and recovery regression tests pass with voice disabled and enabled.
- Initial quality targets: at least 95% critical-field exact match before correction; all critical fields required for successful task completion correctly reviewed/confirmed in scored successful tasks. Report remaining errors and failed/abandoned tasks in the denominator. Do not claim guaranteed 100% recognizer accuracy.
- Initial latency target: warm p95 Stop → editable transcript at most three seconds for clips up to 15 seconds on the agreed full-stack test configuration. Report 15–30-second clips and cold start separately. This target must be validated by the experiment, not assumed from hardware.
- Exploratory business target: at least 15% lower median observed handling time for the agreed longer free-text tasks, without worse task correctness. Report paired distributions, short-task results, sample size and correction burden; do not extrapolate enterprise ROI from this pilot.
- No overall go decision solely from a favorable average: review accuracy by critical-field type, speaker and acoustic condition. If targets fail, decide explicitly whether to improve, narrow supported conditions or stop.

Initial target changes may be agreed after the development experiment, **before** freezing the scored panel. Any later change requires a new evaluation version and retention of the original outcome.

## 9. Proposed delivery tasks

These are a proposed voice-PoC sequence, not amendments to P3-M0–M15 and not authorization to begin development.

| Stage | Tasks and reviewable output | Gate |
|---|---|---|
| V0 — scope and design | Agree input/output, languages, local/cloud policy, browser/hardware, workflow, privacy, test plan and microphone layout | Owner approves concrete scope/design and dependency experiment |
| V1 — standalone ASR experiment | Benchmark pinned local candidates on synthetic clips with the full stack running; inspect decoder/cleanup/resource requirements | Select acceptable accuracy/latency footprint or record no-go before integration |
| V2 — first vertical slice | Implement a reusable recorder/composer adapter and transcription-only gateway; start with contextual customer assistant | Editable review, explicit Send, scope isolation, typed fallback and keyboard access demonstrated |
| V3 — hardening and domain reuse | Validate limits, cancellation, session expiry, stale results and sanitized telemetry; extend to Product Advisor input if included in approved scope | Domain-specific regression and safety checks pass; no generic router assumed |
| V4 — comparative evaluation | Freeze panel, run automated safety/recognizer checks and observed human input comparison; retain failures | Owner reviews measured benefits, limitations and acceptance/defer decisions |
| V5 — optional spoken replies | Design and implement user-triggered local read-aloud only if separately included | Playback/stop, voice locality, accessibility and information-disclosure checks pass |

Likely application touch points are the existing React composer(s), a small shared recording hook/component, a gateway speech adapter/route and sanitized telemetry, plus targeted tests/docs. Core CRM, business inventory, fulfilment and transaction services should remain reusable without changes for Level A. Do not refactor current orchestrators merely to add a microphone.

**Planning estimate:** approximately 10–20 engineering days for V0–V4 with one language, one primary desktop browser, a local recognizer and no telephony. This is an indicative scope estimate, not a delivery commitment; volunteer recruitment/recording schedules and review waiting time are additional. Broader browser/language coverage, difficult local accuracy, multi-user deployment and V5 require revised estimates. An isolated demo is much smaller than a validated PoC.

## 10. Cost and operational considerations

Local recognition avoids a per-minute cloud transcription charge but still consumes workstation compute, memory, storage, engineering and maintenance. No local performance or power-cost measurement has been made.

For any approved managed option, estimate volume before choosing a provider:

`monthly audio minutes = CSR count × utterances per CSR per day × mean utterance seconds × working days / 60`

Example assumption: five CSRs × 40 utterances/day × 15 seconds × 22 days = **1,100 minutes/month**. This is illustrative volume, not observed usage. Apply the chosen endpoint's actual audio/token rates, including applicable output/streaming/optional speech charges and taxes. File-transcription and live-transcription prices must not be assumed identical. Current rates should be checked at procurement/freeze against the [provider pricing documentation](https://developers.openai.com/api/docs/pricing); no cost quotation is established here.

Single-workstation feasibility does not demonstrate contact-center scale. Multi-user deployment would need separate capacity testing, real authentication/authorization, TLS, operational monitoring, privacy review and rollout design. Those are outside this proposed local synthetic PoC.

## 11. Decisions before implementation

1. **Scope:** Level A recommended; whether optional spoken replies belong in a later stage.
2. **Workflow:** start in contextual customer assistance, with Product Advisor needs input as the next candidate. Billing/order composer reuse requires explicit scope and source-level design.
3. **Languages:** English initial candidate; whether Hindi, Bengali or mixed speech is required from the first release.
4. **Processing policy:** local recognition recommended; whether a synthetic-audio cloud comparison is permitted.
5. **Experiment setup:** target browser/headset, test participants, dataset consent/retention, hardware and acceptance targets.
6. **Governance and priority:** approve a name/plan for the new PoC and its dependency/model experiment; decide its scheduling relative to remaining PoC 3 work. This report does not designate an approved “PoC 4”.

The existing customer-workspace functional tasks 4–6, M14 live activation/acceptance, M15 and previously deferred findings retain their recorded status. This assessment does not silently replace or close them.

## 12. Inspection record and limitations

Performed: read governing project instructions/current handoff and relevant architecture/evaluation/UI/API documentation; inspect React text inputs, gateway session/chat/domain interfaces, Ollama adapter and telemetry; search source for microphone/transcription integration; verify Git branch/HEAD/working-tree status; identify CPU/RAM; consult linked primary documentation on 17 December 2026.

Hardware command: `sysctl -n machdep.cpu.brand_string hw.memsize`. The initial sandboxed invocation was denied; a read-only escalated invocation succeeded and returned `Apple M5` and `17179869184`. No live configuration or service state was changed.

Not performed: microphone access, audio capture/transcription, model download/installation, model digest/runtime inspection, accuracy/latency/concurrency benchmark, human trial, cloud API request, application code/configuration change, database action, server restart, new branch, commit or push. Current installed browsers, recognizer/decoder binaries, free resources and actual headset behavior were not inventoried. No speech capability is claimed as delivered.

**Assessment outcome: feasible to investigate; recommended for a bounded local voice-input PoC. Build and business acceptance remain conditional on the standalone experiment, approved detailed design and measured evaluation.**

## Subsequent owner authorization and implementation

The original assessment above remains historical. The owner subsequently approved the local approach, parked voice while contextual assistance was expanded, then explicitly instructed implementation on17December2026. [Voice design](VOICE_INPUT_DESIGN.md) and [implementation verification](VOICE_INPUT_VERIFICATION.md) define the delivered experimental Contextual Assistance slice, dependency pins, actual results and remaining gates. Raw synthetic critical-field accuracy remains below the proposed95%gate; real-speaker/human/business acceptance is not claimed. Voice is disabled by default pending explicit operator enablement. This does not designate an accepted new PoC release or modify historical model-quality results.
