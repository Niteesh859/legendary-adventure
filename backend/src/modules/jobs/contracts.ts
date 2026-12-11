import { z } from "zod";
import type { DialogueRequest } from "./dialogue.js";

export const maxPgBigint = 9_223_372_036_854_775_807n;
export const positiveDecimal = z
  .string()
  .regex(/^[1-9][0-9]{0,18}$/)
  .refine((value) => /^\d{1,19}$/.test(value) && BigInt(value) <= maxPgBigint);
export const makeIdempotencyKey = () =>
  z.string().regex(/^[A-Za-z0-9._:-]{1,200}$/);
export const idempotencyKey = makeIdempotencyKey();

const content = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .refine(
      (value) =>
        !value.includes("\u0000") &&
        !/[\uD800-\uDFFF]/u.test(value) &&
        value.trim().length > 0,
    );
export const voiceId = z.string().regex(/^[A-Za-z0-9._-]{1,100}$/);
export const estimateRequest = z.strictObject({
  project_id: z.uuid().optional(),
  service: z.literal("tts"),
  model: z.string().regex(/^[A-Za-z0-9._-]{1,100}$/),
  input: z.strictObject({
    text: content(8_000),
    voice_id: voiceId,
    style: content(500).optional(),
  }),
});
export const admissionRequest = estimateRequest.extend({
  max_authorized_credits: positiveDecimal,
});
export const estimateResponse = z.object({
  estimated_credits: positiveDecimal,
  max_credits: positiveDecimal,
  pricing_version: z.number().int().positive(),
});
export const admissionResponse = z.object({
  job_id: z.uuid(),
  status: z.enum([
    "ACCEPTED",
    "PROCESSING",
    "RECONCILING",
    "COMPLETED",
    "FAILED",
  ]),
  settlement_status: z.enum(["RESERVED", "SETTLED", "RELEASED"]),
  reserved_credits: positiveDecimal,
});
export const creditGrantRequest = z.strictObject({
  credits: positiveDecimal,
  reason: content(500),
});
export const creditGrantResponse = z.object({
  grant_id: positiveDecimal,
  credits: positiveDecimal,
});

export type EstimateRequest = z.infer<typeof estimateRequest>;
export type AdmissionRequest = z.infer<typeof admissionRequest>;
export type DialogueAdmissionRequest = DialogueRequest & {
  max_authorized_credits: string;
};

export const ttsWavMimeType = "audio/wav";

export type OriginalGenerationInput = {
  schema_version: 1;
  text: string;
  style: string | null;
  voice_id: string;
  model_id: string;
  parameters: { response_mime_type: typeof ttsWavMimeType } & (
    | { max_output_tokens: number }
    | { duration_ms: number }
  );
};

export function normalizeContent(value: string) {
  return value.replace(/\r\n?/g, "\n").normalize("NFC").trim();
}

export function normalizeRequest(request: EstimateRequest): EstimateRequest {
  const { project_id, input } = request;
  return {
    ...request,
    project_id: project_id?.toLowerCase(),
    input: {
      text: normalizeContent(input.text),
      voice_id: input.voice_id,
      ...(input.style === undefined
        ? {}
        : { style: normalizeContent(input.style) }),
    },
  };
}
