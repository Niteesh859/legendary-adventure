import { request } from "node:https";
import { z } from "zod";
import {
  inspectNativeWav,
  maxNativeWavBytes,
} from "../../modules/audio/native-wav.js";
import {
  geminiExpense,
  geminiModel,
  geminiRateCard,
} from "../../modules/pricing/estimate.js";
import type { MockProvider } from "../../modules/jobs/mock-execution.js";
import { ttsWavMimeType } from "../../modules/jobs/contracts.js";

const endpoint =
  "https://generativelanguage.googleapis.com/v1beta/interactions";
const maxEncodedBytes = 4 * Math.ceil(maxNativeWavBytes / 3);
const maxResponseBytes = maxEncodedBytes + 65_536;
const authorizationRejected = Symbol();
const providerThrottled = Symbol();
const snapshot = z.object({
  provider: z.literal("gemini"),
  model: z.literal(geminiModel),
  estimation_policy: z.object({
    gemini: geminiRateCard,
    voices: z.array(z.string()),
    max_input_bytes: z.number().int().min(1).max(16_384),
    max_output_ms: z.number().int().min(1).max(120_000),
  }),
  input: z.object({
    text: z.string().min(1).max(8000),
    voice_id: z.literal("Kore"),
    style: z.string().max(500).optional(),
  }),
});
const envelope = z.object({
  status: z.string().optional(),
  steps: z
    .array(
      z.object({
        type: z.string(),
        content: z.array(z.unknown()).optional(),
      }),
    )
    .optional(),
  usage: z.object({
    total_input_tokens: z.number().int().min(0).max(8192),
    total_output_tokens: z.number().int().min(0).max(16384),
    total_thought_tokens: z.literal(0).optional(),
  }),
});
const audio = z.object({
  type: z.literal("audio"),
  mime_type: z.literal(ttsWavMimeType),
  data: z.string().min(1).max(maxEncodedBytes),
});

export function geminiTts(
  apiKey: string,
  send = request,
  ceiling?: bigint,
  timeoutMs = 20_000,
): MockProvider {
  return async (input) => {
    const validated = snapshot.safeParse(input);
    if (!validated.success) return { kind: "rejected" };
    const selected = validated.data;
    const policy = selected.estimation_policy;
    if (
      Date.parse(policy.gemini.valid_until) <= Date.now() ||
      (ceiling !== undefined &&
        geminiExpense(policy.gemini, 8192, 16384) > ceiling)
    )
      return { kind: "rejected" };
    if (
      !policy.voices.includes(selected.input.voice_id) ||
      Buffer.byteLength(selected.input.text + (selected.input.style ?? "")) >
        policy.max_input_bytes
    )
      return { kind: "rejected" };
    const payload = Buffer.from(
      JSON.stringify({
        model: selected.model,
        input: [
          {
            type: "user_input",
            content: [
              {
                type: "text",
                text: selected.input.text,
                ...(selected.input.style
                  ? {
                      annotations: [
                        {
                          type: "speech_metadata",
                          style: selected.input.style,
                        },
                      ],
                    }
                  : {}),
              },
            ],
          },
        ],
        response_format: { type: "audio", mime_type: ttsWavMimeType },
        generation_config: {
          speech_config: [{ voice: selected.input.voice_id }],
          max_output_tokens: policy.gemini.max_output_tokens,
        },
        store: false,
        stream: false,
      }),
    );

    const response = await new Promise<unknown>((resolve, reject) => {
      const req = send(
        endpoint,
        {
          method: "POST",
          agent: false,
          signal: AbortSignal.timeout(timeoutMs),
          headers: {
            "x-goog-api-key": apiKey,
            "content-type": "application/json",
            "content-length": payload.length,
          },
        },
        async (res) => {
          try {
            if (res.statusCode !== 200) {
              res.destroy();
              if (res.statusCode === 429) resolve(providerThrottled);
              else
                resolve(
                  res.statusCode === 401 || res.statusCode === 403
                    ? authorizationRejected
                    : undefined,
                );
              return;
            }
            const chunks: Buffer[] = [];
            let length = 0;
            for await (const chunk of res) {
              length += chunk.length;
              if (length > maxResponseBytes)
                throw new Error("Gemini response exceeded bound");
              chunks.push(chunk);
            }
            resolve(JSON.parse(Buffer.concat(chunks, length).toString("utf8")));
          } catch (error) {
            res.destroy();
            reject(error);
          }
        },
      );
      req.once("error", reject);
      req.end(payload);
    });
    if (response === authorizationRejected) return { kind: "credential_error" };
    if (response === providerThrottled) return { kind: "throttled" };
    const parsed = envelope.safeParse(response);
    if (!parsed.success) return { kind: "unknown" };

    const { status, steps, usage } = parsed.data;
    const parts = steps
      ?.filter((step) => step.type === "model_output")
      .flatMap((step) => step.content ?? [])
      .filter(
        (part) =>
          part !== null &&
          typeof part === "object" &&
          "type" in part &&
          part.type === "audio",
      );
    let wav: Buffer | undefined;
    let duration = 0;
    if (
      status === "completed" &&
      parts?.length === 1 &&
      usage.total_output_tokens > 0
    ) {
      const sound = audio.safeParse(parts[0]);
      if (sound.success) {
        const bytes = Buffer.from(sound.data.data, "base64");
        if (bytes.toString("base64") === sound.data.data) {
          try {
            const measured = inspectNativeWav(bytes).duration_ms;
            if (measured <= policy.max_output_ms) {
              duration = measured;
              wav = bytes;
            }
          } catch {
            // Report valid metering even when unusable audio cannot be published.
          }
        }
      }
    }
    return {
      kind: "confirmed",
      actualMicroUsd: geminiExpense(
        policy.gemini,
        usage.total_input_tokens,
        usage.total_output_tokens,
      ).toString(),
      usage: {
        input_units: String(usage.total_input_tokens),
        output_tokens: String(usage.total_output_tokens),
        output_ms: String(duration),
      },
      ...(wav ? { wav } : {}),
    };
  };
}
