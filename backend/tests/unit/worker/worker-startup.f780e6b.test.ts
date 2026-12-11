import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DLQ_ARN,
  GEN_ARN,
  SCHED,
  expectRejectedWith,
  loadWorker,
  settle,
  spyConsole,
} from "../helpers/worker.helpers.js";
import {
  COUNTS0,
  STEP_NAMES,
  resetWorkerFakes,
  setPreviewEnv,
  stepAnswer,
} from "../helpers/worker-preview.helpers.js";
import type {
  PreviewEnv,
  WorkerFakes,
} from "../helpers/worker-preview.helpers.js";

/**
 * Function 22: Startup (Worker), cases new or changed at f780e6b
 * (WS-01, 02, 04, 06, 08, 12 and WS-14 to WS-23, Build rows only).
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

vi.mock("@aws-sdk/client-ssm", async (io) =>
  (await import("../helpers/worker-preview.helpers.js")).mockClientSsm(io),
);
vi.mock("@aws-sdk/client-sqs", async (io) =>
  (await import("../helpers/worker-preview.helpers.js")).mockClientSqs(io),
);

const JOB_L = "50000000-0000-4000-8000-000000000101";
const DB_URL = "postgres://worker:secret@db.example.test:5432/film_assets";
const QURL =
  "https://sqs.ap-southeast-2.amazonaws.com/111111111111/film-assets-dev-generation";
const RUNTIME_MODULE = "../../../src/integrations/aws/runtime-settings.js";
const QUEUE_MODULE = "../../../src/integrations/aws/local-generation-queue.js";

/** Env L: local stack with sending on. */
const ENV_L: PreviewEnv = {
  APP_ENV: "dev",
  PROVIDER_MODE: "mock",
  LIVE_GENERATION_ENABLED: "false",
  LOCAL_DISPATCH_MAINTENANCE: "true",
  LOCAL_DISPATCH_ENABLED: "true",
  SQS_GENERATION_ARN: GEN_ARN,
  SQS_DLQ_ARN: DLQ_ARN,
};
/** Env P: the dev preview. */
const ENV_P: PreviewEnv = {
  APP_ENV: "dev",
  AWS_LAMBDA_FUNCTION_NAME: "film-assets-dev-worker",
  SSM_PARAMETER_PREFIX: "/film-assets/dev",
  PHASE4_DEV_PREVIEW: "true",
  PROVIDER_MODE: "mock",
  LIVE_GENERATION_ENABLED: "false",
  SQS_QUEUE_URL: QURL,
  S3_BUCKET_NAME: "film-assets-dev-test-bucket",
};

let fakes: WorkerFakes;

beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  fakes = resetWorkerFakes();
  // createPool hands out a new object on each call: POOL1, then POOL2. Its
  // query answers no rows, for the dialogue token-count prune in maintenance.
  let n = 0;
  fakes.createPool.mockImplementation(() => ({
    name: `POOL${++n}`,
    query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
  }));
  // The repair fake sends JOB_L once and swallows a rejection, as the real repair counts it deferred.
  stepAnswer(
    "repairAcceptedJobs",
    async (_pool: unknown, send?: (jobId: string) => Promise<unknown>) => {
      try {
        await send?.(JOB_L);
      } catch {
        /* counted deferred */
      }
      return { ...COUNTS0 };
    },
  );
});

const ssmParam = (value: string) => ({ Parameter: { Value: value } });

/** Local queue URL the emulator answers to GetQueueUrl. */
const LOCAL_QURL = "https://127.0.0.1:9297/000000000000/film-local-generation";

/**
 * The queue opener is localSqs, which reads the emulator key and certificate
 * files before building the SQS client. Those reads are faked here; a key
 * read counts as one opener call. `failFirst` makes the first key read throw.
 */
function fakeEmulatorFiles(failFirst?: Error) {
  let keyReads = 0;
  const readFile = vi.fn(async (path: unknown) => {
    const file = String(path);
    if (file.endsWith("emulator_credentials")) {
      keyReads++;
      if (failFirst && keyReads === 1) throw failFirst;
      return "aws_access_key_id = LOCALUNITKEY01\naws_secret_access_key = local-unit-secret\n";
    }
    if (file.endsWith("ca.pem")) return "LOCAL UNIT CA";
    throw new Error(`unexpected read of ${file}`);
  });
  vi.doMock("node:fs/promises", async (io) => ({
    ...(await io<object>()),
    readFile,
  }));
  return { readFile, openerCalls: () => keyReads };
}

/** The real local-generation-queue module, with the faked files and SQS client. */
async function realQueueModule() {
  vi.resetModules();
  fakes.sqsSend.mockImplementation(async (command: unknown) =>
    (command as object).constructor.name === "GetQueueUrlCommand"
      ? { QueueUrl: LOCAL_QURL }
      : { MessageId: "m-0101" },
  );
  return vi.importActual<
    typeof import("../../../src/integrations/aws/local-generation-queue.js")
  >(QUEUE_MODULE);
}

type SqsCommand = {
  constructor: { name: string };
  input: { MessageBody?: string };
};
/** Job ids of the SendMessage commands the fake SQS client recorded, in order. */
const sentJobs = () =>
  fakes.sqsSend.mock.calls
    .map(([command]) => command as SqsCommand)
    .filter((command) => command.constructor.name === "SendMessageCommand")
    .map((command) => JSON.parse(command.input.MessageBody ?? "{}").job_id);

afterEach(() => {
  vi.doUnmock("node:fs/promises");
});

describe("Startup (Worker) (f780e6b)", () => {
  it("WS-01 opens nothing when the module loads", async () => {
    // Arrange
    setPreviewEnv(ENV_L);
    const spies = spyConsole();

    // Act
    await loadWorker();

    // Assert
    for (const name of [
      "createPool",
      "localSqs",
      "deployedPool",
      "runtimeParameter",
      "localOutputStore",
      "deployedOutputStore",
    ] as const)
      expect(fakes[name], name).not.toHaveBeenCalled();
    expect(spies.totalCalls()).toBe(0);
  });

  it("WS-02 creates one local pool with the fixed settings on the first local run", async () => {
    // Arrange
    setPreviewEnv(ENV_L);
    spyConsole();
    const { call } = await loadWorker();

    // Act
    await settle(call(SCHED));

    // Assert
    expect(fakes.createPool).toHaveBeenCalledTimes(1);
    const firstStep = Math.min(
      ...STEP_NAMES.flatMap((name) => fakes[name].mock.invocationCallOrder),
    );
    expect(fakes.createPool.mock.invocationCallOrder[0]).toBeLessThan(
      firstStep,
    );
    const [address, exitOnIdle] = fakes.createPool.mock.calls[0];
    const url = new URL(String(address));
    expect(url.hostname).toBe("127.0.0.1");
    expect(url.port).toBe("55433");
    expect(url.pathname).toBe("/film_local");
    expect(url.username).toBe("film_runtime");
    expect(exitOnIdle).toBe(true);
    const POOL1 = fakes.createPool.mock.results[0].value;
    for (const name of STEP_NAMES) {
      expect(fakes[name], name).toHaveBeenCalled();
      expect(fakes[name].mock.calls[0][0], name).toBe(POOL1);
    }
  });

  it("WS-04 reuses the local pool on a later run in the same process", async () => {
    // Arrange
    setPreviewEnv(ENV_L);
    spyConsole();
    const { call } = await loadWorker();

    // Act
    const first = await settle(call(SCHED));
    const second = await settle(call(SCHED));

    // Assert
    expect(fakes.createPool).toHaveBeenCalledTimes(1);
    const POOL1 = fakes.createPool.mock.results[0].value;
    expect(fakes.repairAcceptedJobs).toHaveBeenCalledTimes(2);
    expect(fakes.repairAcceptedJobs.mock.calls[0][0]).toBe(POOL1);
    expect(fakes.repairAcceptedJobs.mock.calls[1][0]).toBe(POOL1);
    for (const outcome of [first, second])
      expect(outcome).toMatchObject({
        kind: "resolved",
        value: { status: "dispatch_maintenance" },
      });
  });

  // WS-06 and WS-08: the lazy opening and the retry live in
  // local-generation-queue.ts, so (as the spec allows) they run against that
  // module with its SQS client and file reads faked.
  it("WS-06 opens the queue client on the first send", async () => {
    // Arrange
    const files = fakeEmulatorFiles();
    const { localGenerationSender } = await realQueueModule();
    const send = localGenerationSender("host");

    // Act
    const outcome = await settle(send(JOB_L));

    // Assert
    expect(outcome.kind).toBe("resolved");
    expect(files.openerCalls()).toBe(1);
    expect(fakes.sqsOptions).toHaveLength(1);
    expect(sentJobs()).toEqual([JOB_L]);
    const openedAt = Math.min(...files.readFile.mock.invocationCallOrder);
    const sendIndex = fakes.sqsSend.mock.calls.findIndex(
      ([command]) =>
        (command as SqsCommand).constructor.name === "SendMessageCommand",
    );
    expect(openedAt).toBeLessThan(
      fakes.sqsSend.mock.invocationCallOrder[sendIndex],
    );
  });

  it("WS-08 forgets a failed client opening so the next send tries again", async () => {
    // Arrange
    const files = fakeEmulatorFiles(new Error("emulator down"));
    const { localGenerationSender } = await realQueueModule();
    const send = localGenerationSender("host");

    // Act
    const run1 = await settle(send(JOB_L));
    const afterRun1 = { opener: files.openerCalls(), jobs: sentJobs() };
    const run2 = await settle(send(JOB_L));

    // Assert
    expect(run1.kind).toBe("rejected");
    expect(afterRun1).toEqual({ opener: 1, jobs: [] });
    expect(run2.kind).toBe("resolved");
    expect(files.openerCalls()).toBe(2);
    expect(sentJobs()).toEqual([JOB_L]);
  });

  it("WS-14 reads the dev-preview database address from SSM once and keeps the pool", async () => {
    // Arrange
    setPreviewEnv(ENV_P);
    fakes.ssmSend.mockImplementation(async () => ssmParam(DB_URL));
    vi.resetModules();
    const { deployedPool } =
      await vi.importActual<
        typeof import("../../../src/integrations/aws/runtime-settings.js")
      >(RUNTIME_MODULE);

    // Act
    const first = await deployedPool();
    const second = await deployedPool();

    // Assert
    expect(fakes.ssmSend).toHaveBeenCalledTimes(1);
    expect(
      (fakes.ssmSend.mock.calls[0][0] as { input: unknown }).input,
    ).toEqual({
      Name: "/film-assets/dev/secrets/database-url",
      WithDecryption: true,
    });
    expect(fakes.createPool).toHaveBeenCalledTimes(1);
    expect(fakes.createPool.mock.calls[0][0]).toBe(DB_URL);
    const POOL1 = fakes.createPool.mock.results[0].value;
    expect(first).toBe(POOL1);
    expect(second).toBe(POOL1);
  });

  it("WS-15 forgets an empty dev-preview database address", async () => {
    // Arrange
    setPreviewEnv(ENV_P);
    fakes.ssmSend
      .mockImplementationOnce(async () => ssmParam(""))
      .mockImplementationOnce(async () => ssmParam(DB_URL));
    vi.resetModules();
    const { deployedPool } =
      await vi.importActual<
        typeof import("../../../src/integrations/aws/runtime-settings.js")
      >(RUNTIME_MODULE);

    // Act
    const first = await settle(deployedPool());
    const createPoolAfterFirst = fakes.createPool.mock.calls.length;
    const second = await settle(deployedPool());

    // Assert
    if (first.kind === "resolved") expect(first.value).toBeFalsy();
    else expectRejectedWith(first, "Worker database unavailable");
    expect(createPoolAfterFirst).toBe(0);
    expect(fakes.ssmSend).toHaveBeenCalledTimes(2);
    expect(fakes.createPool).toHaveBeenCalledTimes(1);
    expect(fakes.createPool.mock.calls[0][0]).toBe(DB_URL);
    expect(second.kind).toBe("resolved");
  });

  it("WS-18 uses the AWS resources, not the local ones, in a dev-preview run", async () => {
    // Arrange
    setPreviewEnv(ENV_P);
    spyConsole();
    const { call } = await loadWorker();
    await settle(call(SCHED));
    const openStore = fakes.recoverMockOutputs.mock.calls[0]?.[1] as
      | (() => unknown)
      | undefined;
    const deployedBefore = fakes.deployedOutputStore.mock.calls.length;

    // Act
    await openStore?.();

    // Assert
    expect(fakes.deployedPool).toHaveBeenCalledTimes(1);
    for (const name of STEP_NAMES)
      expect(fakes[name].mock.calls[0]?.[0], name).toBe(fakes.poolD.pool);
    expect(fakes.createPool).not.toHaveBeenCalled();
    expect(fakes.localSqs).not.toHaveBeenCalled();
    expect(typeof openStore).toBe("function");
    expect(fakes.deployedOutputStore.mock.calls.length).toBeGreaterThan(
      deployedBefore,
    );
    expect(fakes.localOutputStore).not.toHaveBeenCalled();
  });

  it("WS-20 refuses a dev-preview send without a queue address", async () => {
    // Arrange
    setPreviewEnv({ ...ENV_P, SQS_QUEUE_URL: undefined });
    vi.resetModules();
    const { sendDeployedGeneration } =
      await vi.importActual<
        typeof import("../../../src/integrations/aws/local-generation-queue.js")
      >(QUEUE_MODULE);

    // Act
    const outcome = await settle(sendDeployedGeneration(JOB_L));

    // Assert
    expectRejectedWith(outcome, "Generation queue unavailable");
    expect(fakes.sqsSend).not.toHaveBeenCalled();
  });
});
