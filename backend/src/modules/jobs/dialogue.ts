import { z } from "zod";
import { normalizeContent } from "./contracts.js";
import { geminiModel } from "../pricing/estimate.js";

/**
 * Operator decision (2026-12-11): a dialogue never has more than 12 turns, in
 * any environment. A price's own limit can only lower this.
 */
export const dialogueTurnCeiling = 12;

export const dialogueDefaults = {
  maxTurns: dialogueTurnCeiling,
  maxCalls: 12,
  continuationMinutes: 60,
};

const spokenText = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .refine(
      (value) =>
        !/[\x00\uD800-\uDFFF]/u.test(value) && !!normalizeContent(value),
    );
const speakerId = z.string().regex(/^[a-zA-Z0-9_-]{1,32}$/);
const voice = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);
export const dialogueRequest = z.strictObject({
  schema_version: z.literal(2),
  service: z.literal("tts"),
  model: z.literal(geminiModel),
  project_id: z.uuid().optional(),
  input: z.strictObject({
    speakers: z
      .array(z.strictObject({ id: speakerId, voice_id: voice }))
      .min(1)
      .max(100),
    turns: z
      .array(
        z.strictObject({
          speaker: speakerId,
          text: spokenText(8000),
          style: spokenText(500).optional(),
        }),
      )
      .min(1)
      .max(100),
  }),
});
export type DialogueRequest = z.infer<typeof dialogueRequest>;

export const dialogueLimits = z
  .strictObject({
    maxTurns: z.number().int().min(1).max(100),
    maxCalls: z.number().int().min(1).max(100),
    continuationMinutes: z.number().int().min(1).max(240),
  })
  .default(dialogueDefaults);

export const normalizeDialogue = (
  request: DialogueRequest,
): DialogueRequest => ({
  schema_version: 2,
  service: request.service,
  model: request.model,
  project_id: request.project_id?.toLowerCase(),
  input: {
    speakers: request.input.speakers
      .map((speaker) => ({ ...speaker }))
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    turns: request.input.turns.map((turn) => ({
      speaker: turn.speaker,
      text: normalizeContent(turn.text),
      ...(turn.style === undefined
        ? {}
        : { style: normalizeContent(turn.style) }),
    })),
  },
});

export function geminiDialoguePayload(
  request: DialogueRequest,
  start: number,
  end: number,
  maxOutputTokens: number,
) {
  const turns = request.input.turns.slice(start, end);
  const voiceById = new Map(
    request.input.speakers.map(({ id, voice_id }) => [id, voice_id]),
  );
  const speakers = [...new Set(turns.map(({ speaker }) => speaker))];
  const single = speakers.length === 1;
  return {
    model: request.model,
    input: [
      {
        type: "user_input",
        content: turns.map(({ speaker, text, style }) => ({
          type: "text",
          text,
          ...(!single || style
            ? {
                annotations: [
                  {
                    type: "speech_metadata",
                    ...(!single ? { speaker } : {}),
                    ...(style ? { style } : {}),
                  },
                ],
              }
            : {}),
        })),
      },
    ],
    response_format: { type: "audio", mime_type: "audio/wav" },
    generation_config: {
      speech_config: single
        ? [{ voice: voiceById.get(speakers[0]) }]
        : {
            speakers: speakers.map((speaker) => ({
              speaker,
              voice: voiceById.get(speaker),
            })),
          },
      max_output_tokens: maxOutputTokens,
    },
    store: false,
    stream: false,
  };
}
