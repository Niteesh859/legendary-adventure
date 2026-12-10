/* eslint-disable @typescript-eslint/no-unused-vars -- test fakes and spec-shaped fixtures */
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  ENV_E,
  ENV_L,
  GEN_ARN,
  MAIN,
  ZERO_COUNTS,
  bodySpyRecord,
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

// Function 16: Refuse the job message (main-queue branch of worker.handler.ts).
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

test("RJ-01 refuses the main-queue message with Generation handling is disabled and returns nothing", async () => {
  // Arrange
  setEnv(ENV_E);
  const { call } = await loadWorker();
  // Act
  const outcome = await settle(call(MAIN()));
  // Assert
  expectRejectedWith(outcome, "Generation handling is disabled");
  expect(outcome).not.toHaveProperty("value");
  expect(fakes.repairAcceptedJobs).not.toHaveBeenCalled();
});

test("RJ-02 never reads the message body", async () => {
  // Arrange
  setEnv(ENV_E);
  const { call } = await loadWorker();
  const { rec, spy } = bodySpyRecord(GEN_ARN);
  // Act
  const outcome = await settle(call({ Records: [rec] }));
  // Assert
  expectRejectedWith(outcome, "Generation handling is disabled");
  expect(spy.bodyRead).toBe(false);
});

test("RJ-04 opens nothing on a local stack with sending on", async () => {
  // Arrange
  setEnv({ ...ENV_L, LOCAL_DISPATCH_ENABLED: "true" });
  const { call } = await loadWorker();
  // Act
  const outcome = await settle(call(MAIN()));
  // Assert
  expectRejectedWith(outcome, "Generation handling is disabled");
  expect(fakes.createPool).not.toHaveBeenCalled();
  expect(fakes.localSqs).not.toHaveBeenCalled();
  expect(fakes.send).not.toHaveBeenCalled();
  expect(fakes.repairAcceptedJobs).not.toHaveBeenCalled();
});
