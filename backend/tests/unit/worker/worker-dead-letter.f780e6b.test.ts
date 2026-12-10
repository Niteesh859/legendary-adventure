import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DLQ,
  JOB_7,
  expectRejectedWith,
  loadWorker,
  settle,
  spyConsole,
} from "../helpers/worker.helpers.js";
import {
  ENV_E,
  ENV_P,
  ENV_W,
  deadLetterMetric,
  isDeadLetterCall,
  resetWorkerFakes,
  setPreviewEnv,
} from "../helpers/worker-preview.helpers.js";
import type { WorkerFakes } from "../helpers/worker-preview.helpers.js";

/**
 * Function 17: Count the dead letter, cases new or changed at f780e6b (DL-11 to DL-16, Build rows only).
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

const NOW = 1796817600000; // 2026-12-09 12:00:00 UTC

let fakes: WorkerFakes;

beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  fakes = resetWorkerFakes();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

const metricLines = (spies: ReturnType<typeof spyConsole>) =>
  spies.lines().filter((l) => l && typeof l === "object" && "_aws" in l);

describe("Count the dead letter (f780e6b)", () => {
  it("DL-11 hands over to Look at the job when handling is on in the dev preview", async () => {
    // Arrange
    setPreviewEnv(ENV_P);
    const spies = spyConsole();
    const { call } = await loadWorker();

    // Act
    const outcome = await settle(call(DLQ()));

    // Assert
    expect(outcome).toEqual({ kind: "resolved", value: { status: "MISSING" } });
    expect(fakes.deployedPool).toHaveBeenCalledTimes(1);
    const deadLetterCalls = fakes.poolD.calls.filter(isDeadLetterCall);
    expect(deadLetterCalls).toHaveLength(1);
    expect(deadLetterCalls[0].values ?? []).toContain(JOB_7);
    const metrics = metricLines(spies);
    expect(metrics).toHaveLength(1);
    expect(metrics[0]).toEqual(deadLetterMetric("dev", 0));
  });

  it("DL-12 hands over to Look at the job locally with the worker switch, through the local pool", async () => {
    // Arrange
    setPreviewEnv(ENV_W);
    const spies = spyConsole();
    const { call } = await loadWorker();

    // Act
    const outcome = await settle(call(DLQ()));

    // Assert
    expect(outcome).toEqual({ kind: "resolved", value: { status: "MISSING" } });
    expect(fakes.createPool).toHaveBeenCalledTimes(1);
    expect(fakes.deployedPool).not.toHaveBeenCalled();
    expect(fakes.runtimeParameter).not.toHaveBeenCalled();
    const deadLetterCalls = fakes.pool1.calls.filter(isDeadLetterCall);
    expect(deadLetterCalls).toHaveLength(1);
    expect(deadLetterCalls[0].values ?? []).toContain(JOB_7);
    const metrics = metricLines(spies);
    expect(metrics).toHaveLength(1);
    expect(metrics[0]).toEqual(deadLetterMetric("dev", 0));
  });

  it("DL-13 ignores the local worker switch inside a Lambda without the preview", async () => {
    // Arrange
    setPreviewEnv({ ...ENV_E, LOCAL_MOCK_WORKER_ENABLED: "true" });
    const spies = spyConsole();
    const { call } = await loadWorker();

    // Act
    const outcome = await settle(call(DLQ()));

    // Assert
    expect(spies.log).toHaveBeenCalledTimes(1);
    const args = spies.log.mock.calls[0];
    expect(args).toHaveLength(1);
    expect(typeof args[0]).toBe("string");
    expect(args[0] as string).not.toMatch(/\n/);
    expect(JSON.parse(args[0] as string)).toEqual(deadLetterMetric("dev", 1));
    expectRejectedWith(outcome, "Dead-letter handling is disabled");
    expect(fakes.createPool).not.toHaveBeenCalled();
    expect(fakes.deployedPool).not.toHaveBeenCalled();
    expect(fakes.pool1.calls.filter(isDeadLetterCall)).toHaveLength(0);
    expect(fakes.poolD.calls.filter(isDeadLetterCall)).toHaveLength(0);
  });
});
