# Sydney dev TTS browser smoke

Scope: stage a single synthetic Gemini TTS job from a localhost Cognito build using the existing quote and admission API. Base workspace writes remain gated. The browser does not change AWS controls or select a job for paid execution. The operator uses the Phase 4 dev runbook for pricing, job selection, dispatch and rollback.

Acceptance: default hosted build remains read-only, localhost preview requests the approved model and voice, displays a server quote and maximum credit confirmation, submits with idempotency, shows the accepted job ID and follows its status. Verify against browser fixtures before requesting hosted acceptance.

The opt-in is `NEXT_PUBLIC_DEV_TTS_PREVIEW=true` in a localhost Cognito build. It permits only estimate and job admission POSTs. Speak pins the tested model and voice, confirms the current quote, and displays the accepted UUID. Job details preserve access to the UUID after navigation. The [browser handoff](../frontend-auth-handoff.md#stage-one-gemini-tts-smoke-from-localhost) covers the remaining live pricing, selected-job and control rollback steps.

The Chromium fixture verified the exact model, voice, script, maximum quote and idempotency header. It passed on an isolated localhost port because port 3000 was occupied. The deployed callback still requires localhost port 3000. The browser didn't use cloud services during testing.


## Hosted result

The signed-in localhost operator saw the live 2-credit quote, confirmed the 3-credit hold and queued one job. The confirmation button's white-on-white hover CSS was corrected and verified in Chromium, including cancellation without a submission. Missing pricing and a paused provider now have distinct messages. The approved AWS smoke completed, settled the hold and published a checksum-verified WAV. Paid controls were reset. [Evidence and repeat workflow](../phase-4-dev-handoff.md#verified-sydney-one-job-execution)

The operator confirmed audible playback and successful download of the generated WAV from the signed-in localhost frontend. The Vercel auth/workspace milestone remains read-only and requires the stable domain and API/S3 CORS checks.
