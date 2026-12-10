import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  DLQ_ARN,
  GEN_ARN,
  J,
  SCHED,
  ZERO_COUNTS,
  loadWorker,
  setEnv,
  settle,
  spyConsole,
  type WorkerEnv,
} from "../helpers/worker.helpers.js";

// Reset spies and stubbed env before each test (the unit-test package ran
// with restoreMocks and unstubEnvs switched on).
beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

// Function 22: Startup (Worker) — localPool and localSend in worker.handler.ts.
// Spec-permitted alternate form (Setup): "If the lazy opening or the retry after failure lives inside
// local-generation-queue.ts rather than the handler file, write WS-05 to WS-08 against that module instead, with
// its SQS client and file reads faked, keeping the same inputs and expectations." Also: "If the handler calls a
// different export at load that opens nothing, that call is allowed."
// createPool and repairAcceptedJobs are faked. The lazy opening of the queue client and its retry after a
// failure live in local-generation-queue.ts (localGenerationSender → localSqs), so that module stays real and
// its SQS client and emulator key-file reads are faked. "Queue opener called" = localSqs reading the
// emulator credentials file; "sender records JOB_L" = a SendMessage whose body holds job_id JOB_L.
const h = vi.hoisted(() => ({
  pools: [] as { name: string }[],
  createPool: vi.fn(),
  repairAcceptedJobs: vi.fn(),
  repairArgs: [] as { pool: unknown; send: unknown }[],
  sendOutcomes: [] as { ok: boolean; error?: unknown }[],
  sendJob: true,
  sqsConfigs: [] as unknown[],
  sqsSend: vi.fn(),
  readFile: vi.fn(),
}));
vi.mock("../../../src/database/client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/database/client.js")>()),
  createPool: h.createPool,
}));
vi.mock("../../../src/modules/jobs/dispatch.js", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../../../src/modules/jobs/dispatch.js")
  >()),
  repairAcceptedJobs: h.repairAcceptedJobs,
}));
vi.mock("@aws-sdk/client-sqs", async (importOriginal) => {
  const real = await importOriginal<typeof import("@aws-sdk/client-sqs")>();
  class FakeSQSClient {
    constructor(config: unknown) {
      h.sqsConfigs.push(config);
    }
    send(command: unknown, options?: unknown) {
      return h.sqsSend(command, options);
    }
    destroy() {}
  }
  return { ...real, SQSClient: FakeSQSClient };
});
vi.mock("node:fs/promises", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...real,
    default: { ...real, readFile: h.readFile },
    readFile: h.readFile,
  };
});

const JOB_L = J(1); // 50000000-0000-4000-8000-000000000101
const QUEUE_URL = "https://127.0.0.1:9297/000000000000/film-local-generation";

/** Env L of Startup (Worker). */
const ENV_L: WorkerEnv = {
  APP_ENV: "dev",
  PROVIDER_MODE: "mock",
  LIVE_GENERATION_ENABLED: "false",
  LOCAL_DISPATCH_MAINTENANCE: "true",
  LOCAL_DISPATCH_ENABLED: "true",
  SQS_GENERATION_ARN: GEN_ARN,
  SQS_DLQ_ARN: DLQ_ARN,
};

const cmdName = (cmd: unknown) =>
  (cmd as { constructor: { name: string } }).constructor.name;
const isCredentialsRead = (args: unknown[]) =>
  String(args[0]).endsWith("emulator_credentials");
const openerCalls = () =>
  h.readFile.mock.calls.filter(isCredentialsRead).length;
/** Job ids the sender put on the queue, in order. */
const recordedJobs = () =>
  h.sqsSend.mock.calls
    .filter((args) => cmdName(args[0]) === "SendMessageCommand")
    .map(
      (args) =>
        JSON.parse(
          (args[0] as { input: { MessageBody: string } }).input.MessageBody,
        ).job_id,
    );

let con: ReturnType<typeof spyConsole>;
beforeEach(() => {
  h.pools.length = 0;
  h.repairArgs.length = 0;
  h.sendOutcomes.length = 0;
  h.sendJob = true;
  h.sqsConfigs.length = 0;
  h.createPool.mockReset().mockImplementation(() => {
    const pool = { name: `POOL${h.pools.length + 1}` };
    h.pools.push(pool);
    return pool;
  });
  h.repairAcceptedJobs
    .mockReset()
    .mockImplementation(
      async (
        pool: unknown,
        send: ((id: string) => Promise<void>) | undefined,
      ) => {
        h.repairArgs.push({ pool, send });
        if (h.sendJob && send) {
          try {
            await send(JOB_L);
            h.sendOutcomes.push({ ok: true });
          } catch (error) {
            h.sendOutcomes.push({ ok: false, error }); // counted deferred by the real repair
          }
        }
        return { ...ZERO_COUNTS };
      },
    );
  h.sqsSend
    .mockReset()
    .mockImplementation(async (cmd: unknown) =>
      cmdName(cmd) === "GetQueueUrlCommand"
        ? { QueueUrl: QUEUE_URL }
        : { MessageId: "m-0101" },
    );
  h.readFile.mockReset().mockImplementation(async (path: unknown) => {
    const p = String(path);
    if (p.endsWith("emulator_credentials"))
      return "[default]\naws_access_key_id = AKIDLOCALTEST\naws_secret_access_key = localtestsecret\n";
    if (p.endsWith("ca.pem")) return Buffer.from("fake-ca");
    throw Object.assign(new Error(`ENOENT: ${p}`), { code: "ENOENT" });
  });
  con = spyConsole();
});
afterEach(() => {
  vi.unstubAllEnvs();
});

/**
 * Reads the pool settings out of the arguments handed to createPool. The address may be a connection string
 * (spec: "A connection string postgres://film_runtime@127.0.0.1:55433/film_local is accepted for the address part")
 * or host/port/database/user fields; the limits are read from the option names the spec gives for node-postgres.
 */
function poolSettingsFrom(args: unknown[]) {
  const objects = args.filter(
    (a): a is Record<string, unknown> => !!a && typeof a === "object",
  );
  const opts: Record<string, unknown> = Object.assign({}, ...objects);
  const conn =
    typeof args[0] === "string"
      ? args[0]
      : typeof opts.connectionString === "string"
        ? opts.connectionString
        : undefined;
  const url = conn ? new URL(conn) : undefined;
  return {
    host: url ? url.hostname : opts.host,
    port: url
      ? Number(url.port)
      : opts.port === undefined
        ? undefined
        : Number(opts.port),
    database: url ? url.pathname.replace(/^\//, "") : opts.database,
    user: url ? decodeURIComponent(url.username) : opts.user,
    max: opts.max,
    connectionTimeoutMillis: opts.connectionTimeoutMillis,
    statement_timeout: opts.statement_timeout,
  };
}

const MAINTENANCE_ZERO = { status: "dispatch_maintenance", ...ZERO_COUNTS };

test("WS-01 opens nothing when the module is loaded", async () => {
  // Arrange
  setEnv(ENV_L);
  // Act
  await loadWorker();
  // Assert
  expect(h.createPool).not.toHaveBeenCalled();
  expect(openerCalls()).toBe(0);
  expect(h.readFile).not.toHaveBeenCalled();
  expect(h.sqsConfigs).toHaveLength(0);
  expect(con.totalCalls()).toBe(0);
});

test("WS-02 creates one pool with the fixed settings on the first local run", async () => {
  // Arrange
  setEnv(ENV_L);
  const { call } = await loadWorker();
  // Act
  const outcome = await settle(call({ ...SCHED }));
  // Assert
  expect(outcome).toEqual({ kind: "resolved", value: MAINTENANCE_ZERO });
  expect(h.createPool).toHaveBeenCalledTimes(1);
  expect(h.createPool.mock.invocationCallOrder[0]).toBeLessThan(
    h.repairAcceptedJobs.mock.invocationCallOrder[0],
  );
  expect(h.repairArgs[0].pool).toBe(h.pools[0]);
  // "its argument matches the pool settings of the baseline": host 127.0.0.1, port 55433, database film_local,
  // user film_runtime, max: 4, connectionTimeoutMillis: 3000, statement_timeout: 5000. The spec accepts the
  // connection string postgres://film_runtime@127.0.0.1:55433/film_local for the address part only; the limits
  // must be in what the handler hands to createPool (the spec: "the tests check how and how often the handler
  // file calls them").
  expect(poolSettingsFrom(h.createPool.mock.calls[0])).toEqual({
    host: "127.0.0.1",
    port: 55433,
    database: "film_local",
    user: "film_runtime",
    max: 4,
    connectionTimeoutMillis: 3000,
    statement_timeout: 5000,
  });
});

test("WS-04 reuses the pool on a later run in the same process", async () => {
  // Arrange
  setEnv(ENV_L);
  const { call } = await loadWorker();
  // Act
  const first = await settle(call({ ...SCHED }));
  const second = await settle(call({ ...SCHED }));
  // Assert
  expect(h.createPool).toHaveBeenCalledTimes(1);
  expect(h.repairArgs).toHaveLength(2);
  expect(h.repairArgs[0].pool).toBe(h.pools[0]);
  expect(h.repairArgs[1].pool).toBe(h.pools[0]);
  expect(first).toEqual({ kind: "resolved", value: MAINTENANCE_ZERO });
  expect(second).toEqual({ kind: "resolved", value: MAINTENANCE_ZERO });
});

test("WS-06 opens the queue client on the first send", async () => {
  // Arrange
  setEnv(ENV_L);
  const { call } = await loadWorker();
  // Act
  const outcome = await settle(call({ ...SCHED }));
  // Assert
  expect(outcome).toEqual({ kind: "resolved", value: MAINTENANCE_ZERO });
  expect(openerCalls()).toBe(1);
  expect(h.sqsConfigs).toHaveLength(1);
  const openedAt =
    h.readFile.mock.invocationCallOrder[
      h.readFile.mock.calls.findIndex(isCredentialsRead)
    ];
  const sendAt =
    h.sqsSend.mock.invocationCallOrder[
      h.sqsSend.mock.calls.findIndex(
        (a) => cmdName(a[0]) === "SendMessageCommand",
      )
    ];
  expect(openedAt).toBeLessThan(sendAt);
  expect(recordedJobs()).toEqual([JOB_L]);
  expect(h.sendOutcomes).toEqual([{ ok: true }]);
});

test("WS-08 forgets a failed client opening so the next send tries again", async () => {
  // Arrange
  setEnv(ENV_L);
  const workingReadFile = h.readFile.getMockImplementation()!;
  let credentialReads = 0;
  h.readFile.mockImplementation(async (path: unknown, ...rest: unknown[]) => {
    if (
      String(path).endsWith("emulator_credentials") &&
      ++credentialReads === 1
    )
      throw new Error("emulator down");
    return workingReadFile(path, ...rest);
  });
  const { call } = await loadWorker();
  // Act
  const run1 = await settle(call({ ...SCHED }));
  const afterRun1 = {
    opener: openerCalls(),
    jobs: recordedJobs(),
    outcomes: [...h.sendOutcomes],
  };
  const run2 = await settle(call({ ...SCHED }));
  // Assert
  expect(afterRun1.outcomes).toHaveLength(1);
  expect(afterRun1.outcomes[0].ok).toBe(false);
  expect(afterRun1.jobs).toEqual([]);
  expect(afterRun1.opener).toBe(1);
  expect(openerCalls()).toBe(2);
  expect(recordedJobs()).toEqual([JOB_L]);
  expect(h.sendOutcomes[1]).toEqual({ ok: true });
  expect(run1).toEqual({ kind: "resolved", value: MAINTENANCE_ZERO });
  expect(run2).toEqual({ kind: "resolved", value: MAINTENANCE_ZERO });
});
