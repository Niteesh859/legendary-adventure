import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  ENV_E,
  ENV_L,
  SCHED,
  ZERO_COUNTS,
  expectRejectedWith,
  loadWorker,
  sched,
  setEnv,
  settle,
  spyConsole,
} from "../helpers/worker.helpers.js";

// Reset spies and stubbed env before each test (the unit-test package ran
// with restoreMocks and unstubEnvs switched on).
beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

// Function 18: Answer the scheduler (scheduler branch of worker.handler.ts).
// dispatchSettings is real; createPool, repairAcceptedJobs and the queue opener are faked.
const fakes = vi.hoisted(() => ({
  POOL1: { name: "POOL1" },
  createPool: vi.fn(),
  repairAcceptedJobs: vi.fn(),
  localSqs: vi.fn(),
  localGenerationSender: vi.fn(),
  send: vi.fn(),
}));
vi.mock("../../../src/database/client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/database/client.js")>()),
  createPool: fakes.createPool,
}));
vi.mock("../../../src/modules/jobs/dispatch.js", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../../../src/modules/jobs/dispatch.js")
  >()),
  repairAcceptedJobs: fakes.repairAcceptedJobs,
}));
vi.mock(
  "../../../src/integrations/aws/local-generation-queue.js",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("../../../src/integrations/aws/local-generation-queue.js")
    >()),
    localSqs: fakes.localSqs,
    localGenerationSender: fakes.localGenerationSender,
  }),
);

const COUNTS = { expired: 1, sent: 0, deferred: 0, skipped: 0 };

let con: ReturnType<typeof spyConsole>;
beforeEach(() => {
  fakes.createPool.mockReset().mockImplementation(() => fakes.POOL1);
  fakes.repairAcceptedJobs.mockReset().mockResolvedValue({ ...ZERO_COUNTS });
  fakes.send.mockReset().mockResolvedValue(undefined);
  fakes.localSqs.mockReset().mockResolvedValue({ send: vi.fn() });
  fakes.localGenerationSender.mockReset().mockImplementation(() => fakes.send);
  con = spyConsole();
});
afterEach(() => {
  vi.unstubAllEnvs();
});

/** "Probe": exactly { status: "wiring_only" }, one maintenance_wiring_smoke line, no fake called. */
function expectProbe(value: unknown) {
  expect(value).toEqual({ status: "wiring_only" });
  const lines = con.lines();
  expect(con.log).toHaveBeenCalledTimes(1);
  expect(lines).toHaveLength(1);
  expect(lines[0]).toMatchObject({ event: "maintenance_wiring_smoke" });
  expect(fakes.createPool).not.toHaveBeenCalled();
  expect(fakes.localSqs).not.toHaveBeenCalled();
  expect(fakes.send).not.toHaveBeenCalled();
  expect(fakes.repairAcceptedJobs).not.toHaveBeenCalled();
}

const mentionsMaintenanceSucceeded = () =>
  con.log.mock.calls.some((args) =>
    args.some((a) => String(a).includes("MaintenanceSucceeded")),
  );

test("SC-01 answers the AWS scheduler with the wiring probe", async () => {
  // Arrange
  setEnv(ENV_E);
  const { call } = await loadWorker();
  // Act
  const outcome = await settle(call({ ...SCHED }));
  // Assert
  expect(outcome.kind).toBe("resolved");
  if (outcome.kind !== "resolved") return;
  expectProbe(outcome.value);
  expect(con.lines()[0]).toEqual({
    event: "maintenance_wiring_smoke",
    environment: "dev",
  });
  expect(mentionsMaintenanceSucceeded()).toBe(false);
});

test("SC-02 ignores the maintenance switch inside a Lambda", async () => {
  // Arrange
  setEnv({
    ...ENV_L,
    AWS_LAMBDA_FUNCTION_NAME: "film-assets-dev-worker",
    LOCAL_DISPATCH_ENABLED: "true",
  });
  const { call } = await loadWorker();
  // Act
  const outcome = await settle(call({ ...SCHED }));
  // Assert
  expect(outcome.kind).toBe("resolved");
  if (outcome.kind !== "resolved") return;
  expectProbe(outcome.value);
  expect(con.lines()[0]).toEqual({
    event: "maintenance_wiring_smoke",
    environment: "dev",
  });
});

test("SC-03 runs maintenance on a local run with all five conditions and answers the counts", async () => {
  // Arrange
  setEnv(ENV_L);
  fakes.repairAcceptedJobs.mockResolvedValue({ ...COUNTS });
  const { call } = await loadWorker();
  // Act
  const outcome = await settle(call({ ...SCHED }));
  // Assert
  expect(outcome).toEqual({
    kind: "resolved",
    value: {
      status: "dispatch_maintenance",
      expired: 1,
      sent: 0,
      deferred: 0,
      skipped: 0,
    },
  });
  expect(con.log).toHaveBeenCalledTimes(1);
  expect(con.lines()).toEqual([
    {
      event: "dispatch_maintenance",
      expired: 1,
      sent: 0,
      deferred: 0,
      skipped: 0,
    },
  ]);
  expect(fakes.repairAcceptedJobs).toHaveBeenCalledTimes(1);
  expect(mentionsMaintenanceSucceeded()).toBe(false);
});

test("SC-04 gives the probe when the maintenance switch is unset", async () => {
  // Arrange
  setEnv({ ...ENV_L, LOCAL_DISPATCH_MAINTENANCE: undefined });
  const { call } = await loadWorker();
  // Act
  const outcome = await settle(call({ ...SCHED }));
  // Assert
  expect(outcome.kind).toBe("resolved");
  if (outcome.kind !== "resolved") return;
  expectProbe(outcome.value);
});

test("SC-07 never runs maintenance in prod", async () => {
  // Arrange
  setEnv({ ...ENV_L, APP_ENV: "prod" });
  const { call } = await loadWorker();
  // Act
  const outcome = await settle(call(sched({ environment: "prod" })));
  // Assert
  expect(outcome.kind).toBe("resolved");
  if (outcome.kind !== "resolved") return;
  expectProbe(outcome.value);
});

test("SC-12 stops a local run on a bad dispatch setting before Startup", async () => {
  // Arrange
  setEnv({ ...ENV_L, DISPATCH_MAINTENANCE_BATCH: "8" });
  const { call } = await loadWorker();
  // Act
  const outcome = await settle(call({ ...SCHED }));
  // Assert
  expectRejectedWith(outcome, "Invalid dispatch configuration");
  expect(fakes.createPool).not.toHaveBeenCalled();
  expect(fakes.repairAcceptedJobs).not.toHaveBeenCalled();
  expect(con.log).not.toHaveBeenCalled();
});

test("SC-14 fails the run when the SQL function call fails", async () => {
  // Arrange
  setEnv(ENV_L);
  fakes.repairAcceptedJobs.mockRejectedValue(
    new Error("Dispatch maintenance database operation failed"),
  );
  const { call } = await loadWorker();
  // Act
  const outcome = await settle(call({ ...SCHED }));
  // Assert
  expectRejectedWith(outcome, "Dispatch maintenance database operation failed");
  expect(con.summaryLines()).toHaveLength(0);
});
