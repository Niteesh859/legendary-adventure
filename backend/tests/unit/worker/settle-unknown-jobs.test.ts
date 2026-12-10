/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars -- test fakes and spec-shaped fixtures */
import { createHash } from "node:crypto";
import type { Pool } from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockWav } from "../../../src/modules/audio/mock-wav.js";
import { recoverMockOutputs } from "../../../src/modules/jobs/mock-output.js";
import type { OpenOutputStore } from "../../../src/modules/jobs/mock-output.js";
import { createFakePool } from "../helpers/fake-pool.js";
import type { FakePool, QueryCall } from "../helpers/fake-pool.js";
import { SCHED, settle, spyConsole } from "../helpers/worker.helpers.js";
import {
  A1,
  A2,
  ENV_L_MAINT,
  J1,
  J2,
  ORG,
  fnRow,
  freezeClock,
  loadHandoff,
  realStatements,
  sends,
  setWorkerEnv,
  unmockAll,
} from "../helpers/worker-dlq.helpers.js";

// Function 34: Settle unknown jobs (recover from S3).

const T0 = 1796817600000; // 2026-12-09 12:00:00 UTC
const DEADLINE = T0 + 115000;
const PRICING_RULE = "40000000-0000-4000-8000-000000000101"; // made up
// The spec's fresh token "t-2" is a label; the code only accepts a UUID-shaped token, so t-2 is
// written as this made-up UUID.
const TOKEN = "90000000-0000-4000-8000-000000000002";

const WAV = mockWav(1000);
const SHA = createHash("sha256").update(WAV).digest("hex");

const keys = (job: string, attempt: string) => ({
  m: `org/${ORG}/jobs/${job}/attempts/${attempt}/manifest.json`,
  w: `org/${ORG}/jobs/${job}/attempts/${attempt}/original.wav`,
});
const KEY_M = keys(J1, A1).m;
const KEY_W = keys(J1, A1).w;

/** The claimed evidence (task map "Store the audio" step 3) plus the fresh token. */
const claimFor = (job: string, attempt: string) => ({
  token: TOKEN,
  job_id: job,
  org_id: ORG,
  attempt_id: attempt,
  pricing_rule_id: PRICING_RULE,
  pricing_version: 1,
  model: "mock",
  usage: { input_units: "40", output_ms: "1000" },
  provider_micro_usd: "120",
});
/** The manifest "Store the audio" writes for that claim: evidence plus reserved_credits, and the WAV block. */
const manifestFor = (
  job: string,
  attempt: string,
  change: (m: any) => void = () => {},
) => {
  const { token: _token, ...evidence } = claimFor(job, attempt);
  const manifest = {
    schema_version: 1,
    evidence: { ...evidence, reserved_credits: "3" },
    wav: {
      bytes: WAV.length,
      duration_ms: 1000,
      sample_rate_hz: 8000,
      channels: 1,
      bits_per_sample: 16,
      sha256: SHA,
    },
  };
  change(manifest);
  return Buffer.from(JSON.stringify(manifest));
};

const isClaim = (c: QueryCall) => /claim_mock_output/i.test(c.text ?? "");
const isSettle = (c: QueryCall) => /settle_mock_output/i.test(c.text ?? "");
const isRelease = (c: QueryCall) =>
  /release_mock_output_claim/i.test(c.text ?? "");
const isScan = (c: QueryCall) =>
  /\bselect\b/i.test(c.text ?? "") &&
  /job_attempts/i.test(c.text ?? "") &&
  /confirmed/i.test(c.text ?? "") &&
  !isClaim(c) &&
  !isSettle(c) &&
  !isRelease(c);
const kind = (c: QueryCall) =>
  isScan(c)
    ? "scan"
    : isClaim(c)
      ? "claim"
      : isSettle(c)
        ? "settle"
        : isRelease(c)
          ? "release"
          : c.text;

beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
afterEach(() => {
  vi.useRealTimers();
  unmockAll();
});

type Arrange = {
  scan?: string[] | Error;
  files?: Map<string, Buffer>;
  readFails?: (key: string) => Error | undefined;
  settleAnswer?: Error;
  onRelease?: (c: QueryCall) => void;
};

function arrange(opts: Arrange = {}) {
  freezeClock(T0);
  const fake: FakePool = createFakePool();
  const attemptOf: Record<string, string> = { [J1]: A1, [J2]: A2 };
  const scan = opts.scan ?? [J1];
  fake.respond(
    isScan,
    scan instanceof Error ? scan : scan.map((id) => ({ id })),
  );
  fake.respond(isClaim, (c) => {
    const job = [J1, J2].find((j) => sends(c, j)) ?? J1;
    return [
      {
        ...fnRow(c, "claim_mock_output", claimFor(job, attemptOf[job]), [
          "claim",
        ]),
        reserved: "3",
        reserved_credits: "3",
      },
    ];
  });
  fake.respond(isSettle, (c) => {
    if (opts.settleAnswer) throw opts.settleAnswer;
    return [fnRow(c, "settle_mock_output", true, ["settled"])];
  });
  fake.respond(isRelease, (c) => {
    opts.onRelease?.(c);
    return [];
  });

  const files =
    opts.files ??
    new Map<string, Buffer>([
      [KEY_M, manifestFor(J1, A1)],
      [KEY_W, WAV],
    ]);
  const reads: [string, number][] = [];
  const STORE = {
    put: vi.fn(async () => undefined),
    read: vi.fn(async (key: string, maxBytes: number) => {
      reads.push([key, maxBytes]);
      fake.calls.push({
        text: `<<store>> read`,
        values: [key, maxBytes],
        via: "pool",
      });
      const failure = opts.readFails?.(key);
      if (failure) throw failure;
      const bytes = files.get(key);
      return bytes ? Buffer.from(bytes) : undefined;
    }),
  };
  const openStore = vi.fn(async () => STORE);
  return { fake, STORE, openStore, reads };
}
const asPool = (fake: FakePool) => fake.pool as unknown as Pool;
const asOpen = (open: unknown) => open as OpenOutputStore;

describe("Settle unknown jobs", () => {
  it("SL-01 finishes a confirmed job from its saved files (worked example)", async () => {
    const h = arrange();

    const result = await recoverMockOutputs(
      asPool(h.fake),
      asOpen(h.openStore),
      180,
      5,
      DEADLINE,
    );

    const order = realStatements(h.fake.calls).map(kind);
    expect(order).toEqual(["scan", "claim", "settle", "release"]);
    const claim = h.fake.calls.find(isClaim);
    expect(sends(claim, J1)).toBe(true);
    expect(sends(claim, 180)).toBe(true);
    expect(h.reads).toContainEqual([KEY_M, 4096]);
    expect(h.reads).toContainEqual([KEY_W, 1920044]);
    const settleCall = h.fake.calls.find(isSettle);
    for (const v of [TOKEN, 16044, SHA, 1000])
      expect(sends(settleCall, v), String(v)).toBe(true);
    expect(result).toEqual({ completed: 1, deferred: 0 });
    expect(h.STORE.put).not.toHaveBeenCalled();
  });

  it("SL-03 leaves a job with a missing manifest for later without counting it", async () => {
    const h = arrange({ files: new Map([[KEY_W, WAV]]) });

    const outcome = await settle(
      recoverMockOutputs(asPool(h.fake), asOpen(h.openStore), 180, 5, DEADLINE),
    );

    expect(h.fake.calls.filter(isSettle)).toHaveLength(0);
    const releases = h.fake.calls.filter(isRelease);
    expect(releases).toHaveLength(1);
    expect(sends(releases[0], J1)).toBe(true);
    expect(outcome).toEqual({
      kind: "resolved",
      value: { completed: 0, deferred: 0 },
    });
  });

  it("SL-05 defers a job whose manifest evidence differs from the claim", async () => {
    const h = arrange({
      files: new Map([
        [
          KEY_M,
          manifestFor(J1, A1, (m) => (m.evidence.usage.output_ms = "999")),
        ],
        [KEY_W, WAV],
      ]),
    });

    const outcome = await settle(
      recoverMockOutputs(asPool(h.fake), asOpen(h.openStore), 180, 5, DEADLINE),
    );

    expect(h.fake.calls.filter(isSettle)).toHaveLength(0);
    expect(h.fake.calls.filter(isRelease)).toHaveLength(1);
    expect(outcome).toEqual({
      kind: "resolved",
      value: { completed: 0, deferred: 1 },
    });
  });

  it("SL-06 defers a job whose manifest's held credits differ from the job's", async () => {
    const h = arrange({
      files: new Map([
        [
          KEY_M,
          manifestFor(J1, A1, (m) => (m.evidence.reserved_credits = "4")),
        ],
        [KEY_W, WAV],
      ]),
    });

    const result = await recoverMockOutputs(
      asPool(h.fake),
      asOpen(h.openStore),
      180,
      5,
      DEADLINE,
    );

    expect(h.fake.calls.filter(isSettle)).toHaveLength(0);
    expect(h.fake.calls.filter(isRelease)).toHaveLength(1);
    expect(result).toEqual({ completed: 0, deferred: 1 });
  });

  it("SL-07 defers a job whose WAV bytes do not match the manifest's SHA-256", async () => {
    const damaged = Buffer.from(WAV);
    damaged[44 + 100] ^= 0x01; // one sample byte; same size and header
    const h = arrange({
      files: new Map([
        [KEY_M, manifestFor(J1, A1)],
        [KEY_W, damaged],
      ]),
    });

    const result = await recoverMockOutputs(
      asPool(h.fake),
      asOpen(h.openStore),
      180,
      5,
      DEADLINE,
    );

    expect(h.fake.calls.filter(isSettle)).toHaveLength(0);
    expect(h.fake.calls.filter(isRelease)).toHaveLength(1);
    expect(result).toEqual({ completed: 0, deferred: 1 });
  });

  it("SL-11 goes on to the next job after an S3 failure on one", async () => {
    const k2 = keys(J2, A2);
    const h = arrange({
      scan: [J1, J2],
      files: new Map([
        [k2.m, manifestFor(J2, A2)],
        [k2.w, WAV],
      ]),
      readFails: (key) =>
        key.includes(J1) ? new Error("S3 unavailable") : undefined,
    });

    const outcome = await settle(
      recoverMockOutputs(asPool(h.fake), asOpen(h.openStore), 180, 5, DEADLINE),
    );

    const settles = h.fake.calls.filter(isSettle);
    expect(settles).toHaveLength(1);
    expect(sends(settles[0], J2)).toBe(true);
    expect(sends(settles[0], J1)).toBe(false);
    const releases = h.fake.calls.filter(isRelease);
    expect(releases.some((c) => sends(c, J1))).toBe(true);
    expect(releases.some((c) => sends(c, J2))).toBe(true);
    expect(outcome).toEqual({
      kind: "resolved",
      value: { completed: 1, deferred: 1 },
    });
  });

  it("SL-12 defers a job whose settlement raises and still releases the claim", async () => {
    const h = arrange({ settleAnswer: new Error("settle-boom") });

    const outcome = await settle(
      recoverMockOutputs(asPool(h.fake), asOpen(h.openStore), 180, 5, DEADLINE),
    );

    const statements = realStatements(h.fake.calls);
    const releases = statements.filter(isRelease);
    expect(releases).toHaveLength(1);
    const settleAt = statements.findIndex(isSettle);
    expect(settleAt).toBeGreaterThanOrEqual(0);
    expect(statements.indexOf(releases[0])).toBeGreaterThan(settleAt);
    expect(outcome).toEqual({
      kind: "resolved",
      value: { completed: 0, deferred: 1 },
    });
  });

  it("SL-14 fails the step when the scan fails", async () => {
    const h = arrange({ scan: new Error("scan-boom") });

    const outcome = await settle(
      recoverMockOutputs(asPool(h.fake), asOpen(h.openStore), 180, 5, DEADLINE),
    );

    expect(outcome.kind).toBe("rejected");
    expect(h.fake.calls.filter(isClaim)).toHaveLength(0);
    expect(h.STORE.read).not.toHaveBeenCalled();
    expect(h.fake.calls.filter(isSettle)).toHaveLength(0);
    expect(h.fake.calls.filter(isRelease)).toHaveLength(0);
  });

  it("SL-15 stops between jobs when the budget runs out", async () => {
    const h = arrange({
      scan: [J1, J2],
      onRelease: (c) => {
        if (sends(c, J1)) vi.setSystemTime(DEADLINE + 1);
      },
    });

    const outcome = await settle(
      recoverMockOutputs(asPool(h.fake), asOpen(h.openStore), 180, 5, DEADLINE),
    );

    const claims = h.fake.calls.filter(isClaim);
    expect(claims).toHaveLength(1);
    expect(sends(claims[0], J1)).toBe(true);
    expect(h.reads.some(([key]) => key.includes(J2))).toBe(false);
    expect(h.fake.calls.filter(isSettle).some((c) => sends(c, J2))).toBe(false);
    expect(outcome).toEqual({
      kind: "resolved",
      value: { completed: 1, deferred: 0 },
    });
  });

  it("SL-21 hands the lease and group size in and the output counts out to the summary line", async () => {
    setWorkerEnv({
      ...ENV_L_MAINT,
      WORKER_LEASE_SECONDS: "200",
      DISPATCH_MAINTENANCE_BATCH: "3",
    });
    freezeClock(T0);
    const consoleSpy = spyConsole();
    const POOL = createFakePool().pool;
    const output = { completed: 1, deferred: 2 };
    const h = await loadHandoff(POOL, { output });

    const outcome = await settle(h.run({ ...SCHED }, {}));

    expect(h.steps.recoverMockOutputs).toHaveBeenCalledTimes(1);
    const args = h.steps.recoverMockOutputs.mock.calls[0];
    expect(args[0]).toBe(POOL);
    expect(typeof args[1]).toBe("function");
    expect(args[2]).toBe(200);
    expect(args[3]).toBe(3);
    expect(typeof args[4]).toBe("number");
    const summaries = consoleSpy.summaryLines();
    expect(summaries).toHaveLength(1);
    expect(summaries[0].output).toEqual({ completed: 1, deferred: 2 });
    expect(outcome.kind).toBe("resolved");
    expect(
      (outcome as { value: Record<string, unknown> }).value.output,
    ).toEqual(output);
  });
});
