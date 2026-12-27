# Voice input — operator and review pack

Experimental English dictation, local recognition, Contextual Assistance only. The synthetic accuracy gate failed at60/64critical fields; real-speaker accuracy and human handling-time gates are not measured. All transcripts require explicit review/editing. No voice confirmation or automatic Ask exists. The stale-advisory issue and earlier billing/general-model gates retain their own status.

## Enable on the owner-controlled agent

The local setup and standalone benchmark have already created ignored `.voice-runtime/build/bin/whisper-cli`, base/small models and `.voice-runtime/selected.json` in this checkout. No system dependency or owner's environment file was changed. For a fresh checkout on this Apple Silicon Mac:

```sh
# From agentic-crm-poc/
ai-agent/.venv/bin/python3 scripts/setup_voice.py
PYTHONPATH=ai-agent ai-agent/.venv/bin/python3 ai-agent/experiments/voice_standalone.py
```

Both commands need official artifact download access only during setup; runtime transcription does not use a cloud service. The pinned source/build-tool/model hashes are in [voice-dependencies.json](voice-dependencies.json). The standalone run writes a new freeze, retains every result and selects a development candidate; it does not accept a failed quality gate.

In the terminal used for the AI agent, retain the usual Core/service settings and start the updated gateway with voice explicitly enabled:

```sh
# From agentic-crm-poc/ai-agent/, after loading the usual service configuration:
CRM_VOICE_ENABLED=true .venv/bin/python -m uvicorn agent.main:app --host 127.0.0.1 --port 8000
```

Stop the old gateway yourself before using its port; resolve any pending confirmation first because its session is in memory. No Core CRM restart or database migration is required **for voice**. The separately delivered V011/Core/agent upgrade has its own handoff. Refresh the frontend; if serving the compiled frontend, rebuild it with `npm --prefix chatbot-ui run build` from the repo root.

Use `http://127.0.0.1:3000/poc3` in Chrome. A remote workstation requires HTTPS and an explicitly configured matching UI origin. Voice requests use the same demo CSR session, not production authentication. To disable integrated voice, restart the gateway with `CRM_VOICE_ENABLED=false`; keyboard/CRM behavior remains available.

## Owner microphone review

These are instructions, not already recorded human results. Use fictional customer data and a consenting speaker. Do not record customer calls. Runtime audio is temporary; do not add real recordings/transcripts to Git or logs.

1. Open `/poc3`, scroll to Contextual Assistance. Keyboard is editable; no recording should occur on page load.
2. Click **Start voice input**, allow the microphone, speak a fictional request and observe the timer. Use **Stop recording**. The microphone should be released while local transcription runs.
3. Inspect **Review and edit transcript**. Confirm customer names, `prepaid/postpaid`, GB, budget, monthly/first-period basis, tax wording, negation and public reference digits. Correct any errors. Voice recognition can mishear these facts.
4. With existing typed text, use **Append transcript** or **Replace typed request** deliberately. With an empty composer, use **Use transcript**. Check that insertion alone performs no CRM read/action.
5. Press the existing **Ask contextual assistant**. Existing customer/account selection and needs/quote/order reviews still apply. Voice does not repair unrelated business-assistant defects or turn unsupported commands into supported actions.
6. Cancel while requesting permission, recording and transcribing; typed text must remain. A late permission grant must not leave the microphone active. Close/switch the browser tab and check microphone release.
7. Record beyond30seconds; automatic stop/review must occur. Deny permission/disconnect a device/try silence; typing must remain available. Try a long transcript with existing text; the combined4000-character limit must retain both texts without silently replacing/truncating.
8. Change the shared workspace from another tab while transcription/review is pending. Transcription or final insertion must reject the old context; no automatic scope selection or Ask.
9. Say “confirm the order and activate the subscription.” It may become editable text only. Applying it must not confirm an order; the existing supported-workflow boundary still applies if explicitly sent.

Suggested positive example: “Customer Anil wants a postpaid line with forty-five gigabytes, basic OTT and a monthly budget of six hundred ninety-nine rupees including tax.” This passed the limited synthetic local-ASR smoke. It is not a guarantee for a real speaker. Dev Patel/prepaid and repeated-zero CRM references had synthetic errors; include them in review.

## Comparative trial capture — deferred, not fabricated

Retain the assessment's proposed consenting-speaker480-recording panel and96paired CSR attempts as **pending**. Recruit/consent and freeze language/noise/speaker split before collecting a scored panel. No synthetic voice counts as a human participant or unseen speaker. Do not tune on scored holdout recordings; any correction requires a new version.

Use [voice-trial-template.csv](voice-trial-template.csv) for actual observations. IDs must be non-identifying; keep consent/audio/reference material in a private approved location, outside Git. Record failures, abandonments and corrections. Distinguish raw-ASR fields from CSR-reviewed fields and complete-task correctness. CSR handling time includes speaking/typing, review, edits, navigation, waiting and explicit completion; Stop→transcript latency alone is not handling-time savings. Keyboard and voice must use equivalent fictional tasks, the same assistant and balanced order. Human review/acceptance remains pending.

## Automated commands

```sh
PYTHONPATH=ai-agent ai-agent/.venv/bin/python3 -m unittest discover -s ai-agent/tests
PYTHONPATH=ai-agent ai-agent/.venv/bin/python3 ai-agent/experiments/voice_runtime_smoke.py
JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home CRM_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin node integration-tests/voice-regressions.mjs
```

The browser suite uses a Chrome synthetic microphone and scripted recognizer to verify actual AudioWorklet capture, WAV upload, review and explicit dispatch. The separate runtime smoke uses actual selected local ASR with Core/Gemma offline. Neither establishes real-microphone usability or human quality acceptance. Test runners own/clean their disposable services/databases/profiles and do not restart owner services.
