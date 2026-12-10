import type { Pool } from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkWorkspaceInvariants } from "../../../src/modules/jobs/verified-purge.js";
import { createFakePool } from "../helpers/fake-pool.js";
import type { FakePool } from "../helpers/fake-pool.js";
import { SCHED, settle, spyConsole } from "../helpers/worker.helpers.js";
import {
  ENV_L_MAINT,
  ENV_P_MAINT,
  freezeClock,
  loadHandoff,
  metricLines,
  setWorkerEnv,
  unmockAll,
} from "../helpers/worker-dlq.helpers.js";
import type { FullEnv, Line } from "../helpers/worker-dlq.helpers.js";

// Function 37: Check balances.

const T0 = 1796817601000;
const INV_V = {
  wallet_mismatches: 1,
  budget_mismatches: 0,
  unknown_attempts: 0,
  pending_assets: 0,
  pending_projects: 0,
};

beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
afterEach(() => {
  vi.useRealTimers();
  unmockAll();
});

const asPool = (fake: FakePool) => fake.pool as unknown as Pool;

/** Hand-off harness of Function 33 with checkWorkspaceInvariants resolving `invariants`. */
async function handoff(env: FullEnv, invariants: Record<string, number>) {
  setWorkerEnv(env);
  freezeClock(T0);
  const consoleSpy = spyConsole();
  const POOL = createFakePool().pool;
  const h = await loadHandoff(POOL, { invariants });
  const outcome = await settle(h.run({ ...SCHED }, {}));
  return { ...h, POOL, consoleSpy, outcome };
}
const cloudWatch = (line: Line) =>
  ((line._aws as { CloudWatchMetrics?: unknown[] } | undefined)
    ?.CloudWatchMetrics ?? []) as {
    Namespace?: string;
    Dimensions?: string[][];
    Metrics?: { Name: string }[];
  }[];

describe("Check balances", () => {
  it("CB-01 counts one mismatched wallet and changes nothing (worked example)", async () => {
    freezeClock(T0);
    const fake = createFakePool();
    fake.respond(() => true, [INV_V]);

    const result = await checkWorkspaceInvariants(asPool(fake));

    expect(result).toEqual(INV_V);
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0].text).not.toMatch(
      /\bupdate\b|\binsert\b|\bdelete\b|for\s+update/i,
    );
    expect(fake.calls.some((c) => /^\s*begin\b/i.test(c.text ?? ""))).toBe(
      false,
    );
  });

  it("CB-04 sends wallet plus budget mismatches only as the alarm number in the dev preview", async () => {
    const invariants = {
      wallet_mismatches: 1,
      budget_mismatches: 2,
      unknown_attempts: 3,
      pending_assets: 4,
      pending_projects: 5,
    };

    const h = await handoff(ENV_P_MAINT, invariants);

    const metrics = metricLines(h.consoleSpy);
    expect(metrics).toHaveLength(1);
    const metric = metrics[0];
    const cw = cloudWatch(metric);
    expect(cw.some((m) => m.Namespace === "FilmAssets")).toBe(true);
    expect(
      cw.some((m) =>
        (m.Dimensions ?? []).some((d) => d.includes("Environment")),
      ),
    ).toBe(true);
    expect(metric.Environment).toBe("dev");
    expect(metric.MaintenanceSucceeded).toBe(1);
    expect(metric.LedgerMismatch).toBe(3);
    const summaries = h.consoleSpy.summaryLines();
    expect(summaries).toHaveLength(1);
    expect(summaries[0].invariants).toEqual(invariants);
    expect(h.outcome.kind).toBe("resolved");
    expect(
      (h.outcome as { value: Record<string, unknown> }).value.invariants,
    ).toEqual(invariants);
  });

  it("CB-05 reports the numbers in a local run but writes no metric", async () => {
    const h = await handoff(ENV_L_MAINT, INV_V);

    expect(metricLines(h.consoleSpy)).toHaveLength(0);
    const summaries = h.consoleSpy.summaryLines();
    expect(summaries).toHaveLength(1);
    expect(summaries[0].invariants).toEqual(INV_V);
  });

  it("CB-08 fails the step when the query fails", async () => {
    freezeClock(T0);
    const fake = createFakePool();
    fake.respond(
      () => true,
      new Error("canceling statement due to statement timeout"),
    );

    const outcome = await settle(checkWorkspaceInvariants(asPool(fake)));

    expect(outcome.kind).toBe("rejected");
    expect(fake.calls).toHaveLength(1);
  });

  it("CB-10 raises its own alarm for unknown provider costs (plan, not in the task map)", async () => {
    const invariants = {
      wallet_mismatches: 0,
      budget_mismatches: 0,
      unknown_attempts: 2,
      pending_assets: 0,
      pending_projects: 0,
    };

    const h = await handoff(ENV_P_MAINT, invariants);

    const metrics = metricLines(h.consoleSpy).filter((line) =>
      cloudWatch(line).some((m) => m.Namespace === "FilmAssets"),
    );
    const unknownMetric = metrics.some((line) =>
      cloudWatch(line).some((m) =>
        (m.Metrics ?? []).some(
          (metric) => /unknown/i.test(metric.Name) && line[metric.Name] === 2,
        ),
      ),
    );
    expect(
      unknownMetric,
      "a FilmAssets metric for unknown attempts with value 2",
    ).toBe(true);
    const ledger = metrics.find((line) => "LedgerMismatch" in line);
    expect(ledger?.LedgerMismatch).toBe(0);
  });
});
