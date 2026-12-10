import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { dispatchAcceptedJob } from "../../../src/modules/jobs/dispatch.js";
import { dispatchSettings } from "../../../src/modules/jobs/dispatch-settings.js";
import { createFakePool, type FakePool } from "../helpers/fake-pool.js";
import {
  J,
  ORG,
  ORG2,
  SCHED,
  errorMessage,
  loadWorker,
  setEnv,
  settle,
  spyConsole,
  type Outcome,
  type WorkerEnv,
} from "../helpers/worker.helpers.js";
import {
  expectValues,
  isClaim,
  isExpire,
  isExpiryScan,
  isMarker,
  isRecord,
  isRepairScan,
  kindOf,
  limitValue,
  makeFakeSender,
  sentJobId,
} from "../helpers/worker-maintenance.helpers.js";

// Reset spies and stubbed env before each test (the unit-test package ran
// with restoreMocks and unstubEnvs switched on).
beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

// Function 20: Resend waiting jobs.
// Real: worker.handler, dispatchSettings, repairAcceptedJobs, dispatchAcceptedJob, and (for RW-40..42) localGenerationSender.
// Fake: createPool (fake pool), the handler's local sender, and below it the SQS client and the emulator key files.
const h = vi.hoisted(() => ({
  db: undefined as unknown as import("../helpers/fake-pool.js").FakePool,
  send: undefined as unknown as (jobId: string) => Promise<unknown>,
  createPool: vi.fn(),
  sqsConfigs: [] as Record<string, unknown>[],
  sqsSend: vi.fn(),
  readFile: vi.fn(),
}));
vi.mock("../../../src/database/client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/database/client.js")>()),
  createPool: h.createPool,
}));
vi.mock(
  "../../../src/integrations/aws/local-generation-queue.js",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("../../../src/integrations/aws/local-generation-queue.js")
    >()),
    localGenerationSender: () => (jobId: string) => h.send(jobId),
  }),
);
vi.mock("@aws-sdk/client-sqs", async (importOriginal) => {
  const real = await importOriginal<typeof import("@aws-sdk/client-sqs")>();
  class FakeSQSClient {
    constructor(config: Record<string, unknown>) {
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

const J1 = J(1);
const J2 = J(2);
const J3 = J(3);
const TICKET = new Date("2026-12-09T12:03:00.000Z");
const TICKET2 = new Date("2026-12-09T12:03:00.200Z");
const TICKET3 = new Date("2026-12-09T12:03:00.300Z");
const MSG1 =
  '{"schema_version":1,"job_id":"50000000-0000-4000-8000-000000000101"}';
const QUEUE_URL = "https://emulator:9297/000000000000/film-local-generation";

/** V env of Resend waiting jobs. */
const V_ENV: WorkerEnv = {
  APP_ENV: "dev",
  LOCAL_DISPATCH_MAINTENANCE: "true",
  PROVIDER_MODE: "mock",
  LIVE_GENERATION_ENABLED: "false",
  LOCAL_DISPATCH_ENABLED: "true",
  DISPATCH_COOLDOWN_SECONDS: "60",
  DISPATCH_MAINTENANCE_BATCH: "5",
};
const V_EXPECTED = {
  status: "dispatch_maintenance",
  expired: 0,
  sent: 1,
  deferred: 0,
  skipped: 0,
};

let con: ReturnType<typeof spyConsole>;
let sender: ReturnType<typeof makeFakeSender>;

beforeEach(() => {
  vi.useFakeTimers({
    now: new Date("2026-12-09T12:02:00.000Z"),
    toFake: ["Date"],
  });
  // Default answers: expiry scan []; repair scan [J1/ORG]; claim TICKET; record true.
  // Spec-permitted alternate form (Function 20 Setup): "Default answers: expiry scan []; repair scan
  // [{ id: J1, org_id: ORG }]; claim [{ claim_mock_dispatch: TICKET }]; record [{ record_mock_dispatch: true }].
  // ... Match the aliases and forms the code reads."
  // The statements the code sends (observed in the fake pool log) are `SELECT j.id AS job_id, j.org_id ...`
  // and `SELECT claim_mock_dispatch($1,$2,$3)::text AS ticket`, so the spec rows are fed under those aliases
  // and the ticket in text form: { id } → { job_id }; { claim_mock_dispatch: TICKET } → { ticket: TICKET as text }.
  // The values (ids, the TICKET instant, true/false/null) are the spec's. The record's ticket is compared as
  // the same instant: "The ticket counts as sent when the value is the same instant as the one the claim returned."
  h.db = createFakePool()
    .respond(isExpiryScan, [])
    .respond(isRepairScan, [{ job_id: J1, org_id: ORG }])
    .respond(isClaim, [{ ticket: TICKET.toISOString() }])
    .respond(isRecord, [{ record_mock_dispatch: true }])
    .respond(isExpire, [{ released: true }]);
  h.createPool.mockReset().mockImplementation(() => h.db.pool);
  sender = makeFakeSender(() => h.db);
  h.send = sender.send;
  h.sqsConfigs.length = 0;
  h.sqsSend.mockReset();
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
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const logOf = (pred: (c: FakePool["calls"][number]) => boolean) =>
  h.db.calls.filter(pred);
const sentIds = () => sender.send.mock.calls.map((args) => sentJobId(args[0]));
const settingsOutcome = (env: Record<string, string>) => {
  try {
    return { ok: true as const, value: dispatchSettings(env) };
  } catch (error) {
    return { ok: false as const, error: error as Error };
  }
};
const cmdName = (cmd: unknown) =>
  (cmd as { constructor: { name: string } }).constructor.name;
const cmdInput = (cmd: unknown) =>
  (cmd as { input: Record<string, unknown> }).input;

async function realLocalGenerationSender() {
  const real = await vi.importActual<
    typeof import("../../../src/integrations/aws/local-generation-queue.js")
  >("../../../src/integrations/aws/local-generation-queue.js");
  return real.localGenerationSender("host");
}

// ---------- dispatchSettings ----------

test("RW-01 gives the defaults when nothing is set", () => {
  // Arrange
  const env = {};
  // Act
  const result = settingsOutcome(env);
  // Assert
  // Spec: "Switch false, cooldown 60, group size 5" ("map these to the code's field names" covers the
  // field names only). The switch is asserted as the boolean false, not the string "false".
  expect(result).toEqual({
    ok: true,
    value: {
      LOCAL_DISPATCH_ENABLED: false,
      DISPATCH_COOLDOWN_SECONDS: 60,
      DISPATCH_MAINTENANCE_BATCH: 5,
    },
  });
});

test("RW-02 turns the switch on with LOCAL_DISPATCH_ENABLED=true", () => {
  // Arrange
  const env = { LOCAL_DISPATCH_ENABLED: "true" };
  // Act
  const result = settingsOutcome(env);
  // Assert
  // Spec: "Switch true; cooldown 60, group size 5". The switch is asserted as the boolean true, not the string "true".
  expect(result).toEqual({
    ok: true,
    value: {
      LOCAL_DISPATCH_ENABLED: true,
      DISPATCH_COOLDOWN_SECONDS: 60,
      DISPATCH_MAINTENANCE_BATCH: 5,
    },
  });
});

test("RW-06 accepts the cooldown at the lower limit 5", () => {
  // Arrange
  const env = { DISPATCH_COOLDOWN_SECONDS: "5" };
  // Act
  const result = settingsOutcome(env);
  // Assert
  expect(result.ok).toBe(true);
  expect(result.ok && result.value.DISPATCH_COOLDOWN_SECONDS).toBe(5);
});

test("RW-07 throws for a cooldown of 4", () => {
  // Arrange
  const env = { DISPATCH_COOLDOWN_SECONDS: "4" };
  // Act
  const result = settingsOutcome(env);
  // Assert
  expect(result.ok).toBe(false);
  expect(!result.ok && result.error.message).toBe(
    "Invalid dispatch configuration",
  );
});

test("RW-08 accepts the cooldown at the upper limit 900", () => {
  // Arrange
  const env = { DISPATCH_COOLDOWN_SECONDS: "900" };
  // Act
  const result = settingsOutcome(env);
  // Assert
  expect(result.ok).toBe(true);
  expect(result.ok && result.value.DISPATCH_COOLDOWN_SECONDS).toBe(900);
});

test("RW-09 throws for a cooldown of 901", () => {
  // Arrange
  const env = { DISPATCH_COOLDOWN_SECONDS: "901" };
  // Act
  const result = settingsOutcome(env);
  // Assert
  expect(result.ok).toBe(false);
  expect(!result.ok && result.error.message).toBe(
    "Invalid dispatch configuration",
  );
});

test("RW-10 throws for a cooldown that is not a number", () => {
  // Arrange
  const env = { DISPATCH_COOLDOWN_SECONDS: "abc" };
  // Act
  const result = settingsOutcome(env);
  // Assert
  expect(result.ok).toBe(false);
  expect(!result.ok && result.error.message).toBe(
    "Invalid dispatch configuration",
  );
});

test("RW-14 throws for a group size of 0", () => {
  // Arrange
  const env = { DISPATCH_MAINTENANCE_BATCH: "0" };
  // Act
  const result = settingsOutcome(env);
  // Assert
  expect(result.ok).toBe(false);
  expect(!result.ok && result.error.message).toBe(
    "Invalid dispatch configuration",
  );
});

test("RW-16 throws for a group size of 8", () => {
  // Arrange
  const env = { DISPATCH_MAINTENANCE_BATCH: "8" };
  // Act
  const result = settingsOutcome(env);
  // Assert
  expect(result.ok).toBe(false);
  expect(!result.ok && result.error.message).toBe(
    "Invalid dispatch configuration",
  );
});

// ---------- run level (handler with the scheduler event) ----------

test("RW-18 skips repair when the switch is off by default", async () => {
  // Arrange
  setEnv({ ...V_ENV, LOCAL_DISPATCH_ENABLED: undefined });
  const { call } = await loadWorker();
  // Act
  const outcome = await settle(call({ ...SCHED }));
  // Assert
  expect(logOf(isExpiryScan)).toHaveLength(1);
  expect(logOf(isRepairScan)).toHaveLength(0);
  expect(logOf(isClaim)).toHaveLength(0);
  expect(logOf(isRecord)).toHaveLength(0);
  expect(sender.send).not.toHaveBeenCalled();
  expect(outcome).toEqual({
    kind: "resolved",
    value: {
      status: "dispatch_maintenance",
      expired: 0,
      sent: 0,
      deferred: 0,
      skipped: 0,
    },
  });
  expect(con.summaryLines()).toEqual([
    {
      event: "dispatch_maintenance",
      expired: 0,
      sent: 0,
      deferred: 0,
      skipped: 0,
    },
  ]);
});

test("RW-19 claims, sends and records in that order (worked example)", async () => {
  // Arrange
  setEnv(V_ENV);
  const { call } = await loadWorker();
  // Act
  const outcome = await settle(call({ ...SCHED }));
  // Assert
  expect(h.db.calls.map(kindOf)).toEqual([
    "expiry-scan",
    "repair-scan",
    "claim",
    "send",
    "record",
  ]);
  expect(limitValue(logOf(isRepairScan)[0])).toBe(5);
  expectValues(logOf(isClaim)[0], [ORG, J1, 60]);
  expect(sentIds()).toEqual([J1]);
  expectValues(logOf(isRecord)[0], [ORG, J1, TICKET, 60]);
  expect(con.summaryLines()).toEqual([
    {
      event: "dispatch_maintenance",
      expired: 0,
      sent: 1,
      deferred: 0,
      skipped: 0,
    },
  ]);
  expect(outcome).toEqual({ kind: "resolved", value: V_EXPECTED });
});

test("RW-21 handles only the group when more jobs wait than the group size", async () => {
  // Arrange
  setEnv(V_ENV);
  const five = [1, 2, 3, 4, 5].map((n) => ({ job_id: J(n), org_id: ORG }));
  h.db.respond(isRepairScan, five);
  const { call } = await loadWorker();
  // Act
  const outcome = await settle(call({ ...SCHED }));
  // Assert
  expect(limitValue(logOf(isRepairScan)[0])).toBe(5);
  const claims = logOf(isClaim);
  const records = logOf(isRecord);
  expect(claims).toHaveLength(5);
  expect(records).toHaveLength(5);
  [1, 2, 3, 4, 5].forEach((n, i) => {
    expectValues(claims[i], [ORG, J(n), 60]);
    expectValues(records[i], [ORG, J(n), TICKET, 60]);
  });
  expect(sentIds()).toEqual([J(1), J(2), J(3), J(4), J(5)]);
  expect(outcome).toMatchObject({
    kind: "resolved",
    value: { sent: 5, deferred: 0, skipped: 0 },
  });
});

test("RW-27 passes the cooldown setting to both SQL calls", async () => {
  // Arrange
  setEnv({ ...V_ENV, DISPATCH_COOLDOWN_SECONDS: "900" });
  const { call } = await loadWorker();
  // Act
  const outcome = await settle(call({ ...SCHED }));
  // Assert
  expectValues(logOf(isClaim)[0], [ORG, J1, 900]);
  expectValues(logOf(isRecord)[0], [ORG, J1, TICKET, 900]);
  expect(outcome).toEqual({ kind: "resolved", value: V_EXPECTED });
});

test("RW-28 skips the job when the claim returns nothing", async () => {
  // Arrange
  setEnv(V_ENV);
  h.db.respond(isClaim, [{ ticket: null }]);
  const { call } = await loadWorker();
  // Act
  const outcome = await settle(call({ ...SCHED }));
  // Assert
  expect(logOf(isClaim)).toHaveLength(1);
  expect(sender.send).not.toHaveBeenCalled();
  expect(logOf(isRecord)).toHaveLength(0);
  expect(outcome).toMatchObject({
    kind: "resolved",
    value: { sent: 0, deferred: 0, skipped: 1 },
  });
});

test("RW-30 commits the claim and holds no transaction when the message is sent", async () => {
  // Arrange
  setEnv(V_ENV);
  const { call } = await loadWorker();
  // Act
  await settle(call({ ...SCHED }));
  // Assert
  const kinds = h.db.calls.map(kindOf);
  const claimAt = kinds.indexOf("claim");
  const sendAt = kinds.indexOf("send");
  expect(claimAt).toBeGreaterThanOrEqual(0);
  expect(sendAt).toBeGreaterThan(claimAt);
  const commitAfterClaim = h.db.calls.findIndex(
    (c, i) => i > claimAt && /^\s*commit/i.test(c.text ?? ""),
  );
  if (commitAfterClaim >= 0) expect(commitAfterClaim).toBeLessThan(sendAt);
  expect(sender.snapshots).toEqual([
    { openTransactions: 0, unreleasedClients: 0 },
  ]);
});

test("RW-31 sends nothing for a job whose claim raises, and fails the run", async () => {
  // Arrange
  setEnv(V_ENV);
  h.db.respond(isClaim, new Error("claim-boom"));
  const { call } = await loadWorker();
  // Act
  const outcome = await settle(call({ ...SCHED }));
  // Assert
  expect(sender.send).not.toHaveBeenCalled();
  expect(logOf(isRecord)).toHaveLength(0);
  expect(outcome.kind).toBe("rejected");
  expect(errorMessage(outcome)).toBe(
    "Dispatch maintenance database operation failed",
  );
  expect(con.summaryLines()).toHaveLength(0);
});

test("RW-33 counts a failed send as deferred and writes nothing more", async () => {
  // Arrange
  setEnv(V_ENV);
  sender = makeFakeSender(
    () => h.db,
    () => {
      throw new Error("emulator down");
    },
  );
  h.send = sender.send;
  const { call } = await loadWorker();
  // Act
  const outcome = await settle(call({ ...SCHED }));
  // Assert
  expect(logOf(isClaim)).toHaveLength(1);
  expect(sender.send).toHaveBeenCalledTimes(1);
  const claimAt = h.db.calls.findIndex(isClaim);
  expect(h.db.calls.slice(claimAt + 1).filter((c) => !isMarker(c))).toEqual([]);
  expect(logOf(isRecord)).toHaveLength(0);
  expect(outcome).toEqual({
    kind: "resolved",
    value: {
      status: "dispatch_maintenance",
      expired: 0,
      sent: 0,
      deferred: 1,
      skipped: 0,
    },
  });
  expect(con.summaryLines()).toEqual([
    {
      event: "dispatch_maintenance",
      expired: 0,
      sent: 0,
      deferred: 1,
      skipped: 0,
    },
  ]);
});

test("RW-34 handles skipped, deferred and sent jobs in one run", async () => {
  // Arrange
  setEnv(V_ENV);
  h.db
    .respond(isRepairScan, [
      { job_id: J1, org_id: ORG },
      { job_id: J2, org_id: ORG2 },
      { job_id: J3, org_id: ORG },
    ])
    .respond(isClaim, (c) => {
      const job = c.values?.[1];
      if (job === J1) return [{ ticket: null }];
      if (job === J2) return [{ ticket: TICKET2.toISOString() }];
      return [{ ticket: TICKET3.toISOString() }];
    });
  sender = makeFakeSender(
    () => h.db,
    (jobId) => {
      if (jobId === J2) throw new Error("emulator down");
      return { MessageId: "m-0101" };
    },
  );
  h.send = sender.send;
  const { call } = await loadWorker();
  // Act
  const outcome = await settle(call({ ...SCHED }));
  // Assert
  const claims = logOf(isClaim);
  expect(claims).toHaveLength(3);
  expectValues(claims[0], [ORG, J1, 60]);
  expectValues(claims[1], [ORG2, J2, 60]);
  expectValues(claims[2], [ORG, J3, 60]);
  expect(sentIds()).toEqual([J2, J3]);
  const records = logOf(isRecord);
  expect(records).toHaveLength(1);
  expectValues(records[0], [ORG, J3, TICKET3, 60]);
  expect(outcome).toEqual({
    kind: "resolved",
    value: {
      status: "dispatch_maintenance",
      expired: 0,
      sent: 1,
      deferred: 1,
      skipped: 1,
    },
  });
});

test("RW-37 still counts the job as sent when the record guard refuses", async () => {
  // Arrange
  setEnv(V_ENV);
  h.db.respond(isRecord, [{ record_mock_dispatch: false }]);
  const { call } = await loadWorker();
  // Act
  const outcome = await settle(call({ ...SCHED }));
  // Assert
  expect(sender.send).toHaveBeenCalledTimes(1);
  expect(logOf(isRecord)).toHaveLength(1);
  const recordAt = h.db.calls.findIndex(isRecord);
  expect(h.db.calls.slice(recordAt + 1)).toEqual([]);
  expect(outcome).toEqual({ kind: "resolved", value: V_EXPECTED });
});

test("RW-38 fails the run without resending when the record raises", async () => {
  // Arrange
  setEnv(V_ENV);
  h.db.respond(isRecord, new Error("record-boom"));
  const { call } = await loadWorker();
  // Act
  const outcome = await settle(call({ ...SCHED }));
  // Assert
  expect(sender.send).toHaveBeenCalledTimes(1);
  expect(outcome.kind).toBe("rejected");
  expect(errorMessage(outcome)).toBe(
    "Dispatch maintenance database operation failed",
  );
  expect(con.summaryLines()).toHaveLength(0);
});

// ---------- the queue sender (localGenerationSender) ----------

test("RW-40 sends the exact message to the film-local-generation queue", async () => {
  // Arrange
  h.sqsSend.mockImplementation(async (cmd: unknown) =>
    cmdName(cmd) === "GetQueueUrlCommand"
      ? { QueueUrl: QUEUE_URL }
      : { MessageId: "m-0101" },
  );
  const send = await realLocalGenerationSender();
  // Act
  const outcome = await settle(send(J1));
  // Assert
  expect(outcome.kind).toBe("resolved");
  const cmds = h.sqsSend.mock.calls.map((args) => args[0]);
  expect(cmds.map(cmdName)).toEqual([
    "GetQueueUrlCommand",
    "SendMessageCommand",
  ]);
  expect(cmdInput(cmds[0])).toEqual({ QueueName: "film-local-generation" });
  expect(cmdInput(cmds[1])).toEqual({ QueueUrl: QUEUE_URL, MessageBody: MSG1 });
  expect(cmdInput(cmds[1]).MessageBody).toBe(MSG1);
});

test("RW-41 tries a send once only", async () => {
  // Arrange
  h.sqsSend.mockImplementation(async (cmd: unknown) => {
    if (cmdName(cmd) === "GetQueueUrlCommand") return { QueueUrl: QUEUE_URL };
    throw new Error("emulator down");
  });
  const send = await realLocalGenerationSender();
  // Act
  const outcome = await settle(send(J1));
  // Assert
  expect(outcome.kind).toBe("rejected");
  const sends = h.sqsSend.mock.calls.filter(
    (args) => cmdName(args[0]) === "SendMessageCommand",
  );
  expect(sends).toHaveLength(1);
  // Spec-permitted alternate form (RW-41): "If the code sets this by a client option instead, assert
  // maxAttempts is 1 and report it." The fake client cannot retry on its own, so the option is asserted too.
  expect(h.sqsConfigs).toHaveLength(1);
  expect(h.sqsConfigs[0].maxAttempts).toBe(1);
});

test("RW-42 cuts a send off after 2.5 seconds", async () => {
  // Arrange
  vi.useRealTimers(); // replace the Date-only fake clock of beforeEach with full fake timers
  vi.useFakeTimers({ now: new Date("2026-12-09T12:02:00.000Z") });
  // Harness only: Node's AbortSignal.timeout runs on real timers that vitest's fake timers do not drive, so it is
  // replaced by an equivalent signal aborted from the faked setTimeout after the same ms the caller asks for.
  // The expectation is the spec's behaviour only (pending at 2499 ms, rejected at 2500 ms); which timer API the
  // code uses is not asserted. Restored after the test (restoreMocks).
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms: number) => {
    const controller = new AbortController();
    setTimeout(
      () =>
        controller.abort(
          new DOMException("The operation timed out", "TimeoutError"),
        ),
      ms,
    );
    return controller.signal;
  });
  h.sqsSend.mockImplementation(
    (cmd: unknown, options?: { abortSignal?: AbortSignal }) => {
      if (cmdName(cmd) === "GetQueueUrlCommand")
        return Promise.resolve({ QueueUrl: QUEUE_URL });
      return new Promise((_resolve, reject) => {
        const signal = options?.abortSignal;
        if (!signal) return; // never settles without a signal
        if (signal.aborted) reject(signal.reason);
        signal.addEventListener("abort", () => reject(signal.reason));
      });
    },
  );
  const send = await realLocalGenerationSender();
  let settled: Outcome | undefined;
  // Act
  void settle(send(J1)).then((o) => {
    settled = o;
  });
  // Assert
  await vi.advanceTimersByTimeAsync(2499);
  expect(settled).toBeUndefined();
  await vi.advanceTimersByTimeAsync(1);
  expect(settled?.kind).toBe("rejected");
});

// ---------- dispatchAcceptedJob called directly ----------

test("RW-46 dispatches one job directly as the API does", async () => {
  // Arrange
  const settings = dispatchSettings({ LOCAL_DISPATCH_ENABLED: "true" });
  // Spec-permitted alternate form (Function 20 Setup, direct cases): "call dispatchAcceptedJob with the fake pool,
  // the fake sender, org ORG, job J1 and the settings dispatchSettings gives for LOCAL_DISPATCH_ENABLED=true with
  // the rest unset. Confirm the argument shape in the code." The code takes the job as { org_id, job_id } and the
  // cooldown seconds (60 from those settings) rather than the whole settings object.
  // Act
  const outcome = await settle(
    dispatchAcceptedJob(
      h.db.pool as unknown as import("pg").Pool,
      { org_id: ORG, job_id: J1 },
      sender.send as unknown as (jobId: string) => Promise<void>,
      settings.DISPATCH_COOLDOWN_SECONDS,
    ),
  );
  // Assert
  expect(outcome.kind).toBe("resolved");
  expect(h.db.calls.map(kindOf)).toEqual(["claim", "send", "record"]);
  expectValues(logOf(isClaim)[0], [ORG, J1, 60]);
  expectValues(logOf(isRecord)[0], [ORG, J1, TICKET, 60]);
  expect(sentIds()).toEqual([J1]);
  expect(logOf(isExpiryScan)).toHaveLength(0);
  expect(logOf(isRepairScan)).toHaveLength(0);
  expect(logOf(isExpire)).toHaveLength(0);
});
