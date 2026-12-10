import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakePool, sqlError } from "../helpers/fake-pool.js";
import type { Answer, FakePool } from "../helpers/fake-pool.js";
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
  J1,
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

// Function 32: Fail and refund (dead letter).

const T0 = 1796817600000; // 2026-12-09 12:00:00 UTC
const BODY1 =
  '{"schema_version":1,"job_id":"50000000-0000-4000-8000-000000000101"}';
const EVENT1 = () => ({
  Records: [record(DLQ_ARN, { messageId: "m-0101", body: BODY1 })],
});
const METRIC0 = DLQ_METRIC(0);
const METRIC1 = DLQ_METRIC(1);
const isDlqCall = (text: string) => /resolve_mock_dead_letter/i.test(text);
const answerWith =
  (disposition: string): Answer =>
  (c) => [fnRow(c, "resolve_mock_dead_letter", disposition, ["disposition"])];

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

async function arrange(
  opts: { env?: FullEnv; setup?: (fake: FakePool) => void } = {},
) {
  setWorkerEnv(opts.env ?? ENV_P_DLQ);
  freezeClock(T0);
  const consoleSpy = spyConsole();
  const fake = createFakePool();
  fake.respond((c) => isDlqCall(c.text ?? ""), answerWith("REFUNDED"));
  opts.setup?.(fake);
  const database = vi.fn(async () => fake.pool);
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

describe("Fail and refund (dead letter)", () => {
  it("DF-01 fails and refunds an open job in the one SQL call (worked example)", async () => {
    const h = await arrange();

    const result = await h.run(EVENT1(), {});

    expect(result).toEqual({ status: "REFUNDED" });
    const statements = realStatements(h.fake.calls);
    expect(statements).toHaveLength(1);
    expect(isDlqCall(statements[0].text)).toBe(true);
    expect(statements[0].values).toEqual([J1]);
    for (const c of h.fake.calls)
      expect(c.text).not.toMatch(
        /release_mock_job_hold|credit_accounts|credit_ledger|credit_reservations|admin_audit|job_attempts/i,
      );
    const metrics = metricLines(h.consoleSpy);
    expect(metrics).toHaveLength(1);
    expect(metrics[0]).toEqual(METRIC0);
  });

  it("DF-02 keeps the message when the wallet check fails inside the function", async () => {
    const h = await arrange({
      setup: (fake) =>
        fake.respond(
          (c) => isDlqCall(c.text ?? ""),
          new Error("invalid job wallet"),
        ),
    });

    const outcome = await settle(h.run(EVENT1(), {}));

    expectRejectedWith(outcome, "Local dead-letter resolution failed");
    expect((outcome as { error: Error }).error.message).not.toContain("wallet");
    const metrics = metricLines(h.consoleSpy);
    expect(metrics).toHaveLength(1);
    expect(metrics[0]).toEqual(METRIC1);
  });

  it("DF-04 does not take a duplicate release key as success", async () => {
    const h = await arrange({
      setup: (fake) =>
        fake.respond(
          (c) => isDlqCall(c.text ?? ""),
          sqlError("duplicate key value violates unique constraint", {
            code: "23505",
            constraint: "credit_ledger_operation_key_key",
          }),
        ),
    });

    const outcome = await settle(h.run(EVENT1(), {}));

    expectRejectedWith(outcome, "Local dead-letter resolution failed");
    expect(outcome).not.toEqual({
      kind: "resolved",
      value: { status: "REFUNDED" },
    });
    expect(outcome).not.toEqual({
      kind: "resolved",
      value: { status: "TERMINAL" },
    });
    const metrics = metricLines(h.consoleSpy);
    expect(metrics).toHaveLength(1);
    expect(metrics[0]).toEqual(METRIC1);
  });

  it("DF-05 retries a failed delivery and the retry refunds", async () => {
    const h = await arrange({
      env: ENV_LW,
      setup: (fake) =>
        fake.respondOnce(
          (c) => isDlqCall(c.text ?? ""),
          new Error("connection reset"),
        ),
    });

    const first = await settle(h.run(EVENT1(), {}));
    const second = await settle(h.run(EVENT1(), {}));

    expectRejectedWith(first, "Local dead-letter resolution failed");
    expect(second).toEqual({ kind: "resolved", value: { status: "REFUNDED" } });
    const calls = h.fake.calls.filter((c) => isDlqCall(c.text));
    expect(calls).toHaveLength(2);
    expect(calls[0].values).toEqual([J1]);
    expect(calls[1].values).toEqual([J1]);
    const metrics = metricLines(h.consoleSpy);
    expect(metrics).toHaveLength(2);
    expect(metrics[0]).toEqual(METRIC1);
    expect(metrics[1]).toEqual(METRIC0);
  });

  it("DF-08 never opens S3, the provider or SSM when refunding", async () => {
    const h = await arrange();

    const result = await h.run(EVENT1(), {});

    expect(result).toEqual({ status: "REFUNDED" });
    expect(h.artifacts).not.toHaveBeenCalled();
    expect(h.purgeStore).not.toHaveBeenCalled();
    expect(h.openGemini).not.toHaveBeenCalled();
    expect(h.outside.runtimeParameter).not.toHaveBeenCalled();
    expect(h.outside.previewGemini).not.toHaveBeenCalled();
    for (const c of h.fake.calls)
      expect(c.text).not.toMatch(/claim_mock_output|settle_mock_output/i);
  });
});
