import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createWorkerHandler } from "../../../src/handlers/worker.handler.js";
import {
  A1,
  A2,
  ENV_P,
  J1,
  SNAP_G,
  T1,
  T3,
  createQueueWorld,
  expectRejected,
  expectResolved,
  expectValues,
  expectValuesStart,
  first,
  indexOf,
  isBegin,
  isClaim,
  isOutputClaim,
  isRecord,
  isSettle,
  isTxBegin,
  isTxCommit,
  logKinds,
  mainEvent,
  setQueueEnv,
  settleNow,
  statementKinds,
  useQueueClock,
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

describe("Authorize the call (worker main queue)", () => {
  it("AU-01 authorizes, then gives the provider the returned snapshot", async () => {
    setQueueEnv(ENV_P);
    const w = createQueueWorld();

    const outcome = await settleNow(makeRun(w)(mainEvent(), {}));

    expect(w.calls.filter(isBegin)).toHaveLength(1);
    expectValues(first(w, isBegin), [J1, A1, T1]);
    expect(logKinds(w).slice(0, 5)).toEqual([
      "lookup",
      "claim",
      "begin",
      "provider",
      "record",
    ]);
    expect(w.fakeGemini).toHaveBeenCalledTimes(1);
    expect(w.fakeGemini.mock.calls[0][0]).toEqual(SNAP_G);
    expect((w.fakeGemini.mock.calls[0][0] as { input: unknown }).input).toEqual(
      {
        text: "Hello from Ravi.",
        voice_id: "Kore",
      },
    );
    expectResolved(outcome, { status: "recorded" });
  });

  it("AU-02 never calls the provider when begin refuses", async () => {
    setQueueEnv(ENV_P);
    const w = createQueueWorld();
    w.fp.respond(isBegin, [{ snapshot: null }]);

    const outcome = await settleNow(makeRun(w)(mainEvent(), {}));

    expectResolved(outcome, { status: "submission_skipped" });
    expect(statementKinds(w)).toEqual(["lookup", "claim", "begin"]);
    expect(first(w, isRecord)).toBeUndefined();
    expect(first(w, isOutputClaim)).toBeUndefined();
    expect(first(w, isSettle)).toBeUndefined();
    expect(w.fakeGemini).not.toHaveBeenCalled();
    expect(w.fs.unused()).toBe(true);
    expect(w.console.totalCalls()).toBe(0);
  });

  it("AU-04 fences begin, record and output claim with this run's claim", async () => {
    setQueueEnv(ENV_P);
    const w = createQueueWorld();
    w.fp.respond(isClaim, [{ attempt_id: A2, token: T3 }]);

    await settleNow(makeRun(w)(mainEvent(), {}));

    expectValues(first(w, isBegin), [J1, A2, T3]);
    expectValuesStart(first(w, isRecord), [J1, A2, T3]);
    expectValues(first(w, isOutputClaim), [J1, A2, 180]);
  });

  it("AU-05 a raised recheck fails the run and the provider is never called", async () => {
    setQueueEnv(ENV_P);
    const w = createQueueWorld();
    w.fp.respond(
      isBegin,
      new Error("execution lease elapsed before submission"),
    );

    const outcome = await settleNow(makeRun(w)(mainEvent(), {}));

    expectRejected(outcome, "Deployed generation failed");
    expect(w.fakeGemini).not.toHaveBeenCalled();
    expect(first(w, isRecord)).toBeUndefined();
  });

  it("AU-07 commits the submission before the provider is called", async () => {
    setQueueEnv(ENV_P);
    const w = createQueueWorld();

    await settleNow(makeRun(w)(mainEvent(), {}));

    expect(w.atProvider).toBeDefined();
    const at = w.atProvider!;
    expect(at.calls.some(isBegin)).toBe(true);
    expect(at.calls.filter(isTxCommit).length).toBe(
      at.calls.filter(isTxBegin).length,
    );
    expect(at.releases).toBe(at.connects);
    expect(indexOf(w, isBegin)).toBeLessThan(at.calls.length);
  });
});
