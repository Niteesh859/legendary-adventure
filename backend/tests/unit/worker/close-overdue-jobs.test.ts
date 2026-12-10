/* eslint-disable @typescript-eslint/no-unused-vars -- test fakes and spec-shaped fixtures */
import { afterEach, beforeEach, expect, test, vi } from "vitest";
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
} from "../helpers/worker-maintenance.helpers.js";

// Reset spies and stubbed env before each test (the unit-test package ran
// with restoreMocks and unstubEnvs switched on).
beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

// Function 19: Close overdue jobs (expiry half of repairAcceptedJobs, through the worker handler).
// Real: worker.handler, dispatchSettings, repairAcceptedJobs, dispatchAcceptedJob.
// Fake: createPool (returns the fake pool) and the local queue sender.
const h = vi.hoisted(() => ({
  db: undefined as unknown as FakePool,
  send: undefined as unknown as (jobId: string) => Promise<unknown>,
  createPool: vi.fn(),
}));
vi.mock("../../../src/database/client.js", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("../../../src/database/client.js")>();
  return { ...real, createPool: h.createPool };
});
vi.mock(
  "../../../src/integrations/aws/local-generation-queue.js",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("../../../src/integrations/aws/local-generation-queue.js")
    >()),
    localGenerationSender: () => (jobId: string) => h.send(jobId),
  }),
);

const J1 = J(1);
const J2 = J(2);
const J3 = J(3);
const TICKET = "2026-12-09T12:03:00.000Z";

/** V env of Close overdue jobs. */
const V_ENV: WorkerEnv = {
  APP_ENV: "dev",
  LOCAL_DISPATCH_MAINTENANCE: "true",
  PROVIDER_MODE: "mock",
  LIVE_GENERATION_ENABLED: "false",
  LOCAL_DISPATCH_ENABLED: "false",
  DISPATCH_MAINTENANCE_BATCH: "5",
};

let con: ReturnType<typeof spyConsole>;
let sender: ReturnType<typeof makeFakeSender>;

beforeEach(() => {
  vi.useFakeTimers({
    now: new Date("2026-12-09T12:02:00.000Z"),
    toFake: ["Date"],
  });
  h.createPool.mockReset().mockImplementation(() => h.db.pool);
  // Default answers: expiry scan → V rows; expire → true; repair scan → []; claim → ticket; record → true.
  // Spec-permitted alternate form (Function 19 Setup): "Default answers: expiry scan returns the rows of
  // the case (V: [{ id: J1, org_id: ORG }]); expire call returns [{ expire_mock_admission: true }];
  // repair scan returns []. Match the column names and alias the code reads."
  // The statements the code sends (observed in the fake pool log) are `SELECT j.id AS job_id, j.org_id ...`
  // and `SELECT expire_mock_admission($1,$2) AS released`, so the spec rows are fed under those aliases:
  // { id: J1, org_id: ORG } → { job_id: J1, org_id: ORG }; { expire_mock_admission: true } → { released: true }.
  // The values are the spec's, unchanged. With the spec's own key names the code reads job_id as null.
  h.db = createFakePool()
    .respond(isExpiryScan, [{ job_id: J1, org_id: ORG }])
    .respond(isExpire, [{ released: true }])
    .respond(isRepairScan, [])
    .respond(isClaim, [{ ticket: TICKET }])
    .respond(isRecord, [{ record_mock_dispatch: true }]);
  sender = makeFakeSender(() => h.db);
  h.send = sender.send;
  con = spyConsole();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const logOf = (pred: (c: FakePool["calls"][number]) => boolean) =>
  h.db.calls.filter(pred);
const statements = () => h.db.calls.filter((c) => !isMarker(c));

test("CO-01 closes one overdue job while sending is paused", async () => {
  // Arrange
  setEnv(V_ENV);
  const { call } = await loadWorker();
  // Act
  const outcome = await settle(call({ ...SCHED }));
  // Assert
  expect(h.db.calls.map(kindOf)).toEqual(["expiry-scan", "expire"]);
  expectValues(logOf(isExpire)[0], [ORG, J1]);
  expect(logOf(isRepairScan)).toHaveLength(0);
  expect(logOf(isClaim)).toHaveLength(0);
  expect(logOf(isRecord)).toHaveLength(0);
  expect(sender.send).not.toHaveBeenCalled();
  expect(con.summaryLines()).toEqual([
    {
      event: "dispatch_maintenance",
      expired: 1,
      sent: 0,
      deferred: 0,
      skipped: 0,
    },
  ]);
  expect(outcome).toEqual({
    kind: "resolved",
    value: {
      status: "dispatch_maintenance",
      expired: 1,
      sent: 0,
      deferred: 0,
      skipped: 0,
    },
  });
});

test("CO-03 bounds expiry and repair separately by the group size", async () => {
  // Arrange
  setEnv({
    ...V_ENV,
    LOCAL_DISPATCH_ENABLED: "true",
    DISPATCH_MAINTENANCE_BATCH: "2",
  });
  h.db
    .respond(isExpiryScan, [
      { job_id: J1, org_id: ORG },
      { job_id: J2, org_id: ORG2 },
    ])
    .respond(isRepairScan, [{ job_id: J3, org_id: ORG }]);
  const { call } = await loadWorker();
  // Act
  const outcome = await settle(call({ ...SCHED }));
  // Assert
  expect(logOf(isExpiryScan)).toHaveLength(1);
  expect(logOf(isRepairScan)).toHaveLength(1);
  expect(limitValue(logOf(isExpiryScan)[0])).toBe(2);
  expect(limitValue(logOf(isRepairScan)[0])).toBe(2);
  expect(outcome).toEqual({
    kind: "resolved",
    value: {
      status: "dispatch_maintenance",
      expired: 2,
      sent: 1,
      deferred: 0,
      skipped: 0,
    },
  });
});

test("CO-04 expires each job with its own org id and job id, in scan order", async () => {
  // Arrange
  setEnv(V_ENV);
  h.db.respond(isExpiryScan, [
    { job_id: J1, org_id: ORG },
    { job_id: J2, org_id: ORG2 },
  ]);
  const { call } = await loadWorker();
  // Act
  const outcome = await settle(call({ ...SCHED }));
  // Assert
  const expires = logOf(isExpire);
  expect(expires).toHaveLength(2);
  expectValues(expires[0], [ORG, J1]);
  expectValues(expires[1], [ORG2, J2]);
  expect(outcome).toEqual({
    kind: "resolved",
    value: {
      status: "dispatch_maintenance",
      expired: 2,
      sent: 0,
      deferred: 0,
      skipped: 0,
    },
  });
});

test("CO-06 does nothing more when nothing is overdue", async () => {
  // Arrange
  setEnv(V_ENV);
  h.db.respond(isExpiryScan, []);
  const { call } = await loadWorker();
  // Act
  const outcome = await settle(call({ ...SCHED }));
  // Assert
  expect(logOf(isExpire)).toHaveLength(0);
  expect(con.summaryLines()).toEqual([
    {
      event: "dispatch_maintenance",
      expired: 0,
      sent: 0,
      deferred: 0,
      skipped: 0,
    },
  ]);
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
});

test("CO-08 counts nothing when the expire function returns false", async () => {
  // Arrange
  setEnv(V_ENV);
  h.db.respond(isExpire, [{ released: false }]);
  const { call } = await loadWorker();
  // Act
  const outcome = await settle(call({ ...SCHED }));
  // Assert
  expect(logOf(isExpire)).toHaveLength(1);
  expect(outcome.kind).toBe("resolved");
  expect(outcome).toMatchObject({
    value: { status: "dispatch_maintenance", expired: 0, sent: 0, deferred: 0 },
  });
  const { status: _s, ...counts } = (
    outcome as { value: Record<string, unknown> }
  ).value;
  expect(con.summaryLines()).toEqual([
    { event: "dispatch_maintenance", ...counts },
  ]);
});

test("CO-09 goes on to the next job after a false", async () => {
  // Arrange
  setEnv(V_ENV);
  h.db
    .respond(isExpiryScan, [
      { job_id: J1, org_id: ORG },
      { job_id: J2, org_id: ORG2 },
    ])
    .respond(isExpire, (c) => [{ released: c.values?.[1] !== J1 }]);
  const { call } = await loadWorker();
  // Act
  const outcome = await settle(call({ ...SCHED }));
  // Assert
  const expires = logOf(isExpire);
  expect(expires).toHaveLength(2);
  expectValues(expires[0], [ORG, J1]);
  expectValues(expires[1], [ORG2, J2]);
  expect(outcome.kind).toBe("resolved");
  expect(outcome).toMatchObject({ value: { expired: 1 } });
});

test("CO-11 runs the other jobs after a raised expire, then fails the run", async () => {
  // Arrange
  setEnv(V_ENV);
  h.db
    .respond(isExpiryScan, [
      { job_id: J1, org_id: ORG },
      { job_id: J2, org_id: ORG2 },
    ])
    .respond(isExpire, (c) =>
      c.values?.[1] === J1 ? new Error("expire-boom") : [{ released: true }],
    );
  const { call } = await loadWorker();
  // Act
  const outcome = await settle(call({ ...SCHED }));
  // Assert
  const expires = logOf(isExpire);
  expect(expires).toHaveLength(2);
  expectValues(expires[0], [ORG, J1]);
  expectValues(expires[1], [ORG2, J2]);
  expect(outcome.kind).toBe("rejected");
  expect(errorMessage(outcome)).toBe(
    "Dispatch maintenance database operation failed",
  );
  expect(con.summaryLines()).toHaveLength(0);
});

test("CO-13 does not catch a failed expiry scan", async () => {
  // Arrange
  setEnv({ ...V_ENV, LOCAL_DISPATCH_ENABLED: "true" });
  h.db.respond(isExpiryScan, new Error("scan-boom"));
  const { call } = await loadWorker();
  // Act
  const outcome = await settle(call({ ...SCHED }));
  // Assert
  expect(outcome.kind).toBe("rejected");
  expect(errorMessage(outcome)).toBe("scan-boom");
  expect(logOf(isExpire)).toHaveLength(0);
  expect(logOf(isRepairScan)).toHaveLength(0);
  expect(sender.send).not.toHaveBeenCalled();
  expect(con.summaryLines()).toHaveLength(0);
});

test("CO-14 runs expiry before the resend step in the same run", async () => {
  // Arrange
  setEnv({ ...V_ENV, LOCAL_DISPATCH_ENABLED: "true" });
  h.db
    .respond(isExpiryScan, [{ job_id: J1, org_id: ORG }])
    .respond(isRepairScan, [{ job_id: J2, org_id: ORG }]);
  const { call } = await loadWorker();
  // Act
  const outcome = await settle(call({ ...SCHED }));
  // Assert
  expect(statements().map(kindOf)).toEqual([
    "expiry-scan",
    "expire",
    "repair-scan",
    "claim",
    "record",
  ]);
  expectValues(logOf(isExpire)[0], [ORG, J1]);
  const kinds = h.db.calls.map(kindOf);
  expect(kinds.indexOf("send")).toBeGreaterThan(kinds.indexOf("expire"));
  expect(outcome).toEqual({
    kind: "resolved",
    value: {
      status: "dispatch_maintenance",
      expired: 1,
      sent: 1,
      deferred: 0,
      skipped: 0,
    },
  });
});

test("CO-16 gives only the wiring probe without the maintenance switch", async () => {
  // Arrange
  setEnv({ ...V_ENV, LOCAL_DISPATCH_MAINTENANCE: undefined });
  const { call } = await loadWorker();
  // Act
  const outcome = await settle(call({ ...SCHED }));
  // Assert
  expect(outcome).toEqual({
    kind: "resolved",
    value: { status: "wiring_only" },
  });
  expect(con.lines()).toEqual([
    { event: "maintenance_wiring_smoke", environment: "dev" },
  ]);
  expect(h.db.calls).toHaveLength(0);
  expect(h.createPool).not.toHaveBeenCalled();
  expect(sender.send).not.toHaveBeenCalled();
  expect(con.summaryLines()).toHaveLength(0);
});

test("CO-17 expires nothing inside a Lambda even with the switch on", async () => {
  // Arrange
  setEnv({ ...V_ENV, AWS_LAMBDA_FUNCTION_NAME: "film-assets-dev-worker" });
  const { call } = await loadWorker();
  // Act
  const outcome = await settle(call({ ...SCHED }));
  // Assert
  expect(outcome).toEqual({
    kind: "resolved",
    value: { status: "wiring_only" },
  });
  expect(con.lines()).toEqual([
    { event: "maintenance_wiring_smoke", environment: "dev" },
  ]);
  expect(h.db.calls).toHaveLength(0);
  expect(h.createPool).not.toHaveBeenCalled();
  expect(sender.send).not.toHaveBeenCalled();
});

test("CO-22 stops the run on invalid dispatch settings before expiry", async () => {
  // Arrange
  setEnv({ ...V_ENV, DISPATCH_MAINTENANCE_BATCH: "8" });
  const { call } = await loadWorker();
  // Act
  const outcome = await settle(call({ ...SCHED }));
  // Assert
  expect(outcome.kind).toBe("rejected");
  expect(errorMessage(outcome)).toBe("Invalid dispatch configuration");
  expect(h.db.calls).toHaveLength(0);
  expect(logOf(isExpire)).toHaveLength(0);
  expect(sender.send).not.toHaveBeenCalled();
  expect(con.summaryLines()).toHaveLength(0);
});
