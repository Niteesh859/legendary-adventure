# Provider spike record

## Gemini TTS — public contract reviewed 2026-12-09

Candidate for the single-speaker MVP is `gemini-3.8-flash-tts` using the unary Gemini Developer API Interactions endpoint, `POST https://generativelanguage.googleapis.com/v1beta/interactions`. Google's TypeScript example uses `@google/genai` with that API version and the prebuilt `Kore` voice. The SDK version and its retry and timeout controls still need validation. [Model card](https://aistudio.google.com/docs/models/gemini-3.8-flash-tts) · [Speech generation guide](https://aistudio.google.com/docs/speech-generation)

| Area | Public evidence and validation still needed |
| --- | --- |
| Native WAV | The documented unary output is base64 `audio/wav` with 24 kHz, mono, 16-bit PCM. Inspect the actual MIME type, RIFF chunks, channels, sample rate, sample width, duration and byte count. Verify that the downloaded original is byte-for-byte identical. [Audio format guide](https://aistudio.google.com/docs/speech-generation) |
| Usage | The API documents input and output totals and modality breakdowns. Capture which fields the exact model returns and compare measured WAV duration, reported tokens and billing. Keep charges unknown when evidence is insufficient. [Interactions API reference](https://aistudio.google.com/api-reference/interactions-api) |
| Quotas and spend | AI Studio shows project-specific active rate limits. Capture the dev project's applicable limits, billing tier and spend controls, including how and when they take effect. Set a separate application cap before enabling submissions. [Rate limits](https://aistudio.google.com/docs/rate-limits) · [Billing](https://aistudio.google.com/docs/billing) |
| Recovery and privacy | Request `store: false` for unary generation. Gemini documents that the storage flag controls later retrieval. Safe idempotent resubmission and recovery of a lost response with storage disabled remain unverified. Keep ambiguous submissions in reconciliation and use synthetic inputs for all spike requests. [Interactions API reference](https://aistudio.google.com/api-reference/interactions-api) |

Google's published **Standard paid** prices per million tokens are USD 0.50 for text input and USD 9 for audio output through December 31, 2026. From January 1, 2027, the published rates are USD 1 and USD 18. Google lists 25 output audio tokens per second. Record the rate effective at submission and validate the billing match before setting a customer price or enabling the model. [3.8 Flash TTS rates](https://aistudio.google.com/docs/pricing#gemini-3.8-flash-tts)

## Controlled spike after authorization

Approval should identify the dev Gemini project, permitted call count, spending ceiling and who will execute. Use one short synthetic line for the first successful sample. Choose explicit client and Worker deadlines with room for validation and publication. Confirm in a transport test that the client performs one HTTP submission, including on timeout. Exercise timeout, quota responses and ambiguous failures with mocks before considering additional live calls.

For one Standard paid request, the documented model limits of 8,192 input tokens and 16,384 output tokens give a conservative token-rate estimate of USD 0.151552 at the December rates and USD 0.303104 at the January rates. Recheck both sources at execution time and confirm the project tier and controls. The probe requests a 250-token output limit, but whether the candidate model honors it is unverified. The response size and client deadline bound local work. Provider billing after a timeout still requires reconciliation. [Model limits](https://aistudio.google.com/docs/models/gemini-3.8-flash-tts) · [Standard rates](https://aistudio.google.com/docs/pricing#gemini-3.8-flash-tts)

### Run one authorized request

In AI Studio, select the approved dev project, confirm the key belongs to it, and record its tier and active quotas. From the repository root, use Node 26.14.0 and `ffprobe`. Set `GEMINI_API_KEY` in the environment through your local secret workflow. Keep shell tracing off.

```bash
spike_dir="$(mktemp -d)"
node backend/scripts/gemini-tts-spike.mjs --live "$spike_dir/original.wav" &&
  ffprobe -v error \
    -show_entries stream=codec_name,channels,sample_rate,bits_per_sample,duration \
    -of json "$spike_dir/original.wav"
```

The probe uses one direct HTTPS POST, a 20-second client deadline, a 1 MiB response limit, and no redirect or automatic retry. It writes the WAV to a private file and prints HTTP status, latency in milliseconds, byte count, SHA-256, and the reported token totals it recognizes. Check for `pcm_s16le`, 24,000 Hz, one channel, 16 bits per sample, and positive duration. Check the measured WAV against the reported output tokens and the project's billed usage. On failure, the path may contain an empty file. Check the project dashboard before authorizing another call because provider expense can remain unknown.

The transport, response limits, and byte preservation have loopback test evidence. The `ffprobe` command was checked against synthetic WAV bytes. The first probe uses direct REST so the request count is observable without SDK behavior. SDK pinning and SDK retry and timeout validation remain open for the Worker adapter.

Record the date, exact SDK and API version, model, voice, latency, HTTP and provider disposition, audio metadata and digest, token counts, and observed billing. Keep private response data, credentials and customer content out of the repository. If billing arrives later, leave reconciliation evidence open until it can be matched. Record the proposed credit denomination, multiplier, estimate buffer, refund and unknown-cost policy, and spend cap separately for approval.

## Live sample — 2026-12-09

The operator raised the ceiling to USD 0.16 and authorized one paid request on the designated dev project. The direct REST probe made one submission with the configured dev key. The original synthetic WAV was saved outside the repository.

| Evidence | Observation |
| --- | --- |
| Request | `gemini-3.8-flash-tts`, `Kore`, Interactions `v1beta`, HTTP 200 and `completed` in 3,014 ms |
| Native output | 98,960 bytes, 1.900 seconds, signed 16-bit little-endian PCM, mono, 24,000 Hz |
| RIFF chunks | `fmt ` with 16 bytes, `data` with 91,200 bytes, and `C2PA` with 7,708 bytes |
| SHA-256 | `2adc75247aa31dd1dbcdad79f7b2a6469c16525e378528027d01f6dd8aafdbbc`, matched after writing |
| Usage totals | 7 input, 48 output, 0 thought, 55 total tokens |
| Expense estimate | USD 0.0004355 at published December Standard rates, or 436 micro-USD if rounded up for integer bookkeeping. Actual billed expense is pending. [Published rates](https://aistudio.google.com/docs/pricing#gemini-3.8-flash-tts) |
| Operator-reported figures | 7 input tokens, 31 output tokens, USD 0.08 shown as spent. At the same published rates, 7 input and 31 output tokens imply USD 0.0002825. The reporting window and SKU have not been matched to this request. |

`ffprobe` recognized the native format and `ffmpeg -xerror` decoded the complete audio. The production validator should walk RIFF chunks, check required PCM structures and size bounds, and preserve the original bytes including ancillary chunks. Provenance verification of the `C2PA` chunk was outside the sample. Use reported usage as evidence. The WAV duration is consistent with approximately 48 output tokens at the documented rate.

For reconciliation, capture the project's billing reporting window, timezone, Gemini SKU and charge breakdown. Compare the resulting row with the spike's timestamp and response totals. Google notes that billed usage can appear with a delay. The sample's actual billed expense remains unresolved. [Google billing reports and timing](https://aistudio.google.com/docs/billing)

The single successful sample does not verify the provider's 250-token limit, account quotas, billing match, latency distribution, lost-response recovery, SDK behavior or deployed Worker performance. Keep those checks open. Local API verification uses the [mock walkthrough](api-developer-guide.md).

The operator deferred invoice matching for local integration. A second, separately authorized request went through the Worker and signed emulator flow, producing an original WAV and a settled job. The [Phase 4 emulator evidence](plans/phase-4-gemini-tts.md#signed-api-and-emulator-evidence) records the request's usage and rate-card expense separately from invoice evidence.
