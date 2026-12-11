import {
  dialogueWavHeader,
  inspectDialogueWav,
  maxDialogueWavFrames,
} from "../audio/native-wav.js";
import { maxProviderInputTokens } from "../pricing/dialogue-estimate.js";
import type { DialogueProvider } from "./dialogue-execution.js";

const framesPerMs = 24;
const msPerWord = 550;
const outputTokensPerSecond = 25;

/**
 * A local, network-free stand-in for the Gemini dialogue adapter. The WAV
 * length follows the payload deterministically (550 ms per spoken word),
 * bounded by the remaining frame allowance and kept strictly below the
 * request's output cap so it is metered like a completed call.
 */
export const mockDialogueProvider: DialogueProvider = async (
  payload,
  remainingFrames,
) => {
  const cap = payload.generation_config.max_output_tokens;
  if (
    !Number.isInteger(cap) ||
    cap < 2 ||
    !Number.isInteger(remainingFrames) ||
    remainingFrames < 1 ||
    remainingFrames > maxDialogueWavFrames
  )
    return { kind: "non_billable" };
  const words = payload.input
    .flatMap(({ content }) => content)
    .reduce(
      (count, { text }) => count + text.split(/\s+/u).filter(Boolean).length,
      0,
    );
  // Output tokens are ceil(ms * 25 / 1000); this bound keeps them below the cap.
  const capMs = Math.floor(((cap - 1) * 1000) / outputTokensPerSecond);
  const frames = Math.min(
    Math.min(words * msPerWord, capMs) * framesPerMs,
    remainingFrames,
  );
  if (frames < 1) return { kind: "non_billable" };

  const wav = Buffer.alloc(44 + frames * 2);
  dialogueWavHeader(frames).copy(wav);
  for (let frame = 0; frame < frames; frame++)
    wav.writeInt16LE(
      Math.round(Math.sin((frame * 2 * Math.PI * 220) / 24_000) * 3_000),
      44 + frame * 2,
    );
  const durationMs = Math.ceil(frames / framesPerMs);
  const payloadBytes = Buffer.byteLength(JSON.stringify(payload));
  return {
    kind: "usable",
    inputTokens: Math.min(
      maxProviderInputTokens,
      Math.max(1, Math.ceil(payloadBytes / 4)),
    ),
    outputTokens: Math.max(
      1,
      Math.ceil((durationMs * outputTokensPerSecond) / 1000),
    ),
    wav,
    pcm: inspectDialogueWav(wav, remainingFrames),
  };
};
