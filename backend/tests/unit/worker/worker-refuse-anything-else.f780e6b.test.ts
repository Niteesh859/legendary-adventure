import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAIN,
  expectRejectedWith,
  loadWorker,
  settle,
  spyConsole,
} from "../helpers/worker.helpers.js";
import {
  ENV_P,
  resetWorkerFakes,
  setPreviewEnv,
} from "../helpers/worker-preview.helpers.js";
import type { WorkerFakes } from "../helpers/worker-preview.helpers.js";

/**
 * Function 21: Refuse anything else, cases new or changed at f780e6b (RA-13 to RA-16, Build rows only).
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

const OTHER_ARN =
  "arn:aws:sqs:ap-southeast-2:111111111111:film-assets-dev-other";

let fakes: WorkerFakes;

beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  fakes = resetWorkerFakes();
});

describe("Refuse anything else (f780e6b)", () => {
  it("RA-13 does not widen the queue test on the dev preview", async () => {
    // Arrange
    setPreviewEnv(ENV_P);
    const spies = spyConsole();
    const event = MAIN();
    event.Records[0].eventSourceARN = OTHER_ARN;
    const { call } = await loadWorker();

    // Act
    const outcome = await settle(call(event));

    // Assert
    expectRejectedWith(outcome, "Unsupported worker event");
    expect(spies.totalCalls()).toBe(0);
    expect(
      spies.lines().some((l) => l && typeof l === "object" && "_aws" in l),
    ).toBe(false);
    for (const name of [
      "createPool",
      "deployedPool",
      "runtimeParameter",
      "localSqs",
      "repairAcceptedJobs",
      "processMockGeneration",
      "recoverMockOutputs",
      "recoverMockExecutions",
      "purgeWorkspaceStorage",
      "inspectStorageInventory",
      "checkWorkspaceInvariants",
    ] as const)
      expect(fakes[name], name).not.toHaveBeenCalled();
  });
});
