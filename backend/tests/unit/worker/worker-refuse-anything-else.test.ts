import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  ENV_E,
  GEN_ARN,
  ZERO_COUNTS,
  errorMessage,
  loadWorker,
  record,
  sched,
  setEnv,
  settle,
  spyConsole,
  type Outcome,
} from "../helpers/worker.helpers.js";

// Reset spies and stubbed env before each test (the unit-test package ran
// with restoreMocks and unstubEnvs switched on).
beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

// Function 21: Refuse anything else (fall-through of worker.handler.ts).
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

/** "Refused": rejects with exactly Unsupported worker event, no value, no console call, nothing opened. */
function expectRefused(outcome: Outcome) {
  expect(outcome.kind).toBe("rejected");
  if (outcome.kind === "rejected") expect(outcome.error).toBeInstanceOf(Error);
  expect(errorMessage(outcome)).toBe("Unsupported worker event");
  expect(con.totalCalls()).toBe(0);
  expect(fakes.createPool).not.toHaveBeenCalled();
  expect(fakes.localSqs).not.toHaveBeenCalled();
  expect(fakes.send).not.toHaveBeenCalled();
  expect(fakes.repairAcceptedJobs).not.toHaveBeenCalled();
}

test("RA-01 refuses a prod scheduler event on the dev worker", async () => {
  // Arrange
  const event = sched({ environment: "prod" });
  setEnv(ENV_E);
  const { call } = await loadWorker();
  // Act
  const outcome = await settle(call(event));
  // Assert
  expectRefused(outcome);
});

test("RA-03 refuses a scheduler event with an extra key", async () => {
  // Arrange
  const event = sched({ detail: {} });
  setEnv(ENV_E);
  const { call } = await loadWorker();
  // Act
  const outcome = await settle(call(event));
  // Assert
  expectRefused(outcome);
  expect(outcome).not.toEqual({
    kind: "resolved",
    value: { status: "wiring_only" },
  });
});

test("RA-05 refuses a scheduler event whose schema_version is not 1", async () => {
  // Arrange
  const event = sched({ schema_version: 2 });
  setEnv(ENV_E);
  const { call } = await loadWorker();
  // Act
  const outcome = await settle(call(event));
  // Assert
  expectRefused(outcome);
});

test("RA-06 refuses a queue event with no record", async () => {
  // Arrange
  const event = { Records: [] };
  setEnv(ENV_E);
  const { call } = await loadWorker();
  // Act
  const outcome = await settle(call(event));
  // Assert
  expectRefused(outcome);
});

test("RA-07 refuses a queue event with more than one record", async () => {
  // Arrange
  const event = {
    Records: [record(GEN_ARN), record(GEN_ARN, { messageId: "m-0008" })],
  };
  setEnv(ENV_E);
  const { call } = await loadWorker();
  // Act
  const outcome = await settle(call(event));
  // Assert
  expectRefused(outcome);
  expect(errorMessage(outcome)).not.toBe("Generation handling is disabled");
});

test("RA-09 refuses a record from a queue that is neither of the two, with no metric line", async () => {
  // Arrange
  const event = {
    Records: [
      record("arn:aws:sqs:ap-southeast-2:111111111111:film-assets-dev-other"),
    ],
  };
  setEnv(ENV_E);
  const { call } = await loadWorker();
  // Act
  const outcome = await settle(call(event));
  // Assert
  expectRefused(outcome);
  expect(con.log).not.toHaveBeenCalled();
});
