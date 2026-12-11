import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SCHED,
  expectRejectedWith,
  loadWorker,
  sched,
  settle,
  spyConsole,
} from "../helpers/worker.helpers.js";
import type { Outcome } from "../helpers/worker.helpers.js";
import {
  COUNTS0,
  ENV_L,
  ENV_P,
  ENV_X,
  INV0,
  INVAR0,
  OUT0,
  PUR0,
  REC0,
  STEP_NAMES,
  consoleText,
  maintenanceMetric,
  resetWorkerFakes,
  runtimeParameterAnswer,
  sameInstant,
  setPreviewEnv,
  stepAnswer,
} from "../helpers/worker-preview.helpers.js";
import type { WorkerFakes } from "../helpers/worker-preview.helpers.js";

/**
 * Function 18: Answer the scheduler, cases new or changed at f780e6b
 * (SC-03, 08, 12, 14, 15 and SC-16 to SC-28, Build rows only).
 */

vi.mock("../../../src/database/client.js", async (io) =>
  (await import("../helpers/worker-preview.helpers.js")).mockDatabaseClient(io),
);
vi.mock("../../../src/integrations/aws/runtime-settings.js", async (io) =>
  (await import("../helpers/worker-preview.helpers.js")).mockRuntimeSettings(
    io,
  ),
);
vi.mock("../../../src/integrations/aws/local-generation-queue.js", async (io) =>
  (
    await import("../helpers/worker-preview.helpers.js")
  ).mockLocalGenerationQueue(io),
);
vi.mock("../../../src/integrations/aws/local-output-store.js", async (io) =>
  (await import("../helpers/worker-preview.helpers.js")).mockLocalOutputStore(
    io,
  ),
);
vi.mock("../../../src/modules/jobs/dispatch.js", async (io) =>
  (await import("../helpers/worker-preview.helpers.js")).mockDispatch(io),
);
vi.mock("../../../src/modules/jobs/mock-execution.js", async (io) =>
  (await import("../helpers/worker-preview.helpers.js")).mockMockExecution(io),
);
vi.mock("../../../src/modules/jobs/mock-output.js", async (io) =>
  (await import("../helpers/worker-preview.helpers.js")).mockMockOutput(io),
);
vi.mock("../../../src/modules/jobs/verified-purge.js", async (io) =>
  (await import("../helpers/worker-preview.helpers.js")).mockVerifiedPurge(io),
);
vi.mock("../../../src/modules/jobs/storage-inventory.js", async (io) =>
  (await import("../helpers/worker-preview.helpers.js")).mockStorageInventory(
    io,
  ),
);

const T0 = 1796817600000; // 2026-12-09T12:00:00.000Z
const DEADLINE = T0 + 115000;
const COUNTS = { expired: 1, sent: 0, deferred: 0, skipped: 0 };
const PARTS = {
  recovery: REC0,
  output: OUT0,
  purge: PUR0,
  inventory: INV0,
  invariants: INVAR0,
};
const SUMMARY = (c: object) => ({
  event: "dispatch_maintenance",
  ...c,
  ...PARTS,
});
const RESULT = (c: object) => ({
  status: "dispatch_maintenance",
  ...c,
  ...PARTS,
});

let fakes: WorkerFakes;

beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  fakes = resetWorkerFakes();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
});
afterEach(() => {
  vi.useRealTimers();
});

const isObj = (l: unknown): l is Record<string, unknown> =>
  !!l && typeof l === "object";
const metricLines = (spies: ReturnType<typeof spyConsole>) =>
  spies.lines().filter((l) => isObj(l) && "_aws" in l);

/** "Wrapped failure" of the baseline. */
function expectWrappedFailure(
  outcome: Outcome,
  spies: ReturnType<typeof spyConsole>,
  original: string,
) {
  expectRejectedWith(outcome, "Worker maintenance failed");
  expect(spies.summaryLines()).toHaveLength(0);
  expect(metricLines(spies)).toHaveLength(0);
  expect(consoleText(spies)).not.toContain(original);
}

/** "Probe" of the baseline. */
function expectProbe(
  outcome: Outcome,
  spies: ReturnType<typeof spyConsole>,
  environment: string,
) {
  expect(outcome).toEqual({
    kind: "resolved",
    value: { status: "wiring_only" },
  });
  expect(spies.lines()).toEqual([
    { event: "maintenance_wiring_smoke", environment },
  ]);
  for (const name of [
    "createPool",
    "deployedPool",
    "runtimeParameter",
    "localSqs",
    ...STEP_NAMES,
  ] as const)
    expect(fakes[name], name).not.toHaveBeenCalled();
}

describe("Answer the scheduler (f780e6b)", () => {
  it("SC-03 runs every step locally with the local pool and writes no metric", async () => {
    // Arrange
    setPreviewEnv(ENV_L);
    stepAnswer("repairAcceptedJobs", () => ({ ...COUNTS }));
    const spies = spyConsole();
    const { call } = await loadWorker();

    // Act
    const outcome = await settle(call(SCHED));

    // Assert
    expect(fakes.order).toEqual([...STEP_NAMES]);
    expect(fakes.createPool).toHaveBeenCalledTimes(1);
    for (const name of STEP_NAMES)
      expect(fakes[name].mock.calls[0][0], name).toBe(fakes.pool1.pool);
    expect(fakes.deployedPool).not.toHaveBeenCalled();
    expect(fakes.runtimeParameter).not.toHaveBeenCalled();
    expect(fakes.repairAcceptedJobs.mock.calls[0][1]).toBeUndefined();
    expect(spies.log).toHaveBeenCalledTimes(1);
    expect(spies.lines()).toEqual([SUMMARY(COUNTS)]);
    expect(outcome).toEqual({ kind: "resolved", value: RESULT(COUNTS) });
  });

  it("SC-12 stops on a bad dispatch setting before the database is opened", async () => {
    // Arrange
    setPreviewEnv({ ...ENV_L, DISPATCH_MAINTENANCE_BATCH: "8" });
    const spies = spyConsole();
    const { call } = await loadWorker();

    // Act
    const outcome = await settle(call(SCHED));

    // Assert
    expectWrappedFailure(outcome, spies, "Invalid dispatch configuration");
    expect(fakes.createPool).not.toHaveBeenCalled();
    for (const name of STEP_NAMES)
      expect(fakes[name], name).not.toHaveBeenCalled();
    expect(spies.log).not.toHaveBeenCalled();
  });

  it("SC-14 wraps a failing step and stops the rest", async () => {
    // Arrange
    setPreviewEnv(ENV_L);
    stepAnswer("repairAcceptedJobs", () => {
      throw new Error("Dispatch maintenance database operation failed");
    });
    const spies = spyConsole();
    const { call } = await loadWorker();

    // Act
    const outcome = await settle(call(SCHED));

    // Assert
    expectWrappedFailure(
      outcome,
      spies,
      "Dispatch maintenance database operation failed",
    );
    expect(fakes.recoverMockOutputs).toHaveBeenCalled();
    expect(fakes.recoverMockExecutions).toHaveBeenCalled();
    expect(fakes.purgeWorkspaceStorage).not.toHaveBeenCalled();
    expect(fakes.inspectStorageInventory).not.toHaveBeenCalled();
    expect(fakes.checkWorkspaceInvariants).not.toHaveBeenCalled();
  });

  it("SC-16 runs a quiet dev-preview maintenance with sending paused (worked example)", async () => {
    // Arrange
    setPreviewEnv(ENV_P);
    runtimeParameterAnswer(() => "false");
    const spies = spyConsole();
    const { call } = await loadWorker();
    const POOLD = fakes.poolD.pool;
    const deadline = sameInstant(DEADLINE);

    // Act
    const outcome = await settle(call(SCHED));

    // Assert
    expect(fakes.order).toEqual([
      "recoverMockOutputs",
      "recoverMockExecutions",
      "runtimeParameter",
      "repairAcceptedJobs",
      "purgeWorkspaceStorage",
      "inspectStorageInventory",
      "checkWorkspaceInvariants",
    ]);
    expect(fakes.runtimeParameter).toHaveBeenCalledTimes(1);
    expect(fakes.runtimeParameter).toHaveBeenCalledWith(
      "config/live-generation-enabled",
    );
    expect(fakes.deployedPool).toHaveBeenCalledTimes(1);
    expect(fakes.createPool).not.toHaveBeenCalled();
    expect(fakes.recoverMockOutputs).toHaveBeenCalledWith(
      POOLD,
      expect.any(Function),
      180,
      5,
      deadline,
    );
    expect(fakes.recoverMockExecutions).toHaveBeenCalledWith(
      POOLD,
      15,
      5,
      deadline,
    );
    expect(fakes.repairAcceptedJobs).toHaveBeenCalledWith(
      POOLD,
      undefined,
      60,
      5,
      deadline,
    );
    expect(fakes.purgeWorkspaceStorage).toHaveBeenCalledWith(
      POOLD,
      expect.any(Function),
      5,
      deadline,
    );
    expect(fakes.inspectStorageInventory).toHaveBeenCalledWith(
      POOLD,
      expect.any(Function),
      5,
      deadline,
    );
    expect(fakes.checkWorkspaceInvariants).toHaveBeenCalledWith(POOLD);
    expect(spies.log).toHaveBeenCalledTimes(2);
    const lines = spies.lines();
    const counts = {
      ...COUNTS0,
      dialogue: { refunded: 0, reconciling: 0, sent: 0, deferred: 0 },
    };
    expect(lines[0]).toEqual(SUMMARY(counts));
    expect(lines[1]).toEqual(maintenanceMetric("dev", 0));
    expect(outcome).toEqual({ kind: "resolved", value: RESULT(counts) });
  });

  it("SC-17 skips the remaining steps when the budget runs out after the first", async () => {
    // Arrange
    setPreviewEnv(ENV_P);
    stepAnswer("recoverMockOutputs", () => {
      vi.setSystemTime(T0 + 120000);
      return { ...OUT0 };
    });
    const spies = spyConsole();
    const { call } = await loadWorker();

    // Act
    const outcome = await settle(call(SCHED));

    // Assert
    for (const name of [
      "recoverMockExecutions",
      "repairAcceptedJobs",
      "purgeWorkspaceStorage",
      "inspectStorageInventory",
      "checkWorkspaceInvariants",
    ] as const)
      expect(fakes[name], name).not.toHaveBeenCalled();
    const cut = {
      recovery: false,
      output: OUT0,
      purge: false,
      inventory: false,
      invariants: false,
    };
    expect(spies.summaryLines()).toEqual([
      { event: "dispatch_maintenance", ...cut },
    ]);
    const metrics = metricLines(spies);
    expect(metrics).toHaveLength(1);
    expect(metrics[0].MaintenanceSucceeded).toBe(1);
    expect(metrics[0]).not.toHaveProperty("LedgerMismatch");
    const declared = JSON.stringify(
      (metrics[0]._aws as Record<string, unknown>)?.CloudWatchMetrics ?? [],
    );
    expect(declared).not.toContain("LedgerMismatch");
    expect(outcome).toEqual({
      kind: "resolved",
      value: { status: "dispatch_maintenance", ...cut },
    });
  });

  it("SC-18 stops the run when Expired leases fails", async () => {
    // Arrange
    setPreviewEnv(ENV_P);
    stepAnswer("recoverMockExecutions", () => {
      throw new Error("Mock execution maintenance database operation failed");
    });
    const spies = spyConsole();
    const { call } = await loadWorker();

    // Act
    const outcome = await settle(call(SCHED));

    // Assert
    expectWrappedFailure(
      outcome,
      spies,
      "Mock execution maintenance database operation failed",
    );
    expect(fakes.recoverMockOutputs).toHaveBeenCalledTimes(1);
    for (const name of [
      "repairAcceptedJobs",
      "purgeWorkspaceStorage",
      "inspectStorageInventory",
      "checkWorkspaceInvariants",
    ] as const)
      expect(fakes[name], name).not.toHaveBeenCalled();
  });

  it("SC-19 fails wrapped when the deployed database cannot be opened", async () => {
    // Arrange
    setPreviewEnv(ENV_P);
    fakes.deployedPool.mockImplementation(async () => undefined);
    const spies = spyConsole();
    const { call } = await loadWorker();

    // Act
    const outcome = await settle(call(SCHED));

    // Assert
    expectWrappedFailure(outcome, spies, "Worker database unavailable");
    for (const name of STEP_NAMES)
      expect(fakes[name], name).not.toHaveBeenCalled();
    expect(fakes.createPool).not.toHaveBeenCalled();
  });

  it("SC-20 counts only wallet and budget mismatches in LedgerMismatch", async () => {
    // Arrange
    setPreviewEnv(ENV_P);
    const invariants = {
      ...INVAR0,
      wallet_mismatches: 2,
      budget_mismatches: 1,
      unknown_attempts: 4,
    };
    stepAnswer("checkWorkspaceInvariants", () => ({ ...invariants }));
    const spies = spyConsole();
    const { call } = await loadWorker();

    // Act
    const outcome = await settle(call(SCHED));

    // Assert
    const metrics = metricLines(spies);
    expect(metrics).toHaveLength(1);
    expect(metrics[0].LedgerMismatch).toBe(3);
    expect(metrics[0].MaintenanceSucceeded).toBe(1);
    expect(spies.summaryLines()[0]?.invariants).toEqual(invariants);
    expect(outcome.kind).toBe("resolved");
  });

  it("SC-21 never runs maintenance on a prod stack, even with the preview flag forced on", async () => {
    // Arrange
    setPreviewEnv(ENV_X);
    const spies = spyConsole();
    const { call } = await loadWorker();

    // Act
    const outcome = await settle(call(sched({ environment: "prod" })));

    // Assert
    expectProbe(outcome, spies, "prod");
    expect(fakes.deployedPool).not.toHaveBeenCalled();
    expect(fakes.runtimeParameter).not.toHaveBeenCalled();
  });
});
