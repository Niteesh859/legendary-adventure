import { downloadBlob, fetchAsset } from "./player";

// Bound memory even when a server omits Content-Length.
const MAX_WAV_BYTES = 16 * 1024 * 1024;

export async function downloadMp3(assetId: string, filename: string) {
  const response = await fetchAsset(assetId);
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Could not read WAV.");

  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_WAV_BYTES) {
        await reader.cancel();
        throw new Error("WAV exceeds the MP3 export file size limit.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const wav = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    wav.set(chunk, offset);
    offset += chunk.byteLength;
  }

  const worker = new Worker(new URL("./mp3.worker.ts", import.meta.url));
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const mp3 = await new Promise<Blob>((resolve, reject) => {
      const fail = () => reject(new Error("Could not convert WAV to MP3."));
      timeout = setTimeout(fail, 30_000);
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
