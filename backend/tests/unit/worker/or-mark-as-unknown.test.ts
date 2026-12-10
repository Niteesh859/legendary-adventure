import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createWorkerHandler } from "../../../src/handlers/worker.handler.js";
import { geminiTts } from "../../../src/integrations/gemini/tts.js";
import {
  A1,
  ENV_P,
  J1,
  KEY,
  T1,
  answer,
  createQueueWorld,
  expectRejected,
  expectResolved,
  expectValues,
  first,
  isBegin,
  isClaim,
  isLookup,
  isOutputClaim,
  isRecord,
  mainEvent,
  setQueueEnv,
  settleNow,
  snapM,
  track,
  transport,
  useQueueClock,
} from "../helpers/worker-queue.helpers.js";
import type { QueueWorld } from "../helpers/worker-queue.helpers.js";

vi.mock("node:https", async () => {
  const h = await import("../helpers/worker-queue.helpers.js");
  return { request: h.fakeRequest, default: { request: h.fakeRequest } };
});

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
/** "Real adapter": openGemini gives the Gemini adapter (fake transport) for J1. */
const realAdapter = () =>
  vi.fn((id: unknown) =>
    id === J1
      ? (geminiTts as unknown as (...a: unknown[]) => unknown)(
          KEY,
          undefined,
          200000n,
        )
      : undefined,
  );

const UNKNOWN_VALUES = [J1, A1, T1, "unknown", null, null, 15];

beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  useQueueClock();
  transport.reset();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("Or mark as unknown", () => {
  it("MU-01 records a time-out as unknown, quietly", async () => {
    setQueueEnv(ENV_P);
    const w = createQueueWorld();
    transport.script = { kind: "never" };
    const state = track(makeRun(w, realAdapter())(mainEvent(), {}));

    await vi.advanceTimersByTimeAsync(20_000);
    for (let i = 0; i < 20 && state().kind === "pending"; i++)
      await vi.advanceTimersByTimeAsync(0);

    expect(transport.requests).toHaveLength(1);
    expectValues(first(w, isRecord), UNKNOWN_VALUES);
    expectResolved(state(), { status: "recorded" });
    expect(w.console.totalCalls()).toBe(0);
    expect(first(w, isOutputClaim)).toBeUndefined();
    expect(w.fs.unused()).toBe(true);
  });

  it("MU-02 records a provider that throws as unknown, not as a failed run", async () => {
    setQueueEnv(ENV_P);
    const w = createQueueWorld();
    w.providerResult = () => Promise.reject(new Error("socket hang up"));

    const outcome = await settleNow(makeRun(w)(mainEvent(), {}));

    expectValues(first(w, isRecord), UNKNOWN_VALUES);
    expectResolved(outcome, { status: "recorded" });
    expect(w.console.totalCalls()).toBe(0);
  });

  it("MU-03 records a server error (503) as unknown, not as a free failure", async () => {
    setQueueEnv(ENV_P);
    const w = createQueueWorld();
    transport.script = answer(503, '{"error":{}}');

    const outcome = await settleNow(makeRun(w, realAdapter())(mainEvent(), {}));

    expect(transport.requests).toHaveLength(1);
    expectValues(first(w, isRecord), UNKNOWN_VALUES);
    expectResolved(outcome, { status: "recorded" });
  });

  it("MU-06 records a mock snapshot without the estimate as unknown", async () => {
    setQueueEnv(ENV_P);
    const w = createQueueWorld();
    w.fp.respond(isLookup, [{ provider: "mock" }]);
    w.fp.respond(isBegin, () => [
      { snapshot: snapM((s) => delete s.estimated_provider_micro_usd) },
    ]);

    const outcome = await settleNow(makeRun(w)(mainEvent(), {}));

    expectValues(first(w, isRecord), UNKNOWN_VALUES);
    expect(first(w, isOutputClaim)).toBeUndefined();
    expect(w.fs.unused()).toBe(true);
    expectResolved(outcome, { status: "recorded" });
  });

  it("MU-08 a record that raises fails the run and does not call the provider again", async () => {
    setQueueEnv(ENV_P);
    const w = createQueueWorld();
    w.providerResult = () => Promise.reject(new Error("socket hang up"));
    w.fp.respond(
      isRecord,
      new Error("execution lease elapsed before recording outcome"),
    );

    const outcome = await settleNow(makeRun(w)(mainEvent(), {}));

    expectRejected(outcome, "Deployed generation failed");
    expect(w.fakeGemini).toHaveBeenCalledTimes(1);
  });

  it("MU-09 a redelivery does not call the provider a second time", async () => {
    setQueueEnv(ENV_P);
    const w = createQueueWorld();
    w.providerResult = () => Promise.reject(new Error("socket hang up"));
    w.fp.respond(isLookup, []);
    w.fp.respondOnce(isLookup, [{ provider: "gemini" }]);
    const run = makeRun(w);

    const firstRun = await settleNow(run(mainEvent(), {}));
    const secondRun = await settleNow(run(mainEvent(), {}));

    expectResolved(firstRun, { status: "recorded" });
    expectResolved(secondRun, { status: "skipped" });
    expect(w.fakeGemini).toHaveBeenCalledTimes(1);
    expect(w.calls.filter(isClaim)).toHaveLength(1);
  });
});
