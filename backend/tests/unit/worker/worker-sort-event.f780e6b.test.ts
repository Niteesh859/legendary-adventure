import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DLQ,
  MAIN,
  expectRejectedWith,
  loadWorker,
  record,
  settle,
  spyConsole,
} from "../helpers/worker.helpers.js";
import {
  ENV_E,
  ENV_P,
  ENV_W,
  ENV_X,
  GEN_ARN,
  GEN_ARN_PROD,
  isDeadLetterCall,
  resetWorkerFakes,
  setPreviewEnv,
} from "../helpers/worker-preview.helpers.js";
import type { WorkerFakes } from "../helpers/worker-preview.helpers.js";

/**
 * Function 15: Sort the event, cases new or changed at f780e6b (SE-16 to SE-26, Build rows only).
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

const J101 = "50000000-0000-4000-8000-000000000101";

let fakes: WorkerFakes;

beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  fakes = resetWorkerFakes();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("Sort the event (f780e6b)", () => {
  it("SE-16 sends a main-queue message on the dev preview to Claim the job", async () => {
    // Arrange
    setPreviewEnv(ENV_P);
    spyConsole();
    const event = {
      Records: [
        record(GEN_ARN, {
          messageId: "m-0101",
          body: JSON.stringify({ schema_version: 1, job_id: J101 }),
        }),
      ],
    };
    const { call } = await loadWorker();

    // Act
    const outcome = await settle(call(event));

    // Assert
    expect(outcome).toEqual({ kind: "resolved", value: { status: "skipped" } });
    expect(fakes.deployedPool).toHaveBeenCalledTimes(1);
    expect(fakes.createPool).not.toHaveBeenCalled();
  });

  it("SE-17 consumes the main queue with the local pool when the local worker switch is on", async () => {
    // Arrange
    setPreviewEnv(ENV_W);
    spyConsole();
    const { call } = await loadWorker();

    // Act
    const outcome = await settle(call(MAIN()));

    // Assert
    expect(outcome).toEqual({ kind: "resolved", value: { status: "skipped" } });
    expect(fakes.createPool).toHaveBeenCalledTimes(1);
    expect(fakes.deployedPool).not.toHaveBeenCalled();
    expect(fakes.runtimeParameter).not.toHaveBeenCalled();
  });

  it("SE-18 ignores the local worker switch inside a Lambda and refuses the job message", async () => {
    // Arrange
    setPreviewEnv({ ...ENV_E, LOCAL_MOCK_WORKER_ENABLED: "true" });
    spyConsole();
    const { call } = await loadWorker();

    // Act
    const outcome = await settle(call(MAIN()));

    // Assert
    expectRejectedWith(outcome, "Generation handling is disabled");
    expect(fakes.createPool).not.toHaveBeenCalled();
    expect(fakes.deployedPool).not.toHaveBeenCalled();
    expect(fakes.processMockGeneration).not.toHaveBeenCalled();
  });

  it("SE-19 switches the dev preview off when LOCAL_PHASE2 is true", async () => {
    // Arrange
    setPreviewEnv({ ...ENV_P, LOCAL_PHASE2: "true" });
    spyConsole();
    const { call } = await loadWorker();

    // Act
    const outcome = await settle(call(MAIN()));

    // Assert
    expectRejectedWith(outcome, "Generation handling is disabled");
    expect(fakes.deployedPool).not.toHaveBeenCalled();
  });

  it("SE-22 never consumes on a prod stack, even with the preview flag forced on", async () => {
    // Arrange
    setPreviewEnv(ENV_X);
    spyConsole();
    const mainX = { Records: [record(GEN_ARN_PROD)] };
    const { call } = await loadWorker();

    // Act
    const outcome = await settle(call(mainX));

    // Assert
    expectRejectedWith(outcome, "Generation handling is disabled");
    expect(fakes.deployedPool).not.toHaveBeenCalled();
    expect(fakes.runtimeParameter).not.toHaveBeenCalled();
    expect(fakes.createPool).not.toHaveBeenCalled();
  });

  it("SE-23 sends a dead letter on the dev preview to Look at the job", async () => {
    // Arrange
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(1796817600000);
    setPreviewEnv(ENV_P);
    const spies = spyConsole();
    const { call } = await loadWorker();

    // Act
    const outcome = await settle(call(DLQ()));

    // Assert
    expect(outcome).toEqual({ kind: "resolved", value: { status: "MISSING" } });
    const deadLetterCalls = fakes.poolD.calls.filter(isDeadLetterCall);
    expect(deadLetterCalls).toHaveLength(1);
    const metrics = spies
      .lines()
      .filter((l) => l && typeof l === "object" && "_aws" in l);
    expect(metrics).toHaveLength(1);
    expect(metrics[0]).toMatchObject({
      JobDeadLettered: 1,
      DlqHandlerErrors: 0,
    });
  });
});
