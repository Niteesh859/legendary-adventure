import { createHash } from "node:crypto";

export const maxWavDurationMs = 120_000;
const headerSize = 44;
const bytesPerMs = 16;
export const maxWavBytes = headerSize + maxWavDurationMs * bytesPerMs;

function wavHeader(durationMs: number) {
  if (
    !Number.isInteger(durationMs) ||
    durationMs < 1 ||
    durationMs > maxWavDurationMs
  )
    throw new Error("Mock WAV duration exceeds supported bounds");
  const pcmBytes = durationMs * bytesPerMs;
  const header = Buffer.alloc(headerSize);
  header.write("RIFF", 0);
  header.writeUInt32LE(pcmBytes + 36, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // Mono
  header.writeUInt32LE(8_000, 24);
  header.writeUInt32LE(16_000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcmBytes, 40);
  return header;
}

export function mockWav(durationMs: number) {
  const header = wavHeader(durationMs);
  const wav = Buffer.alloc(headerSize + durationMs * bytesPerMs);
  header.copy(wav);
  for (let offset = headerSize; offset < wav.length; offset += 2) {
    const sample = (offset - headerSize) / 2;
    wav.writeInt16LE(
      Math.round(Math.sin(sample * ((2 * Math.PI * 440) / 8_000)) * 4_000),
      offset,
    );
  }
  return wav;
}

export function inspectMockWav(wav: Buffer, durationMs: number) {
  const header = wavHeader(durationMs);
  if (
    wav.length !== headerSize + durationMs * bytesPerMs ||
    !wav.subarray(0, headerSize).equals(header)
  )
    throw new Error("Invalid mock WAV");
  return {
    bytes: wav.length,
    duration_ms: durationMs,
    sample_rate_hz: 8000,
    channels: 1,
    bits_per_sample: 16,
    sha256: createHash("sha256").update(wav).digest("hex"),
  };
}
