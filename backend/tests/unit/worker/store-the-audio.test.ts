/* eslint-disable @typescript-eslint/no-explicit-any -- test fakes and spec-shaped fixtures */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PutObjectCommand, S3ServiceException } from "@aws-sdk/client-s3";
import type { S3Client } from "@aws-sdk/client-s3";
import type { Pool } from "pg";
import { createWorkerHandler } from "../../../src/handlers/worker.handler.js";
import { processMockOutput } from "../../../src/modules/jobs/mock-output.js";
import type { OutputStore } from "../../../src/modules/jobs/mock-output.js";
import { inspectNativeWav } from "../../../src/modules/audio/native-wav.js";
import {
  deployedOutputStore,
  s3OutputStore,
} from "../../../src/integrations/aws/local-output-store.js";
import {
  A1,
  ENV_P,
  J1,
  MAN_KEY,
  ORG,
  ORG2,
  SHA_G,
  SHA_M,
  T2,
  WAV_G,
  WAV_G_22K,
  WAV_KEY,
  WAV_M,
  claimG,
  claimM,
  createQueueWorld,
  expectRejected,
  expectResolved,
  expectValues,
  field,
  first,
  indexOf,
  isOutputClaim,
  isRecord,
  isRelease,
  isSettle,
  logKinds,
  mainEvent,
  manKey,
  manifestG,
  pcmWav,
  setQueueEnv,
  settleNow,
  sha256B64,
  useQueueClock,
  wavKey,
} from "../helpers/worker-queue.helpers.js";
import type { QueueWorld } from "../helpers/worker-queue.helpers.js";

vi.mock(
  "../../../src/integrations/aws/runtime-settings.js",
  async (importOriginal) => {
    const real =
      await importOriginal<
        typeof import("../../../src/integrations/aws/runtime-settings.js")
      >();
    return {
      ...real,
      runtimeParameter: vi.fn(async (path: string) => {
        throw new Error(`unexpected SSM read ${path}`);
      }),
    };
  },
);

type Run = (event: unknown, context: unknown) => Promise<unknown>;
const makeRun = (w: QueueWorld, openGemini: unknown = w.openGemini): Run =>
  (createWorkerHandler as unknown as (...a: unknown[]) => Run)(
    w.database,
    w.artifacts,
    undefined,
    openGemini,
  );

/** The direct call: processMockOutput(pool, openStore, J1, 180, A1, original). */
const direct = (
  w: QueueWorld,
  original: Buffer | "none" = Buffer.from(WAV_G),
) =>
  processMockOutput(
    w.fp.pool as unknown as Pool,
    () => Promise.resolve(w.store as unknown as OutputStore),
    J1,
    180,
    A1,
    original === "none" ? undefined : original,
  );

const releaseValues = [J1, A1, T2];
function expectReleased(w: QueueWorld) {
  const releases = w.calls.filter(isRelease);
  expect(releases.length).toBeGreaterThan(0);
  expectValues(releases[0], releaseValues);
}
const s3Fail412 = () =>
  new S3ServiceException({
    name: "PreconditionFailed",
    $fault: "client",
    $metadata: { httpStatusCode: 412 },
    message: "PreconditionFailed",
  } as ConstructorParameters<typeof S3ServiceException>[0]);

beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  useQueueClock();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("Store the audio", () => {
  it("SA-01 writes, reads back, writes the manifest, verifies, then hands over to settlement", async () => {
    setQueueEnv(ENV_P);
    const w = createQueueWorld();

    const outcome = await settleNow(direct(w));

    expectValues(first(w, isOutputClaim), [J1, A1, 180]);
    expect(w.fs.puts).toHaveLength(2);
    expect(
      logKinds(w).filter((k) => /^(put|read|settle|release)/.test(k)),
    ).toEqual([
      `put ${WAV_KEY}`,
      `read ${WAV_KEY}`,
      `put ${MAN_KEY}`,
      `read ${MAN_KEY}`,
      `read ${WAV_KEY}`,
      "settle",
      "release",
    ]);
    expect(w.fs.puts[0].key).toBe(WAV_KEY);
    expect(w.fs.puts[0].bytes.equals(WAV_G)).toBe(true);
    expect(w.fs.puts[0].contentType).toBe("audio/wav");
    expect(w.fs.reads).toEqual([
      { key: WAV_KEY, maxBytes: 6022144 },
      { key: MAN_KEY, maxBytes: 4096 },
      { key: WAV_KEY, maxBytes: 6022144 },
    ]);
    expect(w.fs.puts[1].key).toBe(MAN_KEY);
    expect(w.fs.puts[1].contentType).toBe("application/json");
    const manifest = JSON.parse(w.fs.puts[1].bytes.toString("utf8")) as Record<
      string,
      any
    >;
    expect(manifest).toEqual(manifestG());
    expect("token" in manifest.evidence).toBe(false);
    expectValues(first(w, isSettle), [J1, A1, T2, 104684, SHA_G, 2180]);
    expectValues(first(w, isRelease), [J1, A1, T2]);
    const statements = w.calls.filter((c) => !c.text.startsWith("<<"));
    expect(statements[statements.length - 1]).toBe(first(w, isRelease));
    expectResolved(outcome);
  });

  it("SA-02 mock: the worker makes the WAV", async () => {
    setQueueEnv(ENV_P);
    const w = createQueueWorld();
    w.fp.respond(isOutputClaim, () => [{ claim: claimM(), reserved: "3" }]);

    await settleNow(direct(w, "none"));

    const wavPut = w.fs.puts.find((p) => p.key === WAV_KEY);
    expect(wavPut).toBeDefined();
    expect(wavPut!.bytes.equals(WAV_M)).toBe(true);
    expect(wavPut!.bytes.length).toBe(32044);
    expect(wavPut!.bytes.toString("ascii", 0, 4)).toBe("RIFF");
    expect(wavPut!.bytes.toString("ascii", 8, 12)).toBe("WAVE");
    expect(wavPut!.bytes.readUInt32LE(24)).toBe(8000);
    expect(wavPut!.bytes.readUInt16LE(22)).toBe(1);
    expect(wavPut!.bytes.readUInt16LE(34)).toBe(16);
    const wavReads = w.fs.reads.filter((r) => r.key === WAV_KEY);
    expect(wavReads.length).toBeGreaterThan(0);
    for (const r of wavReads) expect(r.maxBytes).toBe(1920044);
    const manPut = w.fs.puts.find((p) => p.key === MAN_KEY);
    expect(manPut).toBeDefined();
    const manifest = JSON.parse(manPut!.bytes.toString("utf8")) as Record<
      string,
      any
    >;
    expect(manifest.wav).toEqual({
      bytes: 32044,
      duration_ms: 2000,
      sample_rate_hz: 8000,
      channels: 1,
      bits_per_sample: 16,
      sha256: SHA_M,
    });
    expect("provider" in manifest.evidence).toBe(false);
    expectValues(first(w, isSettle), [J1, A1, T2, 32044, SHA_M, 2000]);
  });

  it("SA-03 builds the keys from the claim's org, job and attempt", async () => {
    setQueueEnv(ENV_P);
    const w = createQueueWorld();
    w.fp.respond(isOutputClaim, () => [
      { claim: claimG({ org_id: ORG2 }), reserved: "3" },
    ]);

    await settleNow(direct(w));

    const wav2 = wavKey(ORG2, J1, A1);
    const man2 = manKey(ORG2, J1, A1);
    expect(w.fs.puts.map((p) => p.key)).toEqual([wav2, man2]);
    expect(w.fs.reads.length).toBeGreaterThan(0);
    for (const r of w.fs.reads) expect([wav2, man2]).toContain(r.key);
    const keys = [
      ...w.fs.puts.map((p) => p.key),
      ...w.fs.reads.map((r) => r.key),
    ];
    expect(keys.some((k) => k.includes(ORG))).toBe(false);
    const manifest = JSON.parse(w.fs.puts[1].bytes.toString("utf8")) as Record<
      string,
      any
    >;
    expect(manifest.evidence.org_id).toBe(ORG2);
  });

  it("SA-04 stores nothing when there is nothing to claim", async () => {
    setQueueEnv(ENV_P);
    const w = createQueueWorld();
    w.fp.respond(isOutputClaim, [{ claim: null, reserved: "3" }]);

    const outcome = await settleNow(direct(w));

    expect(w.store.put).not.toHaveBeenCalled();
    expect(w.store.read).not.toHaveBeenCalled();
    expect(first(w, isSettle)).toBeUndefined();
    expectResolved(outcome);
  });

  it("SA-06 a raised output claim stops everything", async () => {
    setQueueEnv(ENV_P);
    const w = createQueueWorld();
    w.fp.respond(isOutputClaim, new Error("invalid output lease"));

    const outcome = await settleNow(direct(w));

    expectRejected(outcome);
    expect(w.store.put).not.toHaveBeenCalled();
    expect(w.store.read).not.toHaveBeenCalled();
    expect(first(w, isSettle)).toBeUndefined();
  });

  it("SA-07 a Gemini job without bytes rejects with Missing provider WAV", async () => {
    setQueueEnv(ENV_P);
    const w = createQueueWorld();

    const outcome = await settleNow(direct(w, "none"));

    expectRejected(outcome, "Missing provider WAV");
    expect(w.store.put).not.toHaveBeenCalled();
    expect(first(w, isSettle)).toBeUndefined();
    expectReleased(w);
  });

  it("SA-08 the WAV's length must equal the attempt's", async () => {
    setQueueEnv(ENV_P);
    const w = createQueueWorld();
    w.fp.respond(isOutputClaim, () => [
      {
        claim: claimG({
          usage: { input_units: "8", output_tokens: "55", output_ms: "2181" },
        }),
        reserved: "3",
      },
    ]);

    const outcome = await settleNow(direct(w));

    expectRejected(outcome, "WAV duration differs from attempt");
    expect(w.store.put).not.toHaveBeenCalled();
    expect(first(w, isSettle)).toBeUndefined();
    expectReleased(w);
  });

  it("SA-09 never writes a WAV that fails inspection", async () => {
    setQueueEnv(ENV_P);
    const w = createQueueWorld();

    const outcome = await settleNow(direct(w, Buffer.from(WAV_G_22K)));

    expectRejected(outcome);
    expect(w.store.put).not.toHaveBeenCalled();
    expect(first(w, isSettle)).toBeUndefined();
    expectReleased(w);
  });

  it("SA-10 inspects the worked example's WAV", () => {
    const result = inspectNativeWav(Buffer.from(WAV_G)) as unknown;

    expect(field(result, /^bytes$|byte_?length|size/i)).toBe(104684);
    expect(field(result, /duration/i)).toBe(2180);
    expect(field(result, /sample_?rate/i)).toBe(24000);
    expect(field(result, /channel/i)).toBe(1);
    expect(field(result, /bits/i)).toBe(16);
    expect(field(result, /sha/i)).toBe(SHA_G);
  });

  it("SA-11 rounds the length up", () => {
    const wav = pcmWav(104_642);

    const result = inspectNativeWav(wav) as unknown;

    expect(field(result, /duration/i)).toBe(2181);
    expect(field(result, /^bytes$|byte_?length|size/i)).toBe(104686);
  });

  it("SA-17 the S3 write is write-once and checksummed", async () => {
    setQueueEnv(ENV_P);
    const send = vi.fn(async (..._args: unknown[]) => ({}));
    const store = s3OutputStore(
      { send } as unknown as S3Client,
      "film-assets-dev-assets",
    );

    await store.put(WAV_KEY, Buffer.from(WAV_G), "audio/wav");

    expect(send).toHaveBeenCalledTimes(1);
    const [command, options] = send.mock.calls[0] as [
      PutObjectCommand,
      { abortSignal?: unknown },
    ];
    expect(command).toBeInstanceOf(PutObjectCommand);
    const input = command.input as unknown as Record<string, unknown>;
    expect(input.Bucket).toBe("film-assets-dev-assets");
    expect(input.Key).toBe(WAV_KEY);
    expect(Buffer.from(input.Body as Uint8Array).equals(WAV_G)).toBe(true);
    expect(input.ContentType).toBe("audio/wav");
    expect(input.IfNoneMatch).toBe("*");
    expect(input.ChecksumSHA256).toBe(sha256B64(WAV_G));
    expect(options?.abortSignal).toBeDefined();
  });

  it("SA-18 a 412 means the object is already there", async () => {
    setQueueEnv(ENV_P);
    const send = vi.fn(async (..._args: unknown[]) => {
      throw s3Fail412();
    });
    const store = s3OutputStore(
      { send } as unknown as S3Client,
      "film-assets-dev-assets",
    );

    const outcome = await settleNow(
      store.put(WAV_KEY, Buffer.from(WAV_G), "audio/wav"),
    );

    expectResolved(outcome);
  });

  it("SA-22 the dev preview without a bucket rejects with Output bucket unavailable", async () => {
    setQueueEnv({ ...ENV_P, S3_BUCKET_NAME: undefined });

    const outcome = await settleNow(deployedOutputStore());

    expectRejected(outcome, "Output bucket unavailable");
  });

  it("SA-24 the read-back must match what was sent", async () => {
    setQueueEnv(ENV_P);
    const w = createQueueWorld();
    const changed = Buffer.from(WAV_G);
    changed[changed.length - 1] ^= 0xff;
    w.fs.overrideRead(WAV_KEY, 1, changed);

    const outcome = await settleNow(direct(w));

    expectRejected(outcome, "Stored WAV differs from provider output");
    expect(w.fs.puts.some((p) => p.key === MAN_KEY)).toBe(false);
    expect(first(w, isSettle)).toBeUndefined();
    expectReleased(w);
  });

  it("SA-26 a missing manifest at verification stops before settlement", async () => {
    setQueueEnv(ENV_P);
    const w = createQueueWorld();
    w.fs.overrideRead(MAN_KEY, "*", undefined);

    await settleNow(direct(w));

    expect(first(w, isSettle)).toBeUndefined();
    expectReleased(w);
  });

  it("SA-27 a manifest that does not match the claim stops before settlement", async () => {
    setQueueEnv(ENV_P);
    const w = createQueueWorld();
    const other = manifestG();
    other.evidence.provider_micro_usd = "500";
    w.fs.overrideRead(MAN_KEY, "*", Buffer.from(JSON.stringify(other)));

    const outcome = await settleNow(direct(w));

    expectRejected(outcome, "WAV manifest does not match the claimed attempt");
    expect(first(w, isSettle)).toBeUndefined();
    expectReleased(w);
  });

  it("SA-30 a storage failure still releases the output lease", async () => {
    setQueueEnv(ENV_P);
    const w = createQueueWorld();
    w.fs.failPut(new Error("s3-down"));

    const outcome = await settleNow(direct(w));

    expectRejected(outcome);
    expectReleased(w);
    expect(indexOf(w, isRelease)).toBeGreaterThan(
      w.calls.findIndex((c) => c.text.startsWith("<<put ")),
    );
    expect(
      w.calls.findIndex((c) => c.text.startsWith("<<put ")),
    ).toBeGreaterThan(-1);
    expect(first(w, isSettle)).toBeUndefined();
  });

  it("SA-31 through the worker, a storage failure fails the run without a second provider call", async () => {
    setQueueEnv(ENV_P);
    const w = createQueueWorld();
    w.fs.failPut(new Error("s3-down"));

    const outcome = await settleNow(makeRun(w)(mainEvent(), {}));

    expectRejected(outcome, "Deployed generation failed");
    expect(w.fakeGemini).toHaveBeenCalledTimes(1);
    const records = w.calls.filter(isRecord);
    expect(records).toHaveLength(1);
    expect(records[0].values?.[3]).toBe("confirmed");
    expect(first(w, isRelease)).toBeDefined();
    expect(first(w, isSettle)).toBeUndefined();
  });
});
