import type { Pool } from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recoverMockExecutions } from "../../../src/modules/jobs/mock-execution.js";
import { createFakePool } from "../helpers/fake-pool.js";
import type { FakePool, QueryCall } from "../helpers/fake-pool.js";
import { limitValue } from "../helpers/worker-maintenance.helpers.js";
import { SCHED, settle, spyConsole } from "../helpers/worker.helpers.js";
import {
  ENV_L_MAINT,
  J1,
  J2,
  J3,
  J4,
  fnRow,
  freezeClock,
  loadHandoff,
  realStatements,
  setWorkerEnv,
  unmockAll,
} from "../helpers/worker-dlq.helpers.js";

// Function 33: Expired leases.

const T0 = 1796818500000; // 2026-12-09 12:15:00 UTC
const DEADLINE = T0 + 115000;
const ZERO = { requeued: 0, reconciling: 0, refunded: 0, skipped: 0 };

const isRecover = (c: QueryCall) =>
  /recover_mock_execution/i.test(c.text ?? "");
const isScan = (c: QueryCall) =>
  /\bselect\b/i.test(c.text ?? "") &&
  /lease_expires_at/i.test(c.text ?? "") &&
  /resolution_deadline/i.test(c.text ?? "") &&
  !isRecover(c);

beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
afterEach(() => {
  vi.useRealTimers();
  unmockAll();
});

/** Fake pool: scan answers `ids`, recover calls answer from `answers` (by job id) or `requeued`. */
function arrange(
  ids: string[],
  answers: Record<string, string | Error | (() => string)> = {},
): FakePool {
  freezeClock(T0);
  const fake = createFakePool();
  fake.respond(
    isScan,
    ids.map((id) => ({ id })),
  );
  fake.respond(isRecover, (c) => {
    const job = String(c.values?.[0] ?? "");
    const a = answers[job] ?? "requeued";
    if (a instanceof Error) throw a;
    const disposition = typeof a === "function" ? a() : a;
    return [fnRow(c, "recover_mock_execution", disposition, ["disposition"])];
  });
  return fake;
}
const asPool = (fake: FakePool) => fake.pool as unknown as Pool;

describe("Expired leases", () => {
  it("EL-01 puts an abandoned PREPARED claim back to waiting (worked example)", async () => {
    const fake = arrange([J1]);

    const result = await recoverMockExecutions(asPool(fake), 15, 5, DEADLINE);

    const statements = realStatements(fake.calls);
    expect(statements).toHaveLength(2);
    expect(isScan(statements[0])).toBe(true);
    expect(isRecover(statements[1])).toBe(true);
    expect(statements[1].values).toEqual([J1, 15]);
    expect(result).toEqual({
      requeued: 1,
      reconciling: 0,
      refunded: 0,
      skipped: 0,
    });
    for (const c of fake.calls)
      expect(c.text).not.toMatch(
        /release_mock_job_hold|credit_|update\s+jobs/i,
      );
  });

  it("EL-02 sends the group size to the scan", async () => {
    const fake = arrange([J1]);

    await recoverMockExecutions(asPool(fake), 15, 2, DEADLINE);

    const scans = fake.calls.filter(isScan);
    expect(scans).toHaveLength(1);
    expect(limitValue(scans[0])).toBe(2);
    const recovers = fake.calls.filter(isRecover);
    expect(recovers).toHaveLength(1);
    expect(recovers[0].values).toEqual([J1, 15]);
  });

  it("EL-04 puts every answer in its own count", async () => {
    const fake = arrange([J1, J2, J3, J4], {
      [J1]: "requeued",
      [J2]: "reconciling",
      [J3]: "refunded",
      [J4]: "skipped",
    });

    const result = await recoverMockExecutions(asPool(fake), 15, 5, DEADLINE);

    const recovers = fake.calls.filter(isRecover);
    expect(recovers.map((c) => c.values)).toEqual([
      [J1, 15],
      [J2, 15],
      [J3, 15],
      [J4, 15],
    ]);
    expect(result).toEqual({
      requeued: 1,
      reconciling: 1,
      refunded: 1,
      skipped: 1,
    });
  });

  it("EL-06 hands the settings in and the recovery counts out to the summary line", async () => {
    setWorkerEnv({
      ...ENV_L_MAINT,
      TTS_RECONCILIATION_MINUTES: "30",
      DISPATCH_MAINTENANCE_BATCH: "3",
    });
    freezeClock(1796817600000);
    const consoleSpy = spyConsole();
    const POOL = createFakePool().pool;
    const recovery = { requeued: 1, reconciling: 0, refunded: 2, skipped: 0 };
    const h = await loadHandoff(POOL, { recovery });

    const outcome = await settle(h.run({ ...SCHED }, {}));

    expect(h.steps.recoverMockExecutions).toHaveBeenCalledTimes(1);
    const args = h.steps.recoverMockExecutions.mock.calls[0];
    expect(args[0]).toBe(POOL);
    expect(args[1]).toBe(30);
    expect(args[2]).toBe(3);
    expect(typeof args[3]).toBe("number");
    const summaries = consoleSpy.summaryLines();
    expect(summaries).toHaveLength(1);
    expect(summaries[0].recovery).toEqual({
      requeued: 1,
      reconciling: 0,
      refunded: 2,
      skipped: 0,
    });
    expect(outcome.kind).toBe("resolved");
    expect(
      (outcome as { value: Record<string, unknown> }).value.recovery,
    ).toEqual(recovery);
  });

  it("EL-07 does nothing when no lease has run out", async () => {
    const fake = arrange([]);

    const outcome = await settle(
      recoverMockExecutions(asPool(fake), 15, 5, DEADLINE),
    );

    expect(fake.calls.filter(isRecover)).toHaveLength(0);
    expect(outcome).toEqual({ kind: "resolved", value: ZERO });
  });

  it("EL-08 stops between jobs when the budget runs out", async () => {
    const fake = arrange([J1, J2], {
      [J1]: () => {
        vi.setSystemTime(DEADLINE + 1);
        return "requeued";
      },
    });

    const outcome = await settle(
      recoverMockExecutions(asPool(fake), 15, 5, DEADLINE),
    );

    const recovers = fake.calls.filter(isRecover);
    expect(recovers).toHaveLength(1);
    expect(recovers[0].values).toEqual([J1, 15]);
    expect(outcome).toEqual({
      kind: "resolved",
      value: { requeued: 1, reconciling: 0, refunded: 0, skipped: 0 },
    });
  });

  it("EL-10 runs the rest when one call raises, then throws", async () => {
    const fake = arrange([J1, J2], {
      [J1]: new Error("recover-boom"),
      [J2]: "requeued",
    });

    const outcome = await settle(
      recoverMockExecutions(asPool(fake), 15, 5, DEADLINE),
    );

    const recovers = fake.calls.filter(isRecover);
    expect(recovers.map((c) => c.values)).toEqual([
      [J1, 15],
      [J2, 15],
    ]);
    expect(outcome.kind).toBe("rejected");
    const error = (outcome as { error: unknown }).error;
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe(
      "Mock execution maintenance database operation failed",
    );
    expect((error as Error).message).not.toContain("recover-boom");
  });
});
