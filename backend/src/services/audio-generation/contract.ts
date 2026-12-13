/**
 * Sound effects (sfx) and Music (bgm) request contract
 * (docs/plans/phase-8-sfx-music.md, "API contract"). Text prompts only.
 */
import { z } from "zod";
import {
  admissionResponse,
  normalizeContent,
  positiveDecimal,
} from "../../modules/jobs/contracts.js";

export const audioServices = ["sfx", "bgm"] as const;
export type AudioService = (typeof audioServices)[number];

export const audioPromptLimits = { min: 3, max: 1000 } as const;

/** Catalog wording per service. */
export const audioServiceText: Record<
  AudioService,
  { asset: string; summary: string; disabled: string }
> = {
  sfx: {
    asset: "Sound effect",
    summary: "Sound effects from a description",
    disabled: "Sound effects are not enabled",
  },
  bgm: {
    asset: "Music",
    summary: "Music from a description",
    disabled: "Music is not enabled",
  },
};

/**
 * Text whose normalized form has min..max characters, counted as Postgres
 * counts them (code points), without NUL or lone surrogates.
 */
const prompt = z
  .string()
  .max(audioPromptLimits.max * 4)
  .refine((value) => {
    if (/[\x00\uD800-\uDFFF]/u.test(value)) return false;
    const length = [...normalizeContent(value)].length;
    return length >= audioPromptLimits.min && length <= audioPromptLimits.max;
  })
  .meta({ minLength: audioPromptLimits.min, maxLength: audioPromptLimits.max });

export function audioRequest<S extends AudioService>(service: S) {
  return z.strictObject({
    service: z.literal(service),
    project_id: z.uuid().optional(),
    prompt,
  });
}
export function audioAdmissionRequest<S extends AudioService>(service: S) {
  return audioRequest(service).extend({
    max_authorized_credits: positiveDecimal,
  });
}

export type AudioRequest = {
  service: AudioService;
  project_id?: string | undefined;
  prompt: string;
};
export type AudioAdmissionRequest = AudioRequest & {
  max_authorized_credits: string;
};

export const audioEstimateResponse = z.object({
  estimated_credits: positiveDecimal.describe(
    "Reserved at admission: the held length (max_output_ms)",
  ),
  max_credits: positiveDecimal.describe(
    "The most the job can be charged (provider_max_output_ms); authorize at least this",
  ),
  pricing_version: z.number().int().positive(),
  credits_per_minute: positiveDecimal,
  max_output_ms: z
    .number()
    .int()
    .positive()
    .describe("The held length; a longer clip is charged per minute past it"),
  provider_max_output_ms: z.number().int().positive(),
});
export const audioAdmissionResponse = admissionResponse.extend({
  service: z.enum(audioServices),
});

/** jobs.normalized_input of an sfx or bgm job. */
export type AudioInput = { prompt: string };

export function normalizeAudio(request: AudioRequest): {
  project_id?: string;
  input: AudioInput;
} {
  return {
    ...(request.project_id === undefined
      ? {}
      : { project_id: request.project_id.toLowerCase() }),
    input: { prompt: normalizeContent(request.prompt) },
  };
}

/**
 * The prompt sent to Seed Audio, which has no length parameter: the user's
 * description and a length hint at the held length (Claude's decision). A
 * longer clip is kept and charged past the hold (operator, 2026-12-13).
 */
export function providerPrompt(input: AudioInput, maxOutputMs: number) {
  const seconds = Math.floor(maxOutputMs / 1000);
  return `${input.prompt}\n\nLength: about ${seconds} seconds at most, no longer.`;
}
