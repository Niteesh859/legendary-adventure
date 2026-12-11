# Billing protocol for TTS generation

Approved design for duration-based dialogue generation. The current backend baseline is `4ae577c`. The approval covers the architecture and policy. Production activation, live configuration changes, and any paid provider canary require separate approval. Implementation details and launch gates are in the [milestone plan](plans/phase-4-duration-based-tts.md).

## 1. Customer credits and provider budget

| | Customer wallet | Provider budget |
|---|---|---|
| Unit | Credits, 1 credit = 1 paisa | Integer micro-USD, 1 µUSD = USD 0.000001 |
| Rate | ₹5 per minute of measured completed audio | Active versioned rate card for the request |
| Reservation buffer | Zero | 100% of forecast, with a floor at modeled maximum billable cost |
| When held | Once at job admission | Once for the complete call plan, before the first paid submission |
| Visible to customer | Credit estimate, hold and settlement | Internal only |

Keep the existing append-only customer ledger, job lifecycle, and one terminal wallet settlement or release. Provider cost is independent of customer charges and refunds. Preserve historic credit balances and rate snapshots. Decide how to treat balances issued under a different denomination before customer rollout.

## 2. Estimated duration and admission limits

Normalize each spoken turn consistently and count its text only. Sum turn counts by stable speaker ID and across the whole job. Reuse these counts for both admission and credit reservation. Style, speaker annotations and provider metadata contribute to provider input costing only.

| Scope | Maximum text tokens | Maximum estimated duration |
|---|---:|---:|
| Per speaker across the job | 218 | 120,000 ms |
| Across all speakers | 981 | 540,000 ms |

Use 550 ms per spoken-text token. With integer tokens, 218 gives 119,900 ms and 981 gives 539,550 ms. A valid job must have some spoken text. Reject excess duration or a plan that cannot fit the configured bounds before holding credits. Turn count, provider call count and the continuation deadline are configurable. Approved initial defaults are 12 turns, 12 planned calls and 60 minutes from the first durable submission. Twelve turns is a permanent ceiling in every environment (operator decision, 2026-12-11); a price may lower it but never raise it. Reject plans exceeding the turn or call limit before reserving customer credits. Validate the defaults under load before enabling live dialogue.

## 3. Provider calls and measured audio limits

Gemini 3.8 Flash TTS supports up to two prebuilt speakers per native request. Plan contiguous turns in order and execute the calls sequentially. A call can contain up to 436 spoken-text tokens from two speakers, equivalent to 239,800 estimated ms at the approved per-speaker limit. Account for each request's complete billable input independently, including repeated styles and request overhead. Use the full model input maximum of 8,192 tokens per call for exposure. Enforce bounded request bytes, style and speaker identifiers. Gemini may reject a bounded payload for its own input limit. Resolve that through the normal failure and refund path. A text-only count alone cannot validate the full Interactions payload. [Google speech generation](https://aistudio.google.com/docs/speech-generation#multi-speaker) · [Model limits](https://aistudio.google.com/docs/models/gemini-3.8-flash-tts)

The plan sends `max_output_tokens = ceil(call_estimated_ms × 26 / 1000)`. The 26 is a deliberate 4% margin above Google's published 25 audio tokens per second. The protocol's 13,926-token maximum is an outer policy guard. If a planned call exceeds a verified request cap, split at a turn boundary during planning or reject the plan before admission. A full two-speaker batch under the per-speaker limits needs up to 6,235 output tokens at 26 tokens per second. Verify that the exact deployed Gemini endpoint respects the request cap for billable audio, including incomplete/truncated responses, before enabling reduced exposure. [Interactions API](https://aistudio.google.com/api-reference/interactions-api.md) · [Google Standard pricing](https://aistudio.google.com/docs/pricing#gemini-3.8-flash-tts)

Measure real audio by counting PCM frames in verified WAVs. There is no universal 120-second cap on a provider WAV and no measured per-speaker timing check. Apply bounded per-call response bytes, execution time and the remaining final frame allowance. The combined final WAV must be usable and at most **540,000 measured ms**. Publish one verified original WAV and manifest. If any required output is unusable, partial, missing, or would exceed the final limit, fail the customer job and return the full credit hold. Keep provider costs and any uncertain exposure.

## 4. Customer credit calculation

Use integer arithmetic. Apply rounding once across the completed job.

```
estimated_ms = total_spoken_text_tokens × 550
hold         = ceil(estimated_ms × 500 / 60,000)
charge       = min(hold, ceil(measured_final_wav_ms × 500 / 60,000))
refund       = hold − charge
```

There are no input or fixed customer charges. Reserve at admission using the server calculation and the customer's credit authorization. A success writes one terminal SETTLE and refunds any difference. On failure the charge is zero and one RELEASE returns the whole reservation. At the limit, 981 tokens hold 4,497 credits. A 100-token script with any allowed style holds 459 credits. A usable 37-second WAV from that script charges 309 credits and returns 150 credits.

## 5. Provider exposure and cost

Freeze the rate card, request limits, plan and exposure in the accepted job. The December Standard input and audio output rates are USD 0.50 and USD 9 per million tokens, respectively. The corresponding rates from January 1, 2027 are USD 1 and USD 18. Reverify the active rate card for the environment before activation. [Google Standard pricing](https://aistudio.google.com/docs/pricing#gemini-3.8-flash-tts)

```
forecast_call   = rounded rate-card cost of estimated billable input and output
modeled_maximum = rounded rate-card cost of verified billable upper bounds,
                  using the full model output window until the request cap is verified
call_exposure   = max(2 × forecast_call, modeled_maximum)
job_exposure    = sum(call_exposure)
```

Round each call's rates to integer micro-USD consistently. At January rates, 100 spoken tokens estimate 1,430 output tokens. Planning with 8,192 input tokens gives a 33,932 µUSD forecast and a 67,864 µUSD buffered forecast. The full 16,384-token output window raises the reservation to 303,104 µUSD until the request cap is verified. The December Standard rate card gives 151,552 µUSD for that same full-window bound.

- Before sending the first call, atomically reserve the sum against the existing UTC monthly budget. Include current committed spend, current reservations, and outstanding older-month exposure. Record a durable fenced submission marker before each paid call.
- Use actual Gemini usage metadata and the frozen rate card to settle provider cost per call. Release the corresponding share and commit valid actual cost even when the WAV is unusable. Release proven non-billable or never-submitted shares. Preserve uncertain submitted exposure after the customer deadline refund until audited reconciliation. Never assign zero to an unknown expense or automatically repeat a submitted call.
- Stop remaining calls on cap breach, overage, pause, rate-card expiry or reserved UTC month rollover. Record valid overage evidence and pause/alert on modeled-bound violations. At expiry or rollover release unsubmitted shares, retain earlier provider expenses and resolve the customer through the normal failure or recovery path. Use the original budget month for any later cost evidence about a previously submitted call.

## 6. Tokenizer and current backend alignment

The selected first strategy is Gemini's model-specific `countTokens` for normalized spoken text, behind a versioned counting interface used by both estimate and admission. Count turns separately and sum those exact counts so grouping into provider calls does not change the customer hold. Use a bounded, server-side, non-inference request outside SQL transactions. Recheck the pricing version and authorization after counting and avoid recounting existing idempotent replays. The exact model accepted synthetic spoken-text counts in the authorized non-inference probe. The counting endpoint rejected the Interactions envelope. Its supported GenerateContent representation returned the text-only total even when speaker and style metadata were supplied. Exact full-request counting is not an admission requirement under the approved full-input allowance. See the [verification evidence and cache design](plans/phase-4-duration-based-tts.md#non-inference-tokenizer-verification). If the operation is unsupported or cannot meet quota, privacy and latency requirements, keep the v2 route gated and revisit a validated model-matched local tokenizer. Character ratios and unrelated tokenizers are excluded from the v2 billing rule. Amendment (operator decision, 2026-12-11): when `countTokens` still fails after three retries inside the same request (200, 400 and 800 ms apart, each claiming rate-limit quota, all within the request timeout), estimates and admission use an upper-bound count of the turn's UTF-8 byte length plus 8. It is never below the real count, so the hold covers the real amount and settlement still charges only measured audio. Such counts are never cached. If the upper bound exceeds a limit, admission answers 503 `TOKEN_COUNT_UNAVAILABLE` instead of a length error. Without a configured counter, admission refuses. [Google token counting](https://aistudio.google.com/docs/tokens)

| Area | Current implementation at the reviewed baseline | Required change |
|---|---|---|
| Estimate, rates, input | Byte-based text plus style and a single speaker, with immutable pricing snapshots. Sydney dev v1 had different credit rates, fees and buffers. | Add the ordered dialogue contract and versioned token/policy planner. Append the new pricing version and preserve prior jobs. |
| Provider budget | A fixed full-model token calculation and one provider operation represented by the job attempt. | Reserve a dynamic whole-plan amount, track each call and account for committed and open exposure on the same job. |
| Output and recovery | A 3,000 request-token policy schema ceiling, a 120-second actual audio limit, and one WAV checkpoint per attempt. | Use dynamically planned token limits, verify private staged segments and finalize at most 540 measured seconds in one verified WAV and manifest. |
| Operations | Existing main queue, DLQ, Scheduler, API Lambda, Worker Lambda, scoped signing, and kill switch. | Reuse these components for ordered continuation, monitoring and separately gated activation. |

## 7. Review and release

Keep provider dollar amounts, token counts and rates internal. Return safe errors and credit values to customers. Preserve idempotency and execution fencing across retries and queue duplicates. Obtain an independent read-only review after every implementation milestone, address findings, rerun affected verification and obtain independent re-review. Production schema, configuration and deployments are operator-run. Paid calls require a separate approved scope and spending bound.

The operator approved routine paid dialogue for the existing Sydney dev test organization under its USD 10 monthly application budget on December 11, 2026. An admitted schema-v2 job can run automatically while the organization's dev dialogue setting is enabled. Whole-plan provider reservation, usage reconciliation and the published full-window model bound apply to every job.
