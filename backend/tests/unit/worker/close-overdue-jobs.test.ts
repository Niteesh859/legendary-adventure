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
