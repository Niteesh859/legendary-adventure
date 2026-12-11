import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  J,
  ORG,
  ORG2,
  SCHED,
  expectRejectedWith,
  loadWorker,
  settle,
  spyConsole,
} from "../helpers/worker.helpers.js";
import type { Outcome } from "../helpers/worker.helpers.js";
import {
  expectValues,
  isClaim,
  isExpire,
  isExpiryScan,
  isRecord,
  isRepairScan,
  limitValue,
} from "../helpers/worker-maintenance.helpers.js";
import type { QueryCall } from "../helpers/fake-pool.js";
import {
  OUT0,
  REC0,
  PARTS,
  byJob,
  flow,
  fnAnswer,
  jobRow,
  maintenanceMetric,
  resetWorkerFakes,
  runtimeParameterAnswer,
  setPreviewEnv,
  statements,
  stepAnswer,
} from "../helpers/worker-preview.helpers.js";
import type {
  PreviewEnv,
  WorkerFakes,
} from "../helpers/worker-preview.helpers.js";

/**
 * Function 19: Close overdue jobs, cases new or changed at f780e6b
 * (CO-01, 03, 05, 06, 11 to 14, 22, CO-26 to CO-29, Build rows only).
 * repairAcceptedJobs is real; the other five steps are fakes that leave a marker in the pool log.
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

const T0 = 1796817720000; // 2026-12-09T12:02:00.000Z
const J1 = J(1);
const J2 = J(2);
const J3 = J(3);
const TICKET = new Date("2026-12-09T12:03:00.000Z");

/** V env: the local worked example. */
const ENV_V: PreviewEnv = {
  APP_ENV: "dev",
  LOCAL_DISPATCH_MAINTENANCE: "true",
  PROVIDER_MODE: "mock",
  LIVE_GENERATION_ENABLED: "false",
  LOCAL_DISPATCH_ENABLED: "false",
  DISPATCH_MAINTENANCE_BATCH: "5",
};
/** Env P: the dev preview. */
const ENV_P: PreviewEnv = {
  APP_ENV: "dev",
  AWS_LAMBDA_FUNCTION_NAME: "film-assets-dev-worker",
  SSM_PARAMETER_PREFIX: "/film-assets/dev",
  PHASE4_DEV_PREVIEW: "true",
  PROVIDER_MODE: "mock",
  LIVE_GENERATION_ENABLED: "false",
  DISPATCH_MAINTENANCE_BATCH: "5",
};

const COUNTS = (expired: number, sent = 0, deferred = 0, skipped = 0) => ({
  expired,
  sent,
  deferred,
  skipped,
});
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

type Rows = {
  expiry?: unknown;
  expire?: unknown;
  repair?: unknown;
  claim?: unknown;
  record?: unknown;
};
/** Default answers of the baseline; a case overrides what it changes. */
function answer(rows: Rows = {}) {
  const pool = fakes.pool1;
  pool.respond(isExpiryScan, (rows.expiry ?? [jobRow(J1, ORG)]) as never);
  pool.respond(isRepairScan, (rows.repair ?? []) as never);
  pool.respond(
    isExpire,
    fnAnswer("expire_mock_admission", rows.expire ?? true),
  );
  pool.respond(isClaim, fnAnswer("claim_mock_dispatch", rows.claim ?? TICKET));
  pool.respond(isRecord, fnAnswer("record_mock_dispatch", rows.record ?? true));
}

beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  fakes = resetWorkerFakes({ samePool: true, markers: true });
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
const calls = (match: (c: QueryCall) => boolean) =>
  fakes.pool1.calls.filter(match);
const sendersCalled = () =>
  fakes.localSend.mock.calls.length +
  fakes.sendDeployedGeneration.mock.calls.length;

/** "Run fails" of the baseline. */
function expectRunFails(
  outcome: Outcome,
  spies: ReturnType<typeof spyConsole>,
) {
  expectRejectedWith(outcome, "Worker maintenance failed");
  expect(spies.summaryLines()).toHaveLength(0);
  expect(metricLines(spies)).toHaveLength(0);
  const log = flow(fakes.pool1);
  for (const marker of [
    "<<purgeWorkspaceStorage>>",
    "<<inspectStorageInventory>>",
    "<<checkWorkspaceInvariants>>",
  ])
    expect(log).not.toContain(marker);
}

describe("Close overdue jobs (f780e6b)", () => {
  it("CO-01 closes one overdue job while sending is paused (worked example)", async () => {
    // Arrange
    setPreviewEnv(ENV_V);
    answer();
    const spies = spyConsole();
    const { call } = await loadWorker();

    // Act
    const outcome = await settle(call(SCHED));

    // Assert
    const sql = flow(fakes.pool1).filter((k) => !k.startsWith("<<"));
    expect(sql).toEqual(["expiry-scan", "expire", "token-prune"]);
    expectValues(calls(isExpire)[0], [ORG, J1]);
    expect(sendersCalled()).toBe(0);
    expect(spies.summaryLines()).toEqual([SUMMARY(COUNTS(1))]);
    expect(metricLines(spies)).toHaveLength(0);
    expect(outcome).toEqual({ kind: "resolved", value: RESULT(COUNTS(1)) });
  });

  it("CO-03 bounds expiry and repair separately by the group size", async () => {
    // Arrange
    setPreviewEnv({
      ...ENV_V,
      LOCAL_DISPATCH_ENABLED: "true",
      DISPATCH_MAINTENANCE_BATCH: "2",
    });
    answer({
      expiry: [jobRow(J1, ORG), jobRow(J2, ORG2)],
      repair: [jobRow(J3, ORG)],
    });
    spyConsole();
    const { call } = await loadWorker();

    // Act
    const outcome = await settle(call(SCHED));

    // Assert
    expect(limitValue(calls(isExpiryScan)[0])).toBe(2);
    expect(limitValue(calls(isRepairScan)[0])).toBe(2);
    expect(outcome).toEqual({ kind: "resolved", value: RESULT(COUNTS(2, 1)) });
  });

  it("CO-06 expires nothing when nothing is overdue", async () => {
    // Arrange
    setPreviewEnv(ENV_V);
    answer({ expiry: [] });
    const spies = spyConsole();
    const { call } = await loadWorker();

    // Act
    const outcome = await settle(call(SCHED));

    // Assert
    expect(calls(isExpire)).toHaveLength(0);
    expect(spies.summaryLines()).toEqual([SUMMARY(COUNTS(0))]);
    expect(outcome).toEqual({ kind: "resolved", value: RESULT(COUNTS(0)) });
  });

  it("CO-09 goes on to the next job after a false", async () => {
    // Arrange
    setPreviewEnv(ENV_V);
    answer({
      expiry: [jobRow(J1, ORG), jobRow(J2, ORG2)],
      expire: byJob({ [J1]: false, [J2]: true }),
    });
    spyConsole();
    const { call } = await loadWorker();

    // Act
    const outcome = await settle(call(SCHED));

    // Assert
    const expires = calls(isExpire);
    expect(expires).toHaveLength(2);
    expectValues(expires[0], [ORG, J1]);
    expectValues(expires[1], [ORG2, J2]);
    expect(outcome).toEqual({ kind: "resolved", value: RESULT(COUNTS(1)) });
  });

  it("CO-11 still expires the other jobs when the function raises for one, then fails the run", async () => {
    // Arrange
    setPreviewEnv(ENV_V);
    answer({
      expiry: [jobRow(J1, ORG), jobRow(J2, ORG2)],
      expire: byJob({ [J1]: new Error("expire-boom"), [J2]: true }),
    });
    const spies = spyConsole();
    const { call } = await loadWorker();

    // Act
    const outcome = await settle(call(SCHED));

    // Assert
    const expires = calls(isExpire);
    expect(expires).toHaveLength(2);
    expectValues(expires[0], [ORG, J1]);
    expectValues(expires[1], [ORG2, J2]);
    expectRunFails(outcome, spies);
    expect(fakes.purgeWorkspaceStorage).not.toHaveBeenCalled();
    expect(fakes.inspectStorageInventory).not.toHaveBeenCalled();
    expect(fakes.checkWorkspaceInvariants).not.toHaveBeenCalled();
  });

  it("CO-12 still runs Resend waiting jobs after an expiry error, before the throw", async () => {
    // Arrange
    setPreviewEnv({ ...ENV_V, LOCAL_DISPATCH_ENABLED: "true" });
    answer({
      expire: byJob({ [J1]: new Error("expire-boom") }, true),
      repair: [jobRow(J2, ORG)],
    });
    const spies = spyConsole();
    const { call } = await loadWorker();

    // Act
    const outcome = await settle(call(SCHED));

    // Assert
    const sql = flow(fakes.pool1).filter((k) => !/^<<(?!sender)/.test(k));
    expect(sql).toEqual([
      "expiry-scan",
      "expire",
      "repair-scan",
      "claim",
      `send:${J2}`,
      "record",
    ]);
    expectValues(calls(isExpire)[0], [ORG, J1]);
    expectRunFails(outcome, spies);
  });

  it("CO-13 fails the run when the expiry scan fails", async () => {
    // Arrange
    setPreviewEnv({ ...ENV_V, LOCAL_DISPATCH_ENABLED: "true" });
    answer({ expiry: () => new Error("scan-boom") });
    const spies = spyConsole();
    const { call } = await loadWorker();

    // Act
    const outcome = await settle(call(SCHED));

    // Assert
    expectRunFails(outcome, spies);
    expect(calls(isExpire)).toHaveLength(0);
  });

  it("CO-14 runs expiry after Expired leases and before the resend step and Delete files", async () => {
    // Arrange
    setPreviewEnv({ ...ENV_V, LOCAL_DISPATCH_ENABLED: "true" });
    answer({ repair: [jobRow(J2, ORG)] });
    spyConsole();
    const { call } = await loadWorker();

    // Act
    const outcome = await settle(call(SCHED));

    // Assert
    const log = flow(fakes.pool1);
    const upToPurge = log.slice(
      0,
      log.indexOf("<<purgeWorkspaceStorage>>") + 1,
    );
    expect(upToPurge).toEqual([
      "<<recoverMockOutputs>>",
      "<<recoverMockExecutions>>",
      "expiry-scan",
      "expire",
      "repair-scan",
      "claim",
      `send:${J2}`,
      "record",
      "<<purgeWorkspaceStorage>>",
    ]);
    expectValues(calls(isExpire)[0], [ORG, J1]);
    expect(outcome).toEqual({ kind: "resolved", value: RESULT(COUNTS(1, 1)) });
  });

  it("CO-22 stops the run on invalid dispatch settings before expiry", async () => {
    // Arrange
    setPreviewEnv({ ...ENV_V, DISPATCH_MAINTENANCE_BATCH: "8" });
    answer();
    const spies = spyConsole();
    const { call } = await loadWorker();

    // Act
    const outcome = await settle(call(SCHED));

    // Assert
    expectRunFails(outcome, spies);
    expect(fakes.pool1.calls).toHaveLength(0);
    expect(calls(isExpire)).toHaveLength(0);
    for (const name of [
      "recoverMockOutputs",
      "recoverMockExecutions",
      "purgeWorkspaceStorage",
      "inspectStorageInventory",
      "checkWorkspaceInvariants",
    ] as const)
      expect(fakes[name], name).not.toHaveBeenCalled();
    expect(sendersCalled()).toBe(0);
  });

  it("CO-26 expires in the dev preview while sending is paused", async () => {
    // Arrange
    setPreviewEnv(ENV_P);
    runtimeParameterAnswer(() => "false");
    answer();
    const spies = spyConsole();
    const { call } = await loadWorker();

    // Act
    const outcome = await settle(call(SCHED));

    // Assert
    expect(fakes.deployedPool).toHaveBeenCalled();
    expect(fakes.createPool).not.toHaveBeenCalled();
    expect(calls(isExpiryScan)).toHaveLength(1);
    expect(calls(isExpire)).toHaveLength(1);
    expectValues(calls(isExpire)[0], [ORG, J1]);
    expect(calls(isRepairScan)).toHaveLength(0);
    expect(sendersCalled()).toBe(0);
    const counts = {
      ...COUNTS(1),
      dialogue: { refunded: 0, reconciling: 0, sent: 0, deferred: 0 },
    };
    expect(fakes.pool1.find(/WHERE NOT recovery_due/)[0].text).toContain(
      "c.state='METERED'",
    );
    expect(spies.summaryLines()).toEqual([SUMMARY(counts)]);
    expect(metricLines(spies)).toEqual([maintenanceMetric("dev", 0)]);
    expect(outcome).toEqual({ kind: "resolved", value: RESULT(counts) });
  });

  it("CO-27 stops between two overdue jobs when the budget runs out", async () => {
    // Arrange
    setPreviewEnv(ENV_V);
    answer({
      expiry: [jobRow(J1, ORG), jobRow(J2, ORG2)],
      expire: byJob(
        {
          [J1]: () => {
            vi.setSystemTime(T0 + 120000);
            return true;
          },
        },
        true,
      ),
    });
    spyConsole();
    const { call } = await loadWorker();

    // Act
    const outcome = await settle(call(SCHED));

    // Assert
    expect(calls(isExpire)).toHaveLength(1);
    expectValues(calls(isExpire)[0], [ORG, J1]);
    expect(outcome).toEqual({
      kind: "resolved",
      value: {
        status: "dispatch_maintenance",
        ...COUNTS(1),
        recovery: REC0,
        output: OUT0,
        purge: false,
        inventory: false,
        invariants: false,
      },
    });
    expect(fakes.purgeWorkspaceStorage).not.toHaveBeenCalled();
    expect(fakes.inspectStorageInventory).not.toHaveBeenCalled();
    expect(fakes.checkWorkspaceInvariants).not.toHaveBeenCalled();
  });

  it("CO-28 stops the run before expiry when Expired leases fails", async () => {
    // Arrange
    setPreviewEnv(ENV_V);
    answer();
    stepAnswer("recoverMockExecutions", () => {
      throw new Error("Mock execution maintenance database operation failed");
    });
    const spies = spyConsole();
    const { call } = await loadWorker();

    // Act
    const outcome = await settle(call(SCHED));

    // Assert
    expect(statements(fakes.pool1)).toHaveLength(0);
    expect(sendersCalled()).toBe(0);
    expectRunFails(outcome, spies);
  });
});
