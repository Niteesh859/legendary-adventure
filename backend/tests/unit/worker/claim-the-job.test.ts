import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createWorkerHandler } from "../../../src/handlers/worker.handler.js";
import { mockExecutionSettings } from "../../../src/modules/jobs/mock-execution.js";
import {
  A1,
  BODY1,
  ENV_LW,
  ENV_P,
  J1,
  T1,
  USAGE_M,
  claimM,
  createQueueWorld,
  expectRejected,
  expectResolved,
  expectValues,
  field,
  first,
  indexOf,
  isBegin,
  isClaim,
  isLookup,
  isOutputClaim,
  isRecord,
  mainEvent,
  setQueueEnv,
  settleNow,
  snapM,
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

describe("Claim the job (worker main queue)", () => {
  it("CJ-01 looks the job up, chooses the provider, then claims the job", async () => {
    setQueueEnv(ENV_P);
    const w = createQueueWorld();

    const outcome = await settleNow(makeRun(w)(mainEvent(), {}));

    expect(indexOf(w, isLookup)).toBe(0);
    expectValues(first(w, isLookup), [J1]);
    expect(w.openGemini).toHaveBeenCalledTimes(1);
    expect(w.openGemini.mock.calls[0][0]).toBe(J1);
    expect(w.kindsAtOpen).toEqual(["lookup"]);
    const claimAt = indexOf(w, isClaim);
    expect(claimAt).toBeGreaterThan(-1);
    expectValues(first(w, isClaim), [J1, 180]);
    expectValues(first(w, isBegin), [J1, A1, T1]);
    expect(indexOf(w, isBegin)).toBeGreaterThan(claimAt);
    expectResolved(outcome, { status: "recorded" });
  });

  it("CJ-02 refuses a body over 200 characters even when its JSON is right", async () => {
    setQueueEnv(ENV_P);
    const w = createQueueWorld();
    const body = BODY1 + " ".repeat(133);
    expect(body.length).toBe(201);

    const outcome = await settleNow(makeRun(w)(mainEvent(body), {}));

    expectRejected(outcome, "Invalid generation message");
    expect(w.database).not.toHaveBeenCalled();
    expect(statementKinds(w)).toEqual([]);
    expect(w.openGemini).not.toHaveBeenCalled();
  });

  it("CJ-04 refuses an extra key with Invalid generation message", async () => {
    setQueueEnv(ENV_P);
    const w = createQueueWorld();

    const outcome = await settleNow(
      makeRun(w)(
        mainEvent(
          '{"schema_version":1,"job_id":"50000000-0000-4000-8000-000000000101","x":1}',
        ),
        {},
      ),
    );

    expectRejected(outcome, "Invalid generation message");
    expect(w.database).not.toHaveBeenCalled();
    expect(statementKinds(w)).toEqual([]);
  });

  it("CJ-06 refuses a job id that is not a UUID", async () => {
    setQueueEnv(ENV_P);
    const w = createQueueWorld();

    const outcome = await settleNow(
      makeRun(w)(mainEvent('{"schema_version":1,"job_id":"5000...0101"}'), {}),
    );

    expectRejected(outcome, "Invalid generation message");
    expect(w.database).not.toHaveBeenCalled();
    expect(statementKinds(w)).toEqual([]);
  });

  it("CJ-09 settings: nothing set gives lease 180 and 15 reconciliation minutes", () => {
    const settings = mockExecutionSettings({});

    expect(field(settings, /lease/i)).toBe(180);
    expect(field(settings, /minute|reconcil/i)).toBe(15);
  });

  it("CJ-10 settings: lease 151 is accepted", () => {
    const settings = mockExecutionSettings({ WORKER_LEASE_SECONDS: "151" });

    expect(field(settings, /lease/i)).toBe(151);
    expect(field(settings, /minute|reconcil/i)).toBe(15);
  });

  it("CJ-11 settings: lease 150 throws Invalid mock execution configuration", () => {
    const act = () => mockExecutionSettings({ WORKER_LEASE_SECONDS: "150" });

    expect(act).toThrow("Invalid mock execution configuration");
  });

  it("CJ-14 settings: reconciliation minutes 0 throws Invalid mock execution configuration", () => {
    const act = () =>
      mockExecutionSettings({ TTS_RECONCILIATION_MINUTES: "0" });

    expect(act).toThrow("Invalid mock execution configuration");
  });

  it("CJ-16 a bad lease setting stops the run before the job is read", async () => {
    setQueueEnv({ ...ENV_P, WORKER_LEASE_SECONDS: "150" });
    const w = createQueueWorld();

    const outcome = await settleNow(makeRun(w)(mainEvent(), {}));

    expectRejected(outcome, "Deployed generation failed");
    expect(statementKinds(w)).toEqual([]);
    expect(w.openGemini).not.toHaveBeenCalled();
    expect(w.fakeGemini).not.toHaveBeenCalled();
  });

  it("CJ-17 the lease setting reaches both the execution claim and the output claim", async () => {
    setQueueEnv({ ...ENV_P, WORKER_LEASE_SECONDS: "900" });
    const w = createQueueWorld();

    const outcome = await settleNow(makeRun(w)(mainEvent(), {}));

    expectValues(first(w, isClaim), [J1, 900]);
    expectValues(first(w, isOutputClaim), [J1, A1, 900]);
    expectResolved(outcome, { status: "recorded" });
  });

  it("CJ-18 answers skipped when the job is no longer waiting", async () => {
    setQueueEnv(ENV_P);
    const w = createQueueWorld();
    w.fp.respond(isLookup, []);

    const outcome = await settleNow(makeRun(w)(mainEvent(), {}));

    expectResolved(outcome, { status: "skipped" });
    expect(statementKinds(w)).toEqual(["lookup"]);
    expect(w.openGemini).not.toHaveBeenCalled();
    expect(w.fakeGemini).not.toHaveBeenCalled();
    expect(w.fs.unused()).toBe(true);
    expect(w.console.totalCalls()).toBe(0);
  });

  it("CJ-19 leaves alone a Gemini job that is not selected", async () => {
    setQueueEnv(ENV_P);
    const w = createQueueWorld();
    const openGemini = vi.fn((_id: unknown) => undefined);

    const outcome = await settleNow(makeRun(w, openGemini)(mainEvent(), {}));

    expectResolved(outcome, { status: "provider_disabled" });
    expect(openGemini).toHaveBeenCalledTimes(1);
    expect(openGemini.mock.calls[0][0]).toBe(J1);
    expect(statementKinds(w)).toEqual(["lookup"]);
    expect(first(w, isClaim)).toBeUndefined();
  });

  it("CJ-20 claims a mock job the same way and uses the mock provider", async () => {
    setQueueEnv(ENV_P);
    const w = createQueueWorld();
    w.fp.respond(isLookup, [{ provider: "mock" }]);
    w.fp.respond(isBegin, () => [{ snapshot: snapM() }]);
    w.fp.respond(isOutputClaim, () => [{ claim: claimM(), reserved: "3" }]);

    const outcome = await settleNow(makeRun(w)(mainEvent(), {}));

    expect(w.openGemini).not.toHaveBeenCalled();
    expectValues(first(w, isClaim), [J1, 180]);
    expectValues(first(w, isRecord), [
      J1,
      A1,
      T1,
      "confirmed",
      "1200",
      { ...USAGE_M },
      15,
    ]);
    expectResolved(outcome, { status: "recorded" });
  });

  it("CJ-22 answers skipped when the claim finds nothing", async () => {
    setQueueEnv(ENV_P);
    const w = createQueueWorld();
    w.fp.respond(isClaim, []);

    const outcome = await settleNow(makeRun(w)(mainEvent(), {}));

    expectResolved(outcome, { status: "skipped" });
    expect(statementKinds(w)).toEqual(["lookup", "claim"]);
    expect(first(w, isBegin)).toBeUndefined();
    expect(w.fakeGemini).not.toHaveBeenCalled();
    expect(w.fs.unused()).toBe(true);
  });

  it("CJ-24 a raised claim error fails the run in AWS", async () => {
    setQueueEnv(ENV_P);
    const w = createQueueWorld();
    w.fp.respond(isClaim, new Error("invalid execution lease"));

    const outcome = await settleNow(makeRun(w)(mainEvent(), {}));

    expectRejected(outcome, "Deployed generation failed");
    expect(first(w, isBegin)).toBeUndefined();
    expect(w.fakeGemini).not.toHaveBeenCalled();
  });

  it("CJ-25 a raised claim error fails the run locally with the local message", async () => {
    setQueueEnv(ENV_LW);
    const w = createQueueWorld();
    w.fp.respond(isClaim, new Error("claim-boom"));

    const outcome = await settleNow(makeRun(w)(mainEvent(), {}));

    expectRejected(outcome, "Local mock generation failed");
    expect(first(w, isBegin)).toBeUndefined();
    expect(w.fakeGemini).not.toHaveBeenCalled();
  });
});
