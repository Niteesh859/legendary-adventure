import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  DLQ_ARN,
  ENV_E,
  GEN_ARN,
  ZERO_COUNTS,
  errorMessage,
  expectRejectedWith,
  loadWorker,
  record,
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

// Function 15: Sort the event (worker.handler.ts). Fakes record their calls; none should be called here.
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

function expectNothingOpened() {
  expect(fakes.createPool).not.toHaveBeenCalled();
  expect(fakes.repairAcceptedJobs).not.toHaveBeenCalled();
  expect(fakes.localSqs).not.toHaveBeenCalled();
  expect(fakes.send).not.toHaveBeenCalled();
}

test("SE-01 sorts a main-queue record with the usual SQS fields to the main-queue branch", async () => {
  // Arrange
  setEnv(ENV_E);
  const { call } = await loadWorker();
  const event = {
    Records: [
      record(GEN_ARN, {
        receiptHandle: "rh-0007",
        md5OfBody: "0",
        awsRegion: "ap-southeast-2",
        attributes: { ApproximateReceiveCount: "1" },
        messageAttributes: {},
      }),
    ],
  };
  // Act
  const outcome = await settle(call(event));
  // Assert
  expectRejectedWith(outcome, "Generation handling is disabled");
  expect(con.log).not.toHaveBeenCalled();
  expectNothingOpened();
});

test("SE-03 answers a prod scheduler event on a prod worker with wiring_only", async () => {
  // Arrange
  setEnv({
    ...ENV_E,
    APP_ENV: "prod",
    AWS_LAMBDA_FUNCTION_NAME: "film-assets-prod-worker",
  });
  const { call } = await loadWorker();
  // Act
  const outcome = await settle(call(sched({ environment: "prod" })));
  // Assert
  expect(outcome).toEqual({
    kind: "resolved",
    value: { status: "wiring_only" },
  });
  expectNothingOpened();
});

test("SE-04 compares the dead-letter ARN first when both settings hold it", async () => {
  // Arrange
  setEnv({ ...ENV_E, SQS_GENERATION_ARN: DLQ_ARN, SQS_DLQ_ARN: DLQ_ARN });
  const { call } = await loadWorker();
  // Act
  const outcome = await settle(call({ Records: [record(DLQ_ARN)] }));
  // Assert
  expectRejectedWith(outcome, "Dead-letter handling is disabled");
  expect(errorMessage(outcome)).not.toBe("Generation handling is disabled");
  const lines = con.lines();
  expect(con.log).toHaveBeenCalledTimes(1);
  expect(lines).toHaveLength(1);
  expect(lines[0]).toMatchObject({ JobDeadLettered: 1 });
  expectNothingOpened();
});

test("SE-09 matches the ARN exactly, not by prefix", async () => {
  // Arrange
  setEnv(ENV_E);
  const { call } = await loadWorker();
  const event = {
    Records: [
      record(
        "arn:aws:sqs:ap-southeast-2:111111111111:film-assets-dev-generation-dlq-copy",
      ),
    ],
  };
  // Act
  const outcome = await settle(call(event));
  // Assert
  expectRejectedWith(outcome, "Unsupported worker event");
  expect(con.totalCalls()).toBe(0);
  expectNothingOpened();
});

test("SE-10 does not sort mixed records one by one", async () => {
  // Arrange
  setEnv(ENV_E);
  const { call } = await loadWorker();
  const event = { Records: [record(DLQ_ARN), record(GEN_ARN)] };
  // Act
  const outcome = await settle(call(event));
  // Assert
  expectRejectedWith(outcome, "Unsupported worker event");
  expect(con.totalCalls()).toBe(0);
  expectNothingOpened();
});

test("SE-11 refuses a scheduler event missing the environment key", async () => {
  // Arrange
  setEnv(ENV_E);
  const { call } = await loadWorker();
  // Act
  const outcome = await settle(
    call({ source: "film-assets.scheduler", schema_version: 1 }),
  );
  // Assert
  expectRejectedWith(outcome, "Unsupported worker event");
  expect(con.totalCalls()).toBe(0);
  expectNothingOpened();
});

test("SE-12 refuses an environment outside dev and prod even when it equals APP_ENV", async () => {
  // Arrange
  setEnv({ ...ENV_E, APP_ENV: "staging" });
  const { call } = await loadWorker();
  // Act
  const outcome = await settle(call(sched({ environment: "staging" })));
  // Assert
  expectRejectedWith(outcome, "Unsupported worker event");
  expect(outcome).not.toEqual({
    kind: "resolved",
    value: { status: "wiring_only" },
  });
  // Branch signature of "Anything else" (spec baseline): rejects with exactly Unsupported worker event, no console call.
  expect(con.totalCalls()).toBe(0);
  expectNothingOpened();
});
