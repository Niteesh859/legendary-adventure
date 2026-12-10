import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAIN,
  errorMessage,
  expectRejectedWith,
  loadWorker,
  record,
  settle,
  spyConsole,
} from "../helpers/worker.helpers.js";
import {
  ENV_E,
  GEN_ARN,
  resetWorkerFakes,
  setPreviewEnv,
} from "../helpers/worker-preview.helpers.js";
import type { WorkerFakes } from "../helpers/worker-preview.helpers.js";

/**
 * Function 16: Refuse the job message, cases new or changed at f780e6b (RJ-03, RJ-08 to RJ-10, Build rows only).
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

let fakes: WorkerFakes;

beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  fakes = resetWorkerFakes();
});

describe("Refuse the job message (f780e6b)", () => {
  it("RJ-03 refuses a bad body with the same error, not Invalid generation message", async () => {
    // Arrange
    setPreviewEnv(ENV_E);
    spyConsole();
    const event = { Records: [record(GEN_ARN, { body: "not json" })] };
    const { call } = await loadWorker();

    // Act
    const outcome = await settle(call(event));

    // Assert
    expectRejectedWith(outcome, "Generation handling is disabled");
    expect(errorMessage(outcome)).not.toBe("Invalid generation message");
    expect(
      outcome.kind === "rejected" && outcome.error instanceof SyntaxError,
    ).toBe(false);
  });

  it("RJ-08 touches nothing of the dev preview", async () => {
    // Arrange
    setPreviewEnv(ENV_E);
    spyConsole();
    const { call } = await loadWorker();

    // Act
    const outcome = await settle(call(MAIN()));

    // Assert
    expectRejectedWith(outcome, "Generation handling is disabled");
    expect(fakes.deployedPool).not.toHaveBeenCalled();
    expect(fakes.runtimeParameter).not.toHaveBeenCalled();
    expect(fakes.previewGemini).not.toHaveBeenCalled();
    expect(fakes.processMockGeneration).not.toHaveBeenCalled();
    expect(fakes.sendDeployedGeneration).not.toHaveBeenCalled();
    expect(fakes.deployedOutputStore).not.toHaveBeenCalled();
  });
});
