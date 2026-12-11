// WAV to MP3, run by lib/mp3.worker.ts. Kept apart from the worker so `pnpm test` can run it in Node.

import { Mp3Encoder } from "@breezystack/lamejs";

/** A PCM16 WAV (mono or stereo) as a 128 kbps MP3. Reads 1,152 frames at a time, so beyond the WAV itself only
 *  the MP3 is held in memory. Throws on anything that is not a complete PCM16 WAV. */
export function encodeMp3(wav: ArrayBuffer) {
  const view = new DataView(wav);
  if (
    view.byteLength < 44 ||
    view.getUint32(0) !== 0x52494646 ||
    view.getUint32(8) !== 0x57415645 ||
    view.getUint32(4, true) !== wav.byteLength - 8
  )
    throw new Error("Invalid WAV");

  let format: number | undefined;
  let data: { start: number; size: number } | undefined;
  for (let offset = 12; offset + 8 <= view.byteLength; ) {
    const id = view.getUint32(offset);
    const size = view.getUint32(offset + 4, true);
    const start = offset + 8;
    if (start + size > view.byteLength) throw new Error("Incomplete WAV");
    if (id === 0x666d7420 && size >= 16) format = start;
    if (id === 0x64617461) data = { start, size };
    offset = start + size + (size % 2);
  }
  if (
    format === undefined ||
    !data ||
    !data.size ||
    view.getUint16(format, true) !== 1 ||
    view.getUint16(format + 14, true) !== 16
  )
    throw new Error("Expected a PCM16 WAV");

  const channels = view.getUint16(format + 2, true);
  const rate = view.getUint32(format + 4, true);
  if (
    (channels !== 1 && channels !== 2) ||
    ![16000, 22050, 24000, 32000, 44100, 48000].includes(rate) ||
    data.size % (channels * 2)
  )
    throw new Error("Unsupported PCM format");

  const encoder = new Mp3Encoder(channels, rate, 128);
  const chunks: BlobPart[] = [];
  const frames = data.size / (channels * 2);
  const left = new Int16Array(1152);
  const right = channels === 2 ? new Int16Array(1152) : undefined;
  for (let start = 0; start < frames; start += left.length) {
    const count = Math.min(left.length, frames - start);
    for (let i = 0; i < count; i++) {
      const offset = data.start + (start + i) * channels * 2;
      left[i] = view.getInt16(offset, true);
      if (right) right[i] = view.getInt16(offset + 2, true);
    }
    const bytes = encoder.encodeBuffer(
      left.subarray(0, count),
      right?.subarray(0, count),
    );
    if (bytes.length) chunks.push(Uint8Array.from(bytes));
  }
  chunks.push(Uint8Array.from(encoder.flush()));
  return new Blob(chunks, { type: "audio/mpeg" });
}
