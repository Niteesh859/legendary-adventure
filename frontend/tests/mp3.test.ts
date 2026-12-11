import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_WAV_BYTES,
  encodeTimeoutMs,
  readCapped,
  wavBytes,
} from "../lib/mp3";
import { encodeMp3 } from "../lib/mp3-encode";

/** A canonical PCM16 WAV of `frames` frames with a quiet tone. */
function wav(frames: number, rate = 24_000, channels = 1) {
  const data = frames * channels * 2;
  const buf = new ArrayBuffer(44 + data);
  const v = new DataView(buf);
  const ascii = (at: number, s: string) =>
    [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  ascii(0, "RIFF");
  v.setUint32(4, 36 + data, true);
  ascii(8, "WAVEfmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, channels, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * channels * 2, true);
  v.setUint16(32, channels * 2, true);
  v.setUint16(34, 16, true);
  ascii(36, "data");
  v.setUint32(40, data, true);
  const samples = new Int16Array(buf, 44, frames * channels);
  for (let i = 0; i < samples.length; i++)
    samples[i] = Math.round(4000 * Math.sin(i / 9));
  return buf;
}

/** A stream reader over these chunks that records whether it was cancelled. */
function reader(chunks: number[]) {
  let i = 0;
  const state = { cancelled: false, released: false };
  const r = {
    read: async () =>
      i < chunks.length
        ? { done: false, value: new Uint8Array(chunks[i]).fill(i++ + 1) }
        : { done: true, value: undefined },
    cancel: async () => {
      state.cancelled = true;
    },
    releaseLock: () => {
      state.released = true;
    },
  } as unknown as ReadableStreamDefaultReader<Uint8Array>;
  return { r, state };
}

test("wavBytes is a 44-byte header plus 16-bit samples", () => {
  assert.equal(wavBytes(1), 44 + 48_000);
  assert.equal(wavBytes(1, 16_000, 2), 44 + 64_000);
  assert.equal(wavBytes(0), 44);
});

test("MAX_WAV_BYTES fits a 540 s 24 kHz mono dialogue exactly", () => {
  assert.equal(MAX_WAV_BYTES, 44 + 540 * 48_000);
  assert.equal(MAX_WAV_BYTES, 25_920_044);
  assert.ok(MAX_WAV_BYTES > 16 * 1024 * 1024);
});

test("encodeTimeoutMs keeps 30 s for short takes and grows with long ones", () => {
  assert.equal(encodeTimeoutMs(0), 30_000);
  assert.equal(encodeTimeoutMs(wavBytes(120)), 30_250); // 120 s + header rounds up to 121 s
  assert.equal(encodeTimeoutMs(MAX_WAV_BYTES), 135_250);
});

test("readCapped joins chunks without a size hint", async () => {
  const { r, state } = reader([3, 2, 4]);
  const out = await readCapped(r, 9);
  assert.deepEqual([...out], [1, 1, 1, 2, 2, 3, 3, 3, 3]);
  assert.equal(out.buffer.byteLength, 9);
  assert.equal(state.cancelled, false);
  assert.equal(state.released, true);
});

test("readCapped fills one buffer of Content-Length, or trims it when less arrives", async () => {
  let { r } = reader([3, 2]);
  let out = await readCapped(r, 9, 5);
  assert.deepEqual([...out], [1, 1, 1, 2, 2]);
  assert.equal(out.buffer.byteLength, 5);

  ({ r } = reader([3]));
  out = await readCapped(r, 9, 5);
  assert.deepEqual([...out], [1, 1, 1]);
  assert.equal(out.buffer.byteLength, 3);
});

test("readCapped keeps everything when more arrives than Content-Length said", async () => {
  const { r } = reader([3, 2, 2]);
  const out = await readCapped(r, 9, 4);
  assert.deepEqual([...out], [1, 1, 1, 2, 2, 3, 3]);
});

test("readCapped cancels a stream over the limit, with or without a size hint", async () => {
  for (const hint of [null, 5, 99]) {
    const { r, state } = reader([5, 5]);
    await assert.rejects(readCapped(r, 9, hint), {
      message: "WAV exceeds the MP3 export file size limit.",
    });
    assert.equal(state.cancelled, true, String(hint));
    assert.equal(state.released, true, String(hint));
  }
  const { r } = reader([9]);
  assert.equal((await readCapped(r, 9)).byteLength, 9); // exactly the limit is fine
});

test("encodeMp3 encodes mono and stereo PCM16 WAVs", async () => {
  for (const channels of [1, 2]) {
    const mp3 = encodeMp3(wav(24_000, 24_000, channels));
    assert.equal(mp3.type, "audio/mpeg");
    const bytes = new Uint8Array(await mp3.arrayBuffer());
    assert.ok(bytes.length > 1000);
    assert.equal(bytes[0], 0xff); // MPEG frame sync
    assert.equal(bytes[1] & 0xe0, 0xe0);
  }
});

test("encodeMp3 rejects what is not a complete PCM16 WAV", () => {
  assert.throws(() => encodeMp3(new ArrayBuffer(10)), /Invalid WAV/);
  const cut = wav(100).slice(0, 100);
  assert.throws(() => encodeMp3(cut), /Invalid WAV/);
  const eight = wav(100);
  new DataView(eight).setUint16(34, 8, true);
  assert.throws(() => encodeMp3(eight), /Expected a PCM16 WAV/);
  const rate = wav(100);
  new DataView(rate).setUint32(24, 11_025, true);
  assert.throws(() => encodeMp3(rate), /Unsupported PCM format/);
});

test("encodeMp3 handles the largest take, a 540 s dialogue, within its timeout", async () => {
  const big = wav(540 * 24_000);
  assert.equal(big.byteLength, MAX_WAV_BYTES);
  const started = Date.now();
  const mp3 = encodeMp3(big);
  const elapsed = Date.now() - started;
  // 128 kbps for 540 s is about 8.6 MB
  assert.ok(mp3.size > 8_000_000 && mp3.size < 9_000_000, String(mp3.size));
  assert.ok(elapsed < encodeTimeoutMs(big.byteLength), `${elapsed} ms`);
});
