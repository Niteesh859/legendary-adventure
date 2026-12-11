import { downloadBlob, fetchAsset } from "./player";

/** Bytes of a canonical PCM16 WAV: a 44-byte header and the samples. */
export const wavBytes = (seconds: number, sampleRate = 24_000, channels = 1) =>
  44 + seconds * sampleRate * channels * 2;

// The longest take: a 540 s dialogue, 24 kHz 16-bit mono (backend/src/modules/audio/native-wav.ts), 25,920,044
// bytes. Single-voice WAVs are at most 120 s. The cap also bounds memory when a server omits Content-Length.
export const MAX_WAV_BYTES = wavBytes(540);

/** Time allowed to encode a WAV of this size: 30 s, or a quarter of the audio's length at 24 kHz 16-bit mono
 *  (the encoder runs well above 4x real time). */
export const encodeTimeoutMs = (bytes: number) =>
  Math.max(30_000, Math.ceil(bytes / 48_000) * 250);

/** Reads a stream into one buffer of at most `limit` bytes. With a `sizeHint` (Content-Length) within the limit,
 *  the buffer is allocated once and filled as chunks arrive; otherwise chunks are kept and joined at the end. */
export async function readCapped(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  limit: number,
  sizeHint: number | null = null,
): Promise<Uint8Array> {
  const tooBig = async () => {
    await reader.cancel();
    throw new Error("WAV exceeds the MP3 export file size limit.");
  };
  const hint =
    sizeHint !== null && Number.isSafeInteger(sizeHint) && sizeHint >= 0
      ? sizeHint
      : null;
  let buffer: Uint8Array | null = null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    if (hint !== null && hint > limit) return await tooBig();
    if (hint !== null) buffer = new Uint8Array(hint);
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.byteLength > limit) return await tooBig();
      if (buffer && size + value.byteLength <= buffer.byteLength)
        buffer.set(value, size);
      else {
        // More than Content-Length said: fall back to keeping chunks.
        if (buffer) chunks.push(buffer.subarray(0, size));
        buffer = null;
        chunks.push(value);
      }
      size += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  if (buffer)
    return size === buffer.byteLength ? buffer : buffer.slice(0, size);
  const joined = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return joined;
}

export async function downloadMp3(assetId: string, filename: string) {
  const response = await fetchAsset(assetId);
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Could not read WAV.");
  const length = response.headers.get("Content-Length");
  const wav = await readCapped(
    reader,
    MAX_WAV_BYTES,
    length === null ? null : Number(length),
  );

  const worker = new Worker(new URL("./mp3.worker.ts", import.meta.url));
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const mp3 = await new Promise<Blob>((resolve, reject) => {
      const fail = () => reject(new Error("Could not convert WAV to MP3."));
      timeout = setTimeout(fail, encodeTimeoutMs(wav.byteLength));
      worker.onerror = fail;
      worker.onmessage = ({ data }: MessageEvent<Blob | null>) => {
        if (data?.size) resolve(data);
        else fail();
      };
      worker.postMessage(wav.buffer, [wav.buffer]);
    });
    downloadBlob(mp3, filename);
  } finally {
    clearTimeout(timeout);
    worker.terminate();
  }
}
