import { createHash } from "node:crypto";
import { maxWavDurationMs } from "./mock-wav.js";

const sampleRate = 24_000;
const bytesPerFrame = 2;
const framesPerMs = sampleRate / 1000;
const maxHeaderBytes = 256 * 1024;
export const maxDialogueWavFrames = 540 * sampleRate;
export const pcmWavByteLimit = (frames: number) =>
  frames * bytesPerFrame + maxHeaderBytes;
export const maxNativeWavBytes = pcmWavByteLimit(
  maxWavDurationMs * framesPerMs,
);

function readNativePcm(wav: Buffer, maxFrames: number) {
  const invalid = () => new Error("Invalid Gemini WAV");
  if (
    wav.length < 46 ||
    wav.length > pcmWavByteLimit(maxFrames) ||
    wav.toString("latin1", 0, 4) !== "RIFF" ||
    wav.toString("latin1", 8, 12) !== "WAVE" ||
    wav.readUInt32LE(4) !== wav.length - 8
  )
    throw invalid();

  let foundFormat = false;
  let pcm: { offset: number; frames: number } | undefined;
  for (let offset = 12; offset < wav.length; ) {
    if (offset + 8 > wav.length) throw invalid();
    const type = wav.toString("latin1", offset, offset + 4);
    const size = wav.readUInt32LE(offset + 4);
    const body = offset + 8;
    offset = body + size + (size % 2);
    if (offset > wav.length) throw invalid();
    if (type === "fmt ") {
      if (
        foundFormat ||
        size < 16 ||
        wav.readUInt16LE(body) !== 1 ||
        wav.readUInt16LE(body + 2) !== 1 ||
        wav.readUInt32LE(body + 4) !== sampleRate ||
        wav.readUInt32LE(body + 8) !== sampleRate * 2 ||
        wav.readUInt16LE(body + 12) !== 2 ||
        wav.readUInt16LE(body + 14) !== 16
      )
        throw invalid();
      foundFormat = true;
    } else if (type === "data") {
      if (!foundFormat || pcm || size === 0 || size % bytesPerFrame !== 0)
        throw invalid();
      const frames = size / bytesPerFrame;
      if (frames > maxFrames) throw invalid();
      pcm = { offset: body, frames };
    }
  }
  if (!pcm) throw invalid();
  return pcm;
}

export function inspectNativeWav(wav: Buffer) {
  const { frames } = readNativePcm(wav, maxWavDurationMs * framesPerMs);
  return {
    bytes: wav.length,
    duration_ms: Math.ceil(frames / framesPerMs),
    sample_rate_hz: sampleRate,
    channels: 1,
    bits_per_sample: 16,
    sha256: createHash("sha256").update(wav).digest("hex"),
  };
}

export function inspectDialogueWav(
  wav: Buffer,
  remainingFrames = maxDialogueWavFrames,
) {
  if (
    !Number.isInteger(remainingFrames) ||
    remainingFrames < 1 ||
    remainingFrames > maxDialogueWavFrames
  )
    throw new Error("Invalid dialogue WAV frame allowance");
  const pcm = readNativePcm(wav, remainingFrames);
  return {
    ...pcm,
    duration_ms: Math.ceil(pcm.frames / framesPerMs),
    sha256: createHash("sha256").update(wav).digest("hex"),
  };
}

export function dialogueWavHeader(frames: number) {
  if (!Number.isInteger(frames) || frames < 1 || frames > maxDialogueWavFrames)
    throw new Error("Invalid dialogue WAV frame count");
  const header = Buffer.alloc(44);
  const dataBytes = frames * bytesPerFrame;
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + dataBytes, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * bytesPerFrame, 28);
  header.writeUInt16LE(bytesPerFrame, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(dataBytes, 40);
  return header;
}
