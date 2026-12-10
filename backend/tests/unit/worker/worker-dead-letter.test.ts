/* eslint-disable @typescript-eslint/no-unused-vars -- test fakes and spec-shaped fixtures */
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  DLQ,
  ENV_E,
  ENV_L,
  ZERO_COUNTS,
  expectRejectedWith,
  loadWorker,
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

// Function 17: Count the dead letter (dead-letter branch of worker.handler.ts).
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

const NOW = 1796817600000; // 2026-12-09T12:00:00.000Z
const METRIC = {
  _aws: {
    Timestamp: NOW,
    CloudWatchMetrics: [
      {
        Namespace: "FilmAssets",
        Dimensions: [["Environment"]],
        Metrics: [
          { Name: "JobDeadLettered", Unit: "Count" },
          { Name: "DlqHandlerErrors", Unit: "Count" },
        ],
      },
    ],
  },
  Environment: "dev",
  JobDeadLettered: 1,
  DlqHandlerErrors: 1,
};

let con: ReturnType<typeof spyConsole>;
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  fakes.createPool.mockReset().mockImplementation(() => fakes.POOL1);
  fakes.repairAcceptedJobs.mockReset().mockResolvedValue({ ...ZERO_COUNTS });
  fakes.send.mockReset().mockResolvedValue(undefined);
  fakes.localSqs.mockReset().mockResolvedValue({ send: vi.fn() });
  fakes.localGenerationSender.mockReset().mockImplementation(() => fakes.send);
  con = spyConsole();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

/** Compares a parsed metric line with METRIC, apart from _aws.Timestamp, which must be a number. */
function expectMetricLine(raw: unknown) {
  expect(typeof raw).toBe("string");
  expect(raw as string).not.toMatch(/\n/);
  const parsed = JSON.parse(raw as string);
  expect(typeof parsed._aws?.Timestamp).toBe("number");
  const { Timestamp: _ignored, ...awsRest } = parsed._aws;
  const { Timestamp: _expected, ...metricAwsRest } = METRIC._aws;
  expect({ ...parsed, _aws: awsRest }).toEqual({
    ...METRIC,
    _aws: metricAwsRest,
  });
}

test("DL-01 writes one metric line in the embedded metric format", async () => {
  // Arrange
  setEnv(ENV_E);
  const { call } = await loadWorker();
  // Act
  await settle(call(DLQ()));
  // Assert
  expect(con.log).toHaveBeenCalledTimes(1);
  expect(con.log.mock.calls[0]).toHaveLength(1);
  expectMetricLine(con.log.mock.calls[0][0]);
});

test("DL-02 rejects with Dead-letter handling is disabled and resolves no value", async () => {
  // Arrange
  setEnv(ENV_E);
  const { call } = await loadWorker();
  // Act
  const outcome = await settle(call(DLQ()));
  // Assert
  expectRejectedWith(outcome, "Dead-letter handling is disabled");
});

test("DL-03 writes the line first, then throws, with no other console call", async () => {
  // Arrange
  setEnv(ENV_E);
  const { call } = await loadWorker();
  let logCallsWhenCaught = -1;
  // Act
  await call(DLQ()).catch(() => {
    logCallsWhenCaught = con.log.mock.calls.length;
  });
  // Assert
  expect(logCallsWhenCaught).toBe(1);
  expect(con.log).toHaveBeenCalledTimes(1);
  expectMetricLine(con.log.mock.calls[0][0]);
  expect(con.error).not.toHaveBeenCalled();
  expect(con.warn).not.toHaveBeenCalled();
  expect(con.info).not.toHaveBeenCalled();
});

test("DL-07 does not touch the job even on a local stack with sending on", async () => {
  // Arrange
  setEnv({ ...ENV_L, LOCAL_DISPATCH_ENABLED: "true" });
  const { call } = await loadWorker();
  // Act
  const outcome = await settle(call(DLQ()));
  // Assert
  expectRejectedWith(outcome, "Dead-letter handling is disabled");
  expect(con.log).toHaveBeenCalledTimes(1);
  expectMetricLine(con.log.mock.calls[0][0]);
  expect(fakes.createPool).not.toHaveBeenCalled();
  expect(fakes.localSqs).not.toHaveBeenCalled();
  expect(fakes.send).not.toHaveBeenCalled();
  expect(fakes.repairAcceptedJobs).not.toHaveBeenCalled();
});
