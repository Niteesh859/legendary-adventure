import { createHash, randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { vi } from "vitest";
import { dialogueWavHeader } from "../../../src/modules/audio/native-wav.js";
import {
  dialogueExecutor,
  dialogueSegmentKey,
  type DialogueProvider,
} from "../../../src/modules/jobs/dialogue-execution.js";
import { createFakePool } from "./fake-pool.js";

export const sha = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");

/** PCM16 frames whose samples identify the segment and frame position. */
export function pcm(frames: number, seed: number) {
  const bytes = Buffer.alloc(frames * 2);
  for (let frame = 0; frame < Math.min(frames, 64); frame++)
    bytes.writeInt16LE(seed * 100 + frame, frame * 2);
  bytes.writeInt16LE(-seed, bytes.length - 2);
  return bytes;
}

/** A 24 kHz mono PCM16 WAV, optionally with an extra chunk before `data`. */
export function segmentWav(samples: Buffer, extra: Buffer = Buffer.alloc(0)) {
  const header = dialogueWavHeader(samples.length / 2);
  const wav = Buffer.concat([
    header.subarray(0, 36),
    extra,
    header.subarray(36),
    samples,
  ]);
  wav.writeUInt32LE(wav.length - 8, 4);
  return wav;
}

/** An odd-sized LIST chunk with its pad byte. */
export const listChunk = Buffer.concat([
  Buffer.from("LIST", "latin1"),
  Buffer.from([3, 0, 0, 0, 1, 2, 3, 0]),
]);

/** Splits bytes into the 64 KiB pieces a streamed read yields. */
export async function* chunked(bytes: Buffer, size = 64 * 1024) {
  for (let at = 0; at < bytes.length; at += size)
    yield Buffer.from(bytes.subarray(at, at + size));
}

/**
 * Object storage with S3's conditional-put semantics: an existing key is kept.
 * A streamed put publishes only a complete body whose length and SHA-256
 * match what was declared, like S3 with Content-Length and ChecksumSHA256.
 */
export function memoryStore() {
  const objects = new Map<string, Buffer>();
  const store = {
    objects,
    put: vi.fn(async (key: string, bytes: Buffer) => {
      if (!objects.has(key)) objects.set(key, Buffer.from(bytes));
    }),
    read: vi.fn(async (key: string, maxBytes: number) => {
      const bytes = objects.get(key);
      if (bytes && bytes.length > maxBytes)
        throw new Error("Local object exceeds read bound");
      return bytes && Buffer.from(bytes);
    }),
    putStream: vi.fn(
      async (
        key: string,
        body: AsyncIterable<Buffer>,
        expected: { bytes: number; sha256: string },
        _contentType: string,
      ) => {
        // A 412 answers before the body is sent.
        if (objects.has(key)) return;
        const chunks: Buffer[] = [];
        const hash = createHash("sha256");
        let bytes = 0;
        for await (const chunk of body) {
          bytes += chunk.length;
          if (bytes > expected.bytes) throw new Error("IncompleteBody");
          hash.update(chunk);
          chunks.push(Buffer.from(chunk));
        }
        if (bytes !== expected.bytes) throw new Error("IncompleteBody");
        if (hash.digest("hex") !== expected.sha256)
          throw new Error("BadDigest");
        objects.set(key, Buffer.concat(chunks));
      },
    ),
    readStream: vi.fn(async (key: string, maxBytes: number) => {
      const bytes = objects.get(key);
      if (bytes && bytes.length > maxBytes)
        throw new Error("Local object exceeds read bound");
      return bytes && chunked(Buffer.from(bytes));
    }),
    remove: vi.fn(async (key: string) => {
      objects.delete(key);
    }),
  };
  return store;
}

export function dialogueFixture(provider?: DialogueProvider) {
  const ids = {
    job: randomUUID(),
    org: randomUUID(),
    attempt: randomUUID(),
    token: randomUUID(),
    rule: randomUUID(),
  };
  const fake = createFakePool();
  const store = memoryStore();
  const send = vi.fn(async () => undefined);
  const generate = vi.fn<DialogueProvider>(
    provider ?? (async () => ({ kind: "unknown" })),
  );
  fake
    .respond(/begin_dialogue_call/, [{ claim: null }])
    .respond(/claim_dialogue_output/, [{ output: null }])
    .respond(/claim_dialogue_wake/, [{ ticket: "2026-12-11 00:00:00+00" }])
    .respond(/record_dialogue_wake/, [{ record_dialogue_wake: true }]);
  const run = dialogueExecutor({
    provider: generate,
    openStore: async () => store,
    send,
    settings: {
      leaseSeconds: 180,
      reconciliationMinutes: 15,
      cooldownSeconds: 60,
      ceilingMicroUsd: 5_000_000n,
    },
  });
  const key = (ordinal: number) =>
    dialogueSegmentKey(ids.org, ids.job, ids.attempt, ordinal);
  const prefix = `org/${ids.org}/jobs/${ids.job}/attempts/${ids.attempt}/`;
  const evidence = {
    job_id: ids.job,
    org_id: ids.org,
    attempt_id: ids.attempt,
    pricing_rule_id: ids.rule,
    pricing_version: 3,
    reserved_credits: "120",
    model: "gemini-3.8-flash-tts",
  };
  return {
    ids,
    fake,
    store,
    send,
    generate,
    key,
    prefix,
    evidence,
    run: () => run(fake.pool as unknown as Pool, ids.job),
    /** Answers claim_dialogue_output with a finalize claim over stored segments. */
    finalizeWith(segments: Buffer[], frames: number[]) {
      fake.respond(/claim_dialogue_output/, [
        {
          output: {
            ...evidence,
            mode: "finalize",
            token: ids.token,
            total_frames: frames.reduce((sum, value) => sum + value, 0),
            calls: segments.map((wav, ordinal) => ({
              ordinal,
              frames: frames[ordinal],
              sha256: sha(wav),
            })),
          },
        },
      ]);
    },
  };
}
