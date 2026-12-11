import { createHash } from "node:crypto";
import { afterEach, expect, test, vi } from "vitest";
import {
  dialogueWavHeader,
  inspectDialogueWav,
  maxDialogueWavFrames,
} from "../../src/modules/audio/native-wav.js";
import { dialogueStreamChunkBytes } from "../../src/modules/jobs/dialogue-execution.js";
import {
  chunked,
  dialogueFixture,
  listChunk,
  pcm,
  segmentWav,
  sha,
} from "./helpers/dialogue-execution.helpers.js";

afterEach(() => {
  vi.restoreAllMocks();
});

function storedSegments(
  fixture: ReturnType<typeof dialogueFixture>,
  samples: Buffer[],
  extras: Buffer[] = [],
) {
  const segments = samples.map((bytes, index) =>
    segmentWav(bytes, extras[index]),
  );
  segments.forEach((wav, ordinal) =>
    fixture.store.objects.set(fixture.key(ordinal), wav),
  );
  fixture.finalizeWith(
    segments,
    samples.map((bytes) => bytes.length / 2),
  );
  return segments;
}

test("joins checkpoints in order under one RIFF header and settles the verified WAV", async () => {
  const fixture = dialogueFixture();
  const samples = [pcm(5, 1), pcm(7, 2), pcm(3, 3)];
  const segments = storedSegments(fixture, samples, [
    Buffer.alloc(0),
    listChunk,
  ]);
  fixture.fake.respond(/settle_dialogue_output/, [{ settled: true }]);

  await expect(fixture.run()).resolves.toEqual({ status: "completed" });

  const expected = Buffer.concat([dialogueWavHeader(15), ...samples]);
  const original = fixture.store.objects.get(fixture.prefix + "original.wav");
  expect(original?.equals(expected)).toBe(true);
  const manifest = JSON.parse(
    fixture.store.objects
      .get(fixture.prefix + "manifest.json")!
      .toString("utf8"),
  );
  expect(manifest).toEqual({
    schema_version: 2,
    evidence: {
      ...fixture.evidence,
      provider: "gemini",
      calls: segments.map((wav, ordinal) => ({
        ordinal,
        frames: samples[ordinal].length / 2,
        sha256: sha(wav),
      })),
    },
    wav: {
      bytes: 74,
      frames: 15,
      duration_ms: 1,
      sample_rate_hz: 24000,
      channels: 1,
      bits_per_sample: 16,
      sha256: sha(expected),
    },
  });
  expect(fixture.fake.find(/settle_dialogue_output/)[0].values).toEqual([
    fixture.ids.job,
    fixture.ids.attempt,
    fixture.ids.token,
    74,
    sha(expected),
    15,
  ]);
  // Settled checkpoints are removed; the final WAV and manifest remain.
  expect([...fixture.store.objects.keys()].sort()).toEqual(
    [fixture.prefix + "manifest.json", fixture.prefix + "original.wav"].sort(),
  );
  expect(fixture.generate).not.toHaveBeenCalled();
});

test("a missing checkpoint fails the output without publishing anything", async () => {
  const fixture = dialogueFixture();
  storedSegments(fixture, [pcm(4, 1), pcm(4, 2)]);
  fixture.store.objects.delete(fixture.key(1));
  fixture.fake.respond(/fail_dialogue_output/, [{ status: "refunded" }]);

  await expect(fixture.run()).resolves.toEqual({ status: "refunded" });

  expect(fixture.fake.find(/fail_dialogue_output/)[0].values).toEqual([
    fixture.ids.job,
    fixture.ids.attempt,
    fixture.ids.token,
    null,
  ]);
  expect(fixture.store.put).not.toHaveBeenCalled();
  expect(fixture.fake.find(/settle_dialogue_output/)).toHaveLength(0);
});

test("a checkpoint whose hash changed throws without settling", async () => {
  const fixture = dialogueFixture();
  storedSegments(fixture, [pcm(4, 1), pcm(4, 2)]);
  const changed = segmentWav(pcm(4, 9));
  fixture.store.objects.set(fixture.key(1), changed);

  await expect(fixture.run()).rejects.toThrow(
    "Dialogue segment differs from its checkpoint",
  );
  expect(fixture.store.put).not.toHaveBeenCalled();
  expect(
    fixture.fake.find(/settle_dialogue_output|fail_dialogue_output/),
  ).toHaveLength(0);
});

test("a retried finalization reuses identical objects and verifies them", async () => {
  const fixture = dialogueFixture();
  storedSegments(fixture, [pcm(6, 1), pcm(2, 2)]);
  fixture.fake.respondOnce(
    /settle_dialogue_output/,
    new Error("connection reset"),
  );
  await expect(fixture.run()).rejects.toThrow("connection reset");
  const first = fixture.store.objects.get(fixture.prefix + "original.wav");
  expect(fixture.store.remove).not.toHaveBeenCalled();

  fixture.fake.respond(/settle_dialogue_output/, [{ settled: true }]);
  await expect(fixture.run()).resolves.toEqual({ status: "completed" });
  expect(
    fixture.store.objects.get(fixture.prefix + "original.wav")?.equals(first!),
  ).toBe(true);
});

test("a failed checkpoint removal after settlement still completes and leaves the rest for the sweep", async () => {
  const fixture = dialogueFixture();
  storedSegments(fixture, [pcm(4, 1), pcm(3, 2)]);
  fixture.fake.respond(/settle_dialogue_output/, [{ settled: true }]);
  fixture.store.remove.mockImplementationOnce(async () => {
    throw new Error("simulated storage outage");
  });

  await expect(fixture.run()).resolves.toEqual({ status: "completed" });

  expect(fixture.fake.find(/settle_dialogue_output/)).toHaveLength(1);
  expect(fixture.store.remove.mock.calls.map(([key]) => key)).toEqual([
    fixture.key(0),
    fixture.key(1),
  ]);
  expect(fixture.store.objects.has(fixture.key(0))).toBe(true);
  expect(fixture.store.objects.has(fixture.key(1))).toBe(false);
});

test("a stale settlement keeps checkpoints", async () => {
  const fixture = dialogueFixture();
  storedSegments(fixture, [pcm(2, 1)]);
  fixture.fake.respond(/settle_dialogue_output/, [{ settled: false }]);
  await expect(fixture.run()).resolves.toEqual({ status: "stale" });
  expect(fixture.store.objects.has(fixture.key(0))).toBe(true);
});

test("accepts exactly 540 seconds across checkpoints and rejects one frame more", async () => {
  const fixture = dialogueFixture();
  const half = maxDialogueWavFrames / 2;
  storedSegments(fixture, [pcm(half, 1), pcm(half, 2)]);
  fixture.fake.respond(/settle_dialogue_output/, [{ settled: true }]);

  await expect(fixture.run()).resolves.toEqual({ status: "completed" });
  const [, , , bytes, , frames] = fixture.fake.find(/settle_dialogue_output/)[0]
    .values!;
  expect([bytes, frames]).toEqual([
    44 + 2 * maxDialogueWavFrames,
    maxDialogueWavFrames,
  ]);
  fixture.store.objects.clear();

  const over = dialogueFixture();
  storedSegments(over, [pcm(half, 1), pcm(half + 1, 2)]);
  await expect(over.run()).rejects.toThrow();
  expect(over.store.put).not.toHaveBeenCalled();
  expect(over.fake.find(/settle_dialogue_output/)).toHaveLength(0);
});

/** The former in-memory assembly, kept as the byte-for-byte reference. */
function legacyAssembly(segments: Buffer[]) {
  const frames = segments.map((wav) => inspectDialogueWav(wav).frames);
  const total = frames.reduce((sum, value) => sum + value, 0);
  const output = Buffer.alloc(44 + 2 * total);
  dialogueWavHeader(total).copy(output);
  let cursor = 44;
  for (const segment of segments) {
    const pcm = inspectDialogueWav(segment);
    cursor += segment.copy(
      output,
      cursor,
      pcm.offset,
      pcm.offset + 2 * pcm.frames,
    );
  }
  return output;
}

const original = (fixture: ReturnType<typeof dialogueFixture>) =>
  fixture.store.objects.get(fixture.prefix + "original.wav");

test("streams a WAV byte-identical to the former in-memory assembly for several segment layouts", async () => {
  const layouts: Array<{ frames: number[]; extras?: Buffer[] }> = [
    { frames: [1] },
    { frames: [5, 7, 3], extras: [Buffer.alloc(0), listChunk, listChunk] },
    { frames: [32_768] }, // exactly one stream piece
    { frames: [32_769, 1, 40_000], extras: [listChunk] }, // crosses pieces
    { frames: [3, 1_000, 17, 24_000, 2, 9, 11, 50_001, 4, 6, 8, 12_345] },
  ];
  for (const { frames, extras } of layouts) {
    const fixture = dialogueFixture();
    const segments = storedSegments(
      fixture,
      frames.map((count, index) => pcm(count, index + 1)),
      extras,
    );
    fixture.fake.respond(/settle_dialogue_output/, [{ settled: true }]);

    await expect(fixture.run()).resolves.toEqual({ status: "completed" });

    const expected = legacyAssembly(segments);
    expect(original(fixture)?.equals(expected)).toBe(true);
    expect(
      fixture.fake.find(/settle_dialogue_output/)[0].values?.slice(3),
    ).toEqual([expected.length, sha(expected), expected.length / 2 - 22]);
    expect(fixture.store.put).not.toHaveBeenCalledWith(
      fixture.prefix + "original.wav",
      expect.anything(),
      expect.anything(),
    );
  }
});

test("hands storage a lazy body of bounded pieces and holds at most one segment", async () => {
  const fixture = dialogueFixture();
  const frames = [50_000, 70_000, 30_000];
  storedSegments(
    fixture,
    frames.map((count, index) => pcm(count, index + 1)),
  );
  fixture.fake.respond(/settle_dialogue_output/, [{ settled: true }]);
  const events: string[] = [];
  let streaming = false;
  let readPcm = 0;
  let consumed = 0;
  let held = 0;
  const read = fixture.store.read.getMockImplementation()!;
  fixture.store.read.mockImplementation(async (key, maxBytes) => {
    const ordinal = frames.findIndex((_, index) => fixture.key(index) === key);
    if (ordinal >= 0) {
      events.push(`${streaming ? "stream" : "verify"}:${ordinal}`);
      if (streaming) {
        // The previous segment was fully handed over before this one is read.
        expect(readPcm).toBe(consumed - 44);
        readPcm += 2 * frames[ordinal];
        held = Math.max(held, readPcm - (consumed - 44));
      }
    }
    return read(key, maxBytes);
  });
  const putStream = fixture.store.putStream.getMockImplementation()!;
  fixture.store.putStream.mockImplementation(
    async (key, body, expected, type) => {
      expect(Buffer.isBuffer(body)).toBe(false);
      expect(Symbol.asyncIterator in body).toBe(true);
      streaming = true;
      async function* observed() {
        for await (const chunk of body) {
          expect(chunk.length).toBeLessThanOrEqual(dialogueStreamChunkBytes);
          consumed += chunk.length;
          yield chunk;
        }
      }
      // Nothing is read before storage pulls the body.
      expect(events).toEqual(["verify:0", "verify:1", "verify:2"]);
      await putStream(key, observed(), expected, type);
      streaming = false;
    },
  );

  await expect(fixture.run()).resolves.toEqual({ status: "completed" });

  expect(events).toEqual([
    "verify:0",
    "verify:1",
    "verify:2",
    "stream:0",
    "stream:1",
    "stream:2",
  ]);
  expect(consumed).toBe(44 + 2 * 150_000);
  expect(held).toBe(2 * Math.max(...frames));
});

test("a checkpoint missing midway refunds before any upload and reads no further", async () => {
  const fixture = dialogueFixture();
  storedSegments(fixture, [pcm(4, 1), pcm(4, 2), pcm(4, 3), pcm(4, 4)]);
  fixture.store.objects.delete(fixture.key(2));
  fixture.fake.respond(/fail_dialogue_output/, [{ status: "refunded" }]);

  await expect(fixture.run()).resolves.toEqual({ status: "refunded" });

  expect(fixture.store.putStream).not.toHaveBeenCalled();
  expect(original(fixture)).toBeUndefined();
  expect(fixture.store.read.mock.calls.map(([key]) => key)).toEqual([
    fixture.key(0),
    fixture.key(1),
    fixture.key(2),
  ]);
  expect(fixture.fake.find(/settle_dialogue_output/)).toHaveLength(0);
});

test("a checkpoint that vanishes during the upload aborts it, publishes nothing, and the next run refunds", async () => {
  const fixture = dialogueFixture();
  storedSegments(fixture, [pcm(4, 1), pcm(40_000, 2), pcm(4, 3)]);
  const read = fixture.store.read.getMockImplementation()!;
  let reads = 0;
  fixture.store.read.mockImplementation(async (key, maxBytes) => {
    if (key === fixture.key(1) && ++reads === 2)
      fixture.store.objects.delete(key);
    return read(key, maxBytes);
  });

  await expect(fixture.run()).rejects.toThrow(
    "Dialogue segment vanished during assembly",
  );
  expect(fixture.store.putStream).toHaveBeenCalledOnce();
  expect(original(fixture)).toBeUndefined();
  expect(
    fixture.fake.find(/settle_dialogue_output|fail_dialogue_output/),
  ).toHaveLength(0);

  fixture.fake.respond(/fail_dialogue_output/, [{ status: "refunded" }]);
  await expect(fixture.run()).resolves.toEqual({ status: "refunded" });
  expect(fixture.store.putStream).toHaveBeenCalledOnce();
  expect(original(fixture)).toBeUndefined();
});

test("a checkpoint that changes during the upload aborts it and publishes nothing", async () => {
  const fixture = dialogueFixture();
  storedSegments(fixture, [pcm(4, 1), pcm(4, 2)]);
  const read = fixture.store.read.getMockImplementation()!;
  let reads = 0;
  fixture.store.read.mockImplementation(async (key, maxBytes) => {
    if (key === fixture.key(1) && ++reads === 2) return segmentWav(pcm(4, 9));
    return read(key, maxBytes);
  });

  await expect(fixture.run()).rejects.toThrow(
    "Dialogue segment differs from its checkpoint",
  );
  expect(fixture.store.putStream).toHaveBeenCalledOnce();
  expect(original(fixture)).toBeUndefined();
  expect(
    fixture.fake.find(/settle_dialogue_output|fail_dialogue_output/),
  ).toHaveLength(0);
});

test("a failed upload publishes nothing and a rerun completes from the stored segments", async () => {
  const fixture = dialogueFixture();
  const segments = storedSegments(fixture, [pcm(40_000, 1), pcm(30_000, 2)]);
  fixture.fake.respond(/settle_dialogue_output/, [{ settled: true }]);
  fixture.store.putStream.mockImplementationOnce(async (_key, body) => {
    let received = 0;
    for await (const chunk of body)
      if ((received += chunk.length) > 65_536)
        throw new Error("connection reset");
  });

  await expect(fixture.run()).rejects.toThrow("connection reset");
  expect(original(fixture)).toBeUndefined();
  expect(fixture.store.put).not.toHaveBeenCalled();
  expect(fixture.fake.find(/settle_dialogue_output/)).toHaveLength(0);

  await expect(fixture.run()).resolves.toEqual({ status: "completed" });
  expect(original(fixture)?.equals(legacyAssembly(segments))).toBe(true);
  expect(fixture.store.putStream).toHaveBeenCalledTimes(2);
});

test("a read-back that differs from the assembly, or is missing, stops before the manifest", async () => {
  const altered = (bytes: Buffer) => {
    const copy = Buffer.from(bytes);
    copy[copy.length - 1] ^= 0xff;
    return copy;
  };
  for (const readBack of [
    (bytes: Buffer) => chunked(altered(bytes)),
    (bytes: Buffer) => chunked(bytes.subarray(0, bytes.length - 2)),
    () => undefined,
  ]) {
    const fixture = dialogueFixture();
    storedSegments(fixture, [pcm(6, 1), pcm(2, 2)]);
    fixture.store.readStream.mockImplementationOnce(async (key) =>
      readBack(fixture.store.objects.get(key)!),
    );

    await expect(fixture.run()).rejects.toThrow(
      "Stored dialogue WAV differs from assembly",
    );
    expect(fixture.store.put).not.toHaveBeenCalled();
    expect(fixture.fake.find(/settle_dialogue_output/)).toHaveLength(0);
  }
});

test("an earlier upload already in place is judged by its read-back, not trusted", async () => {
  const fixture = dialogueFixture();
  const segments = storedSegments(fixture, [pcm(6, 1), pcm(2, 2)]);
  const expected = legacyAssembly(segments);
  const stale = Buffer.from(expected);
  stale[50] ^= 0xff;
  fixture.store.objects.set(fixture.prefix + "original.wav", stale);

  await expect(fixture.run()).rejects.toThrow(
    "Stored dialogue WAV differs from assembly",
  );
  expect(original(fixture)?.equals(stale)).toBe(true);
  expect(fixture.fake.find(/settle_dialogue_output/)).toHaveLength(0);
});

test("a 540 s job of 12 lazily generated segments streams without allocating the whole WAV", async () => {
  const fixture = dialogueFixture();
  const frames = Array.from({ length: 12 }, () => maxDialogueWavFrames / 12);
  const total = maxDialogueWavFrames;
  const bytes = 44 + 2 * total;
  // Each segment is generated on demand and never kept by the store.
  const generate = (ordinal: number) =>
    segmentWav(pcm(frames[ordinal], ordinal + 1));
  const segmentSha = frames.map((_, ordinal) => sha(generate(ordinal)));
  const expectedHash = createHash("sha256").update(dialogueWavHeader(total));
  frames.forEach((count, ordinal) =>
    expectedHash.update(generate(ordinal).subarray(44)),
  );
  const expectedSha = expectedHash.digest("hex");
  fixture.fake.respond(/claim_dialogue_output/, [
    {
      output: {
        ...fixture.evidence,
        mode: "finalize",
        token: fixture.ids.token,
        total_frames: total,
        calls: frames.map((count, ordinal) => ({
          ordinal,
          frames: count,
          sha256: segmentSha[ordinal],
        })),
      },
    },
  ]);
  fixture.fake.respond(/settle_dialogue_output/, [{ settled: true }]);
  fixture.store.read.mockImplementation(async (key) => {
    const ordinal = frames.findIndex((_, index) => fixture.key(index) === key);
    const bytes =
      ordinal >= 0 ? generate(ordinal) : fixture.store.objects.get(key);
    return bytes && Buffer.from(bytes);
  });
  let uploaded: { bytes: number; sha256: string } | undefined;
  let largestPiece = 0;
  fixture.store.putStream.mockImplementation(async (_key, body, expected) => {
    const hash = createHash("sha256");
    let count = 0;
    for await (const chunk of body) {
      largestPiece = Math.max(largestPiece, chunk.length);
      count += chunk.length;
      hash.update(chunk);
    }
    uploaded = { bytes: count, sha256: hash.digest("hex") };
    expect(uploaded).toEqual({
      bytes: expected.bytes,
      sha256: expected.sha256,
    });
  });
  fixture.store.readStream.mockImplementation(async () =>
    (async function* () {
      yield dialogueWavHeader(total);
      for (let ordinal = 0; ordinal < frames.length; ordinal++)
        yield* chunked(generate(ordinal).subarray(44));
    })(),
  );
  const allocations: number[] = [];
  const originals = {
    alloc: Buffer.alloc.bind(Buffer),
    allocUnsafe: Buffer.allocUnsafe.bind(Buffer),
    allocUnsafeSlow: Buffer.allocUnsafeSlow.bind(Buffer),
    concat: Buffer.concat.bind(Buffer),
  };
  vi.spyOn(Buffer, "alloc").mockImplementation((size, fill, encoding) => {
    allocations.push(size);
    return originals.alloc(size, fill, encoding);
  });
  vi.spyOn(Buffer, "allocUnsafe").mockImplementation((size) => {
    allocations.push(size);
    return originals.allocUnsafe(size);
  });
  vi.spyOn(Buffer, "allocUnsafeSlow").mockImplementation((size) => {
    allocations.push(size);
    return originals.allocUnsafeSlow(size);
  });
  vi.spyOn(Buffer, "concat").mockImplementation((list, length) => {
    const joined = originals.concat(list, length);
    allocations.push(joined.length);
    return joined;
  });

  await expect(fixture.run()).resolves.toEqual({ status: "completed" });
  vi.restoreAllMocks();

  expect(uploaded).toEqual({ bytes, sha256: expectedSha });
  expect(largestPiece).toBe(dialogueStreamChunkBytes);
  expect(
    fixture.fake.find(/settle_dialogue_output/)[0].values?.slice(3),
  ).toEqual([bytes, expectedSha, total]);
  // The largest buffer ever requested is one generated segment, not the WAV.
  expect(Math.max(...allocations)).toBeLessThanOrEqual(2 * frames[0] + 64);
  expect(Math.max(...allocations)).toBeLessThan(bytes / 10);
});
