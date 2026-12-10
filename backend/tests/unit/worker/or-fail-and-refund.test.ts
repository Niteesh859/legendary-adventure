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
  isOutputClaim,
  isRecord,
  mainEvent,
  metricNames,
  setQueueEnv,
  settleNow,
  snapG,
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

/** V: fakeGemini answers throttled; the record answers provider_throttled. */
function worldV() {
  setQueueEnv(ENV_P);
  const w = createQueueWorld();
  w.providerResult = () => Promise.resolve({ kind: "throttled" });
  w.fp.respond(isRecord, [{ disposition: "provider_throttled" }]);
  return w;
}

function expectThrottleMetric(w: QueueWorld) {
  expect(w.console.log).toHaveBeenCalledTimes(1);
  const metrics = w.console.metricLines();
  expect(metrics).toHaveLength(1);
  const m = metrics[0];
  expect(m._aws?.CloudWatchMetrics?.[0]?.Namespace).toBe("FilmAssets");
  expect(m.Environment).toBe("dev");
  expect(m.ProviderThrottled).toBe(1);
  expect(m.TerminalFailures).toBe(1);
  expect(metricNames(m)).toEqual(
    expect.arrayContaining(["ProviderThrottled", "TerminalFailures"]),
  );
}

beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  useQueueClock();
  transport.reset();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("Or fail and refund", () => {
  it("FR-01 a 429 refunds the job and raises the terminal-failure metric", async () => {
    const w = worldV();

    const outcome = await settleNow(makeRun(w)(mainEvent(), {}));

    expectValues(first(w, isRecord), [J1, A1, T1, "throttled", null, null, 15]);
    expectResolved(outcome, { status: "provider_throttled" });
    expectThrottleMetric(w);
    expect(first(w, isOutputClaim)).toBeUndefined();
    expect(w.fs.unused()).toBe(true);
    expect(w.fakeGemini).toHaveBeenCalledTimes(1);
  });

  it("FR-02 through the adapter, a 429 is recorded as throttled after one request", async () => {
    const w = worldV();
    transport.script = answer(429, '{"error":{}}');

    const outcome = await settleNow(makeRun(w, realAdapter())(mainEvent(), {}));

    expect(transport.requests).toHaveLength(1);
    expectValues(first(w, isRecord), [J1, A1, T1, "throttled", null, null, 15]);
    expectResolved(outcome, { status: "provider_throttled" });
    expectThrottleMetric(w);
  });

  it("FR-03 a refusal before sending is recorded as rejected, with no metric", async () => {
    setQueueEnv(ENV_P);
    const w = createQueueWorld();
    w.fp.respond(isBegin, () => [
      {
        snapshot: snapG(
          (s) =>
            (s.estimation_policy.gemini.valid_until = "2026-12-09T12:03:59Z"),
        ),
      },
    ]);
    w.fp.respond(isRecord, [{ disposition: "recorded" }]);

    const outcome = await settleNow(makeRun(w, realAdapter())(mainEvent(), {}));

    expect(transport.requests).toHaveLength(0);
    expectValues(first(w, isRecord), [J1, A1, T1, "rejected", null, null, 15]);
    expectResolved(outcome, { status: "recorded" });
    expect(w.console.totalCalls()).toBe(0);
    expect(w.fs.unused()).toBe(true);
  });

  it("FR-04 the metric follows the record's answer, not the provider's", async () => {
    const w = worldV();
    w.fp.respond(isRecord, [{ disposition: "stale" }]);

    const outcome = await settleNow(makeRun(w)(mainEvent(), {}));

    expectResolved(outcome, { status: "stale" });
    expect(w.console.metricLines()).toEqual([]);
    expect(w.console.totalCalls()).toBe(0);
  });

  it("FR-05 a raised record writes no metric", async () => {
    const w = worldV();
    w.fp.respond(isRecord, new Error("throttled disposition requires Gemini"));

    const outcome = await settleNow(makeRun(w)(mainEvent(), {}));

    expectRejected(outcome, "Deployed generation failed");
    expect(w.console.metricLines()).toEqual([]);
    expect(w.fakeGemini).toHaveBeenCalledTimes(1);
  });
});
