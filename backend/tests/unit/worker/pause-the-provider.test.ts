import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createWorkerHandler } from "../../../src/handlers/worker.handler.js";
import { geminiTts } from "../../../src/integrations/gemini/tts.js";
import {
  A1,
  ENV_P,
  J1,
  KEY,
  MAN_KEY,
  SHA_G,
  T1,
  T2,
  WAV_KEY,
  answer,
  createQueueWorld,
  expectRejected,
  expectResolved,
  expectValues,
  first,
  isOutputClaim,
  isRecord,
  isRelease,
  isSettle,
  logKinds,
  mainEvent,
  metricNames,
  setQueueEnv,
  settleNow,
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

const PAUSE_LINE = { event: "generation_provider_pause_incident", job_id: J1 };
const isPauseLine = (args: unknown[]) => {
  if (args.length !== 1 || typeof args[0] !== "string") return false;
  try {
    const v = JSON.parse(args[0]) as Record<string, unknown>;
    return v?.event === PAUSE_LINE.event;
  } catch {
    return false;
  }
};

/** V: the real adapter, the transport answers 403, the record answers provider_paused. */
function worldV() {
  setQueueEnv(ENV_P);
  const w = createQueueWorld();
  transport.script = answer(403, '{"error":{}}');
  w.fp.respond(isRecord, [{ disposition: "provider_paused" }]);
  return w;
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

describe("Pause the provider", () => {
  it("PP-01 a revoked key pauses the provider and raises the auth alarm", async () => {
    const w = worldV();

    const outcome = await settleNow(makeRun(w, realAdapter())(mainEvent(), {}));

    expect(transport.requests).toHaveLength(1);
    expectValues(first(w, isRecord), [
      J1,
      A1,
      T1,
      "credential_error",
      null,
      null,
      15,
    ]);
    expectResolved(outcome, { status: "provider_paused" });
    expect(w.console.log).toHaveBeenCalledTimes(2);
    const lines = w.console.lines();
    expect(lines.filter((l) => l.event === PAUSE_LINE.event)).toEqual([
      PAUSE_LINE,
    ]);
    const metrics = w.console.metricLines();
    expect(metrics).toHaveLength(1);
    const m = metrics[0];
    expect(m._aws?.CloudWatchMetrics?.[0]?.Namespace).toBe("FilmAssets");
    expect(m.Environment).toBe("dev");
    expect(m.ProviderAuthError).toBe(1);
    expect(metricNames(m)).toContain("ProviderAuthError");
    expect("ProviderThrottled" in m).toBe(false);
    expect("TerminalFailures" in m).toBe(false);
    expect(metricNames(m)).not.toContain("ProviderThrottled");
    expect(metricNames(m)).not.toContain("TerminalFailures");
    expect(first(w, isOutputClaim)).toBeUndefined();
    expect(w.fs.unused()).toBe(true);
  });

  it("PP-03 a cost overage pauses but the audio is still stored and settled", async () => {
    setQueueEnv(ENV_P);
    const w = createQueueWorld();
    w.fp.respond(isRecord, [{ disposition: "provider_paused" }]);

    const outcome = await settleNow(makeRun(w)(mainEvent(), {}));

    expect(w.console.pauseLines()).toEqual([PAUSE_LINE]);
    expect(w.console.metricLines()).toEqual([]);
    expectValues(first(w, isOutputClaim), [J1, A1, 180]);
    expect(
      logKinds(w).filter((k) =>
        /^(output claim|put|read|settle|release)/.test(k),
      ),
    ).toEqual([
      "output claim",
      `put ${WAV_KEY}`,
      `read ${WAV_KEY}`,
      `put ${MAN_KEY}`,
      `read ${MAN_KEY}`,
      `read ${WAV_KEY}`,
      "settle",
      "release",
    ]);
    expectValues(first(w, isSettle), [J1, A1, T2, 104684, SHA_G, 2180]);
    expectValues(first(w, isRelease), [J1, A1, T2]);
    expectResolved(outcome, { status: "provider_paused" });
  });

  it("PP-04 an overage followed by a storage failure is still reported once, before publication", async () => {
    setQueueEnv(ENV_P);
    const w = createQueueWorld();
    w.fp.respond(isRecord, [{ disposition: "provider_paused" }]);
    w.fs.failPut(new Error("s3-down"));

    const outcome = await settleNow(makeRun(w)(mainEvent(), {}));

    expectRejected(outcome, "Deployed generation failed");
    expect(w.console.pauseLines()).toEqual([PAUSE_LINE]);
    const pauseAt = w.calls.findIndex(
      (c) => c.text === "<<log>>" && isPauseLine(c.values ?? []),
    );
    const putAt = w.calls.findIndex((c) => c.text.startsWith("<<put "));
    expect(pauseAt).toBeGreaterThan(-1);
    expect(putAt).toBeGreaterThan(-1);
    expect(pauseAt).toBeLessThan(putAt);
    expect(w.console.metricLines()).toEqual([]);
  });

  it("PP-05 the pause signals follow the record's answer", async () => {
    const w = worldV();
    w.fp.respond(isRecord, [{ disposition: "stale" }]);

    const outcome = await settleNow(makeRun(w, realAdapter())(mainEvent(), {}));

    expectResolved(outcome, { status: "stale" });
    expect(w.console.pauseLines()).toEqual([]);
    expect(w.console.metricLines()).toEqual([]);
  });

  it("PP-06 a raised record writes no pause signal", async () => {
    const w = worldV();
    w.fp.respond(isRecord, new Error("invalid provider exposure"));

    const outcome = await settleNow(makeRun(w, realAdapter())(mainEvent(), {}));

    expectRejected(outcome, "Deployed generation failed");
    expect(w.console.pauseLines()).toEqual([]);
    expect(w.console.metricLines()).toEqual([]);
  });
});
