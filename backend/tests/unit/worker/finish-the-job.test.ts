import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createWorkerHandler } from "../../../src/handlers/worker.handler.js";
import {
  A1,
  ENV_P,
  J1,
  SHA_G,
  SHA_M,
  T1,
  T2,
  claimM,
  createQueueWorld,
  expectRejected,
  expectResolved,
  expectValues,
  first,
  indexOf,
  isBegin,
  isLookup,
  isOutputClaim,
  isRelease,
  isSettle,
  lastIndexOf,
  mainEvent,
  setQueueEnv,
  settleNow,
  snapM,
  useQueueClock,
  WAV_KEY,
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

beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  useQueueClock();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("Finish the job", () => {
  it("FJ-01 settles once after the last read-back and answers recorded", async () => {
    setQueueEnv(ENV_P);
    const w = createQueueWorld();

    const outcome = await settleNow(makeRun(w)(mainEvent(), {}));

    const settles = w.calls.filter(isSettle);
    expect(settles).toHaveLength(1);
    expectValues(settles[0], [J1, A1, T2, 104684, SHA_G, 2180]);
    const settleAt = indexOf(w, isSettle);
    expect(settleAt).toBeGreaterThan(
      lastIndexOf(w, (c) => c.text === `<<read ${WAV_KEY}>>`),
    );
    expect(
      lastIndexOf(w, (c) => c.text === `<<read ${WAV_KEY}>>`),
    ).toBeGreaterThan(-1);
    expect(indexOf(w, isRelease)).toBeGreaterThan(settleAt);
    expectValues(first(w, isRelease), [J1, A1, T2]);
    expectResolved(outcome, { status: "recorded" });
    expect(w.console.metricLines()).toEqual([]);
  });

  it("FJ-02 fences settlement with the output-lease token, not the execution token", async () => {
    setQueueEnv(ENV_P);
    const w = createQueueWorld();

    await settleNow(makeRun(w)(mainEvent(), {}));

    const settle = first(w, isSettle);
    expect(settle).toBeDefined();
    expect(settle!.values?.[2]).toBe(T2);
    expect(settle!.values?.[2]).not.toBe(T1);
    expectValues(first(w, isRelease), [J1, A1, T2]);
  });

  it("FJ-03 a refused settlement still answers recorded", async () => {
    setQueueEnv(ENV_P);
    const w = createQueueWorld();
    w.fp.respond(isSettle, [{ settled: false }]);

    const outcome = await settleNow(makeRun(w)(mainEvent(), {}));

    expectResolved(outcome, { status: "recorded" });
    expect(indexOf(w, isRelease)).toBeGreaterThan(indexOf(w, isSettle));
    expect(indexOf(w, isSettle)).toBeGreaterThan(-1);
    expect(w.console.metricLines()).toEqual([]);
  });

  it("FJ-04 a raised settlement fails the run and the output claim is still released", async () => {
    setQueueEnv(ENV_P);
    const w = createQueueWorld();
    w.fp.respond(isSettle, new Error("output lease elapsed before settlement"));

    const outcome = await settleNow(makeRun(w)(mainEvent(), {}));

    expectRejected(outcome, "Deployed generation failed");
    expectValues(first(w, isRelease), [J1, A1, T2]);
    expect(indexOf(w, isRelease)).toBeGreaterThan(indexOf(w, isSettle));
    expect(indexOf(w, isSettle)).toBeGreaterThan(-1);
    expect(w.fakeGemini).toHaveBeenCalledTimes(1);
  });

  it("FJ-06 settles a mock job with the mock WAV's measurements", async () => {
    setQueueEnv(ENV_P);
    const w = createQueueWorld();
    w.fp.respond(isLookup, [{ provider: "mock" }]);
    w.fp.respond(isBegin, () => [{ snapshot: snapM() }]);
    w.fp.respond(isOutputClaim, () => [{ claim: claimM(), reserved: "3" }]);

    const outcome = await settleNow(makeRun(w)(mainEvent(), {}));

    expectValues(first(w, isSettle), [J1, A1, T2, 32044, SHA_M, 2000]);
    expectResolved(outcome, { status: "recorded" });
  });
});
