import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakePool, sqlError } from "../helpers/fake-pool.js";
import type { FakePool } from "../helpers/fake-pool.js";
import {
  DLQ_ARN,
  expectRejectedWith,
  record,
  settle,
  spyConsole,
} from "../helpers/worker.helpers.js";
import {
  DLQ_METRIC,
  ENV_LW,
  ENV_P_DLQ,
  J2,
  fnRow,
  freezeClock,
  loadDlqHandler,
  metricLines,
  outsideSpies,
  realStatements,
  setWorkerEnv,
  unmockAll,
} from "../helpers/worker-dlq.helpers.js";
import type { FullEnv } from "../helpers/worker-dlq.helpers.js";

// Function 31: Look at the job (dead-letter branch of createWorkerHandler).

const T0 = 1796817600000; // 2026-12-09 12:00:00 UTC
const BODY2 =
  '{"schema_version":1,"job_id":"50000000-0000-4000-8000-000000000102"}';
const EVENT2 = (body: string = BODY2) => ({
  Records: [record(DLQ_ARN, { messageId: "m-0102", body })],
});
const METRIC0 = DLQ_METRIC(0);
const METRIC1 = DLQ_METRIC(1);
const isDlqCall = (text: string) => /resolve_mock_dead_letter/i.test(text);

beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
afterEach(() => {
  vi.useRealTimers();
  unmockAll();
});

const mustNotCall = (name: string) =>
  vi.fn(() => {
    throw new Error(`${name} must not be called`);
  });

/** Arrange the harness: env, clock, console spies, fake pool answering `answer`, a fresh handler. */
async function arrange(opts: {
  env?: FullEnv;
  answer?: string | Error;
  database?: "rejects";
}) {
  setWorkerEnv(opts.env ?? ENV_P_DLQ);
  freezeClock(T0);
  const consoleSpy = spyConsole();
  const fake: FakePool = createFakePool();
  const answer = opts.answer ?? "TERMINAL";
  fake.respond(
    (c) => isDlqCall(c.text ?? ""),
    answer instanceof Error
      ? answer
      : (c) => [fnRow(c, "resolve_mock_dead_letter", answer, ["disposition"])],
  );
  const database =
    opts.database === "rejects"
      ? vi.fn(async () => {
          throw new Error("Worker database unavailable");
        })
      : vi.fn(async () => fake.pool);
  const artifacts = mustNotCall("artifacts");
  const purgeStore = mustNotCall("purgeStore");
  const openGemini = mustNotCall("openGemini");
  const outside = outsideSpies(fake.pool);
  const createWorkerHandler = await loadDlqHandler(outside);
  const run = createWorkerHandler(database, artifacts, purgeStore, openGemini);
  return {
    fake,
    run,
    database,
    artifacts,
    purgeStore,
    openGemini,
    outside,
    consoleSpy,
  };
}

describe("Look at the job", () => {
  it("LJ-01 records an already finished job and deletes the message (worked example)", async () => {
    const h = await arrange({});

    const result = await h.run(EVENT2(), {});

    expect(result).toEqual({ status: "TERMINAL" });
    const statements = realStatements(h.fake.calls);
    expect(statements).toHaveLength(1);
    expect(isDlqCall(statements[0].text)).toBe(true);
    expect(statements[0].values).toEqual([J2]);
    for (const c of h.fake.calls)
      expect(c.text).not.toMatch(
        /admin_audit|credit_|release_mock_job_hold|update\s+jobs/i,
      );
    const metrics = metricLines(h.consoleSpy);
    expect(metrics).toHaveLength(1);
    expect(metrics[0]).toEqual(METRIC0);
    expect(h.artifacts).not.toHaveBeenCalled();
    expect(h.purgeStore).not.toHaveBeenCalled();
    expect(h.openGemini).not.toHaveBeenCalled();
    expect(h.outside.runtimeParameter).not.toHaveBeenCalled();
    expect(h.outside.previewGemini).not.toHaveBeenCalled();
    expect(h.outside.createPool).not.toHaveBeenCalled();
  });

  it("LJ-02 takes the same path in the local stack with the worker switch on", async () => {
    const h = await arrange({ env: ENV_LW });

    const result = await h.run(EVENT2(), {});

    expect(result).toEqual({ status: "TERMINAL" });
    const calls = h.fake.calls.filter((c) => isDlqCall(c.text));
    expect(calls).toHaveLength(1);
    expect(calls[0].values).toEqual([J2]);
    const metrics = metricLines(h.consoleSpy);
    expect(metrics).toHaveLength(1);
    expect(metrics[0]).toEqual(METRIC0);
    expect(h.database).toHaveBeenCalledTimes(1);
  });

  it("LJ-03 only counts and throws in the local stack without the worker switch", async () => {
    const h = await arrange({
      env: { ...ENV_LW, LOCAL_MOCK_WORKER_ENABLED: undefined },
    });

    const outcome = await settle(h.run(EVENT2(), {}));

    expectRejectedWith(outcome, "Dead-letter handling is disabled");
    const metrics = metricLines(h.consoleSpy);
    expect(metrics).toHaveLength(1);
    expect(metrics[0]).toEqual(METRIC1);
    expect(h.database).not.toHaveBeenCalled();
    expect(h.fake.calls).toHaveLength(0);
  });

  it("LJ-06 treats a body that is not JSON as no job id, not as a failure", async () => {
    const h = await arrange({ answer: "MALFORMED" });

    const outcome = await settle(h.run(EVENT2("not json"), {}));

    const calls = h.fake.calls.filter((c) => isDlqCall(c.text));
    expect(calls).toHaveLength(1);
    expect(calls[0].values?.[0] ?? null).toBeNull();
    expect(calls[0].values?.[0]).not.toBe(J2);
    expect(outcome).toEqual({
      kind: "resolved",
      value: { status: "MALFORMED" },
    });
    const metrics = metricLines(h.consoleSpy);
    expect(metrics).toHaveLength(1);
    expect(metrics[0]).toEqual(METRIC0);
  });

  it("LJ-07 treats a body with a third key as unreadable", async () => {
    const h = await arrange({ answer: "MALFORMED" });
    const body =
      '{"schema_version":1,"job_id":"50000000-0000-4000-8000-000000000102","x":1}';

    const result = await h.run(EVENT2(body), {});

    const calls = h.fake.calls.filter((c) => isDlqCall(c.text));
    expect(calls).toHaveLength(1);
    expect(calls[0].values?.[0] ?? null).toBeNull();
    expect(result).toEqual({ status: "MALFORMED" });
    const metrics = metricLines(h.consoleSpy);
    expect(metrics).toHaveLength(1);
    expect(metrics[0]).toEqual(METRIC0);
  });

  it("LJ-08 treats a body over 200 characters as unreadable", async () => {
    const h = await arrange({ answer: "MALFORMED" });
    const body = BODY2 + " ".repeat(133);
    expect(body).toHaveLength(201);

    const result = await h.run(EVENT2(body), {});

    const calls = h.fake.calls.filter((c) => isDlqCall(c.text));
    expect(calls).toHaveLength(1);
    expect(calls[0].values?.[0] ?? null).toBeNull();
    expect(result).toEqual({ status: "MALFORMED" });
    const metrics = metricLines(h.consoleSpy);
    expect(metrics).toHaveLength(1);
    expect(metrics[0]).toEqual(METRIC0);
  });

  it("LJ-13 records an unknown job id instead of retrying it", async () => {
    const h = await arrange({ answer: "MISSING" });

    const outcome = await settle(h.run(EVENT2(), {}));

    expect(outcome).toEqual({ kind: "resolved", value: { status: "MISSING" } });
    const calls = h.fake.calls.filter((c) => isDlqCall(c.text));
    expect(calls).toHaveLength(1);
    expect(calls[0].values).toEqual([J2]);
    const metrics = metricLines(h.consoleSpy);
    expect(metrics).toHaveLength(1);
    expect(metrics[0]).toEqual(METRIC0);
  });

  it("LJ-15 leaves a job held by a live worker alone and deletes the message", async () => {
    const h = await arrange({ answer: "ACTIVE_LEASE" });

    const outcome = await settle(h.run(EVENT2(), {}));

    expect(outcome).toEqual({
      kind: "resolved",
      value: { status: "ACTIVE_LEASE" },
    });
    const metrics = metricLines(h.consoleSpy);
    expect(metrics).toHaveLength(1);
    expect(metrics[0]).toEqual(METRIC0);
    const statements = realStatements(h.fake.calls);
    expect(statements).toHaveLength(1);
    expect(isDlqCall(statements[0].text)).toBe(true);
  });

  it("LJ-16 keeps the message when the SQL function raises, with the same text in AWS", async () => {
    const h = await arrange({
      answer: sqlError("deadlock detected", { code: "40P01" }),
    });

    const outcome = await settle(h.run(EVENT2(), {}));

    expectRejectedWith(outcome, "Local dead-letter resolution failed");
    expect((outcome as { error: Error }).error.message).not.toContain(
      "deadlock",
    );
    const metrics = metricLines(h.consoleSpy);
    expect(metrics).toHaveLength(1);
    expect(metrics[0]).toEqual(METRIC1);
  });

  it("LJ-17 fails when the database cannot be opened", async () => {
    const h = await arrange({ env: ENV_LW, database: "rejects" });

    const outcome = await settle(h.run(EVENT2(), {}));

    expectRejectedWith(outcome, "Local dead-letter resolution failed");
    const metrics = metricLines(h.consoleSpy);
    expect(metrics).toHaveLength(1);
    expect(metrics[0]).toEqual(METRIC1);
    expect(h.fake.calls).toHaveLength(0);
  });
});
