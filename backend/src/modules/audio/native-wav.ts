import { createHash } from "node:crypto";
import { maxWavDurationMs } from "./mock-wav.js";

const sampleRate = 24_000;
const bytesPerMs = 48;
export const maxNativeWavBytes = maxWavDurationMs * bytesPerMs + 256 * 1024;

export function inspectNativeWav(wav: Buffer) {
  const invalid = () => new Error("Invalid Gemini WAV");
  if (
    wav.length < 46 ||
    wav.length > maxNativeWavBytes ||
    wav.toString("latin1", 0, 4) !== "RIFF" ||
    wav.toString("latin1", 8, 12) !== "WAVE" ||
    wav.readUInt32LE(4) !== wav.length - 8
  )
    throw invalid();

  let foundFormat = false;
  let duration = 0;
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
      if (!foundFormat || duration || size === 0 || size % 2 !== 0)
        throw invalid();
      duration = Math.ceil(size / bytesPerMs);
      if (duration > maxWavDurationMs) throw invalid();
    }
  }
  if (!duration) throw invalid();
  return {
    bytes: wav.length,
    duration_ms: duration,
    sample_rate_hz: sampleRate,
    channels: 1,
    bits_per_sample: 16,
    sha256: createHash("sha256").update(wav).digest("hex"),
  };
}
