import { expect, test } from "vitest";
import {
  dialogueWavHeader,
  maxDialogueWavFrames,
} from "../../src/modules/audio/native-wav.js";
import {
  dialogueFixture,
  listChunk,
  pcm,
  segmentWav,
  sha,
} from "./helpers/dialogue-execution.helpers.js";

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
