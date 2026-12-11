import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  J,
  ORG,
  ORG2,
  SCHED,
  expectRejectedWith,
  loadWorker,
  settle,
  spyConsole,
} from "../helpers/worker.helpers.js";
import type { Outcome } from "../helpers/worker.helpers.js";
import {
  expectValues,
  isClaim,
  isExpiryScan,
  isRecord,
  isRepairScan,
  limitValue,
  sentJobId,
} from "../helpers/worker-maintenance.helpers.js";
import type { QueryCall } from "../helpers/fake-pool.js";
import {
  OUT0,
  PARTS,
  REC0,
  byJob,
  flow,
  fnAnswer,
  jobRow,
  maintenanceMetric,
  resetWorkerFakes,
  runtimeParameterAnswer,
  setPreviewEnv,
  statements,
} from "../helpers/worker-preview.helpers.js";
import type {
  PreviewEnv,
  WorkerFakes,
} from "../helpers/worker-preview.helpers.js";

/**
 * Function 20: Resend waiting jobs, cases new or changed at f780e6b
 * (RW-18, 19, 23, 25, 27, 31, 32, 34, 37 to 39 and RW-49 to RW-62, Build rows only).
 * repairAcceptedJobs and dispatchAcceptedJob are real; the other five steps are fakes that leave a marker.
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
vi.mock("@aws-sdk/client-sqs", async (io) =>
  (await import("../helpers/worker-preview.helpers.js")).mockClientSqs(io),
);

const T0 = 1796817720000; // 2026-12-09T12:02:00.000Z
const J1 = J(1);
const J2 = J(2);
const J3 = J(3);
const TICKET = new Date("2026-12-09T12:03:00.000Z");
const TICKET2 = new Date("2026-12-09T12:03:00.200Z");
const TICKET3 = new Date("2026-12-09T12:03:00.300Z");
const QURL =
  "https://sqs.ap-southeast-2.amazonaws.com/111111111111/film-assets-dev-generation";
const MSG1 =
  '{"schema_version":1,"job_id":"50000000-0000-4000-8000-000000000101"}';
const QUEUE_MODULE = "../../../src/integrations/aws/local-generation-queue.js";

/** V env: local, sending on. */
const ENV_V: PreviewEnv = {
  APP_ENV: "dev",
  LOCAL_DISPATCH_MAINTENANCE: "true",
  PROVIDER_MODE: "mock",
  LIVE_GENERATION_ENABLED: "false",
  LOCAL_DISPATCH_ENABLED: "true",
  DISPATCH_COOLDOWN_SECONDS: "60",
  DISPATCH_MAINTENANCE_BATCH: "5",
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
};

const COUNTS = (expired: number, sent = 0, deferred = 0, skipped = 0) => ({
  expired,
  sent,
  deferred,
  skipped,
});
const SUMMARY = (c: object) => ({
  event: "dispatch_maintenance",
  ...c,
  ...PARTS,
});
const RESULT = (c: object) => ({
  status: "dispatch_maintenance",
  ...c,
  ...PARTS,
});
const withDialogue = (counts: object) => ({
  ...counts,
  dialogue: { refunded: 0, reconciling: 0, sent: 0, deferred: 0 },
});
const V_SUMMARY = SUMMARY(COUNTS(0, 1));
const V_RESULT = RESULT(COUNTS(0, 1));

let fakes: WorkerFakes;

type Rows = {
  expiry?: unknown;
  repair?: unknown;
  claim?: unknown;
  record?: unknown;
};
/** Default answers of the baseline; a case overrides what it changes. */
function answer(rows: Rows = {}) {
  const pool = fakes.pool1;
  pool.respond(isExpiryScan, (rows.expiry ?? []) as never);
  pool.respond(isRepairScan, (rows.repair ?? [jobRow(J1, ORG)]) as never);
  pool.respond(isClaim, fnAnswer("claim_mock_dispatch", rows.claim ?? TICKET));
  pool.respond(isRecord, fnAnswer("record_mock_dispatch", rows.record ?? true));
}

beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  fakes = resetWorkerFakes({ samePool: true, markers: true });
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
});
afterEach(() => {
  vi.useRealTimers();
});

const isObj = (l: unknown): l is Record<string, unknown> =>
  !!l && typeof l === "object";
const metricLines = (spies: ReturnType<typeof spyConsole>) =>
  spies.lines().filter((l) => isObj(l) && "_aws" in l);
const calls = (match: (c: QueryCall) => boolean) =>
  fakes.pool1.calls.filter(match);
const localSends = () =>
  fakes.localSend.mock.calls.map((args) => sentJobId(args[0]));
const deployedSends = () =>
  fakes.sendDeployedGeneration.mock.calls.map((args) => sentJobId(args[0]));

/** "Run throws" of the baseline. */
function expectRunThrows(
  outcome: Outcome,
  spies: ReturnType<typeof spyConsole>,
) {
  expectRejectedWith(outcome, "Worker maintenance failed");
  expect(spies.summaryLines()).toHaveLength(0);
  expect(metricLines(spies)).toHaveLength(0);
  const log = flow(fakes.pool1);
  for (const marker of [
    "<<purgeWorkspaceStorage>>",
    "<<inspectStorageInventory>>",
    "<<checkWorkspaceInvariants>>",
  ])
    expect(log).not.toContain(marker);
}

/** Every SQL statement and sender call logged after the given index (step markers left out). */
const sqlAfter = (index: number) =>
  fakes.pool1.calls
    .slice(index + 1)
    .filter(
      (c) => !/^<<(recover|purge|inspect|check|runtime)/.test(c.text ?? ""),
    )
    .filter((c) => !/delete from tts_token_counts/i.test(c.text ?? ""))
    .filter((c) => !/^\s*(begin|commit|rollback)\b/i.test(c.text ?? ""));

describe("Resend waiting jobs (f780e6b)", () => {
  it("RW-18 skips repair when the local switch is off by default", async () => {
    // Arrange
    setPreviewEnv({ ...ENV_V, LOCAL_DISPATCH_ENABLED: undefined });
    answer();
    const spies = spyConsole();
    const { call } = await loadWorker();

    // Act
    const outcome = await settle(call(SCHED));

    // Assert
    expect(calls(isExpiryScan)).toHaveLength(1);
    expect(calls(isRepairScan)).toHaveLength(0);
    expect(calls(isClaim)).toHaveLength(0);
    expect(calls(isRecord)).toHaveLength(0);
    expect(fakes.localSend).not.toHaveBeenCalled();
    expect(fakes.sendDeployedGeneration).not.toHaveBeenCalled();
    expect(spies.summaryLines()).toEqual([SUMMARY(COUNTS(0))]);
    expect(outcome).toEqual({ kind: "resolved", value: RESULT(COUNTS(0)) });
  });

  it("RW-19 claims, sends and records in that order (local worked example)", async () => {
    // Arrange
    setPreviewEnv(ENV_V);
    answer();
    const spies = spyConsole();
    const { call } = await loadWorker();

    // Act
    const outcome = await settle(call(SCHED));

    // Assert
    const log = flow(fakes.pool1);
    const from = log.indexOf("expiry-scan");
    const to = log.indexOf("<<purgeWorkspaceStorage>>");
    expect(log.slice(from, to + 1)).toEqual([
      "expiry-scan",
      "repair-scan",
      "claim",
      `send:${J1}`,
      "record",
      "<<purgeWorkspaceStorage>>",
    ]);
    expect(limitValue(calls(isRepairScan)[0])).toBe(5);
    expectValues(calls(isClaim)[0], [ORG, J1, 60]);
    expect(localSends()).toEqual([J1]);
    expectValues(calls(isRecord)[0], [ORG, J1, TICKET, 60]);
    expect(spies.summaryLines()).toEqual([V_SUMMARY]);
    expect(outcome).toEqual({ kind: "resolved", value: V_RESULT });
  });

  it("RW-27 passes the cooldown setting to both SQL calls", async () => {
    // Arrange
    setPreviewEnv({ ...ENV_V, DISPATCH_COOLDOWN_SECONDS: "900" });
    answer();
    spyConsole();
    const { call } = await loadWorker();

    // Act
    const outcome = await settle(call(SCHED));

    // Assert
    expectValues(calls(isClaim)[0], [ORG, J1, 900]);
    expectValues(calls(isRecord)[0], [ORG, J1, TICKET, 900]);
    expect(outcome).toEqual({ kind: "resolved", value: V_RESULT });
  });

  it("RW-31 sends nothing for a job whose claim raises, then the run throws", async () => {
    // Arrange
    setPreviewEnv(ENV_V);
    answer({ claim: () => new Error("claim-boom") });
    const spies = spyConsole();
    const { call } = await loadWorker();

    // Act
    const outcome = await settle(call(SCHED));

    // Assert
    expect(fakes.localSend).not.toHaveBeenCalled();
    expect(calls(isRecord)).toHaveLength(0);
    expectRunThrows(outcome, spies);
  });

  it("RW-32 still handles the next job after a claim error, then the run throws", async () => {
    // Arrange
    setPreviewEnv(ENV_V);
    answer({
      repair: [jobRow(J1, ORG), jobRow(J2, ORG2)],
      claim: byJob({ [J1]: new Error("claim-boom"), [J2]: TICKET2 }),
    });
    const spies = spyConsole();
    const { call } = await loadWorker();

    // Act
    const outcome = await settle(call(SCHED));

    // Assert
    const claims = calls(isClaim);
    expect(claims).toHaveLength(2);
    expectValues(claims[0], [ORG, J1, 60]);
    expectValues(claims[1], [ORG2, J2, 60]);
    expect(localSends()).toEqual([J2]);
    const records = calls(isRecord);
    expect(records).toHaveLength(1);
    expectValues(records[0], [ORG2, J2, TICKET2, 60]);
    expectRunThrows(outcome, spies);
  });

  it("RW-34 lets one job's outcome not stop the rest: skipped, deferred and sent in one run", async () => {
    // Arrange
    setPreviewEnv(ENV_V);
    answer({
      repair: [jobRow(J1, ORG), jobRow(J2, ORG2), jobRow(J3, ORG)],
      claim: byJob({ [J1]: null, [J2]: TICKET2, [J3]: TICKET3 }),
    });
    const base = fakes.localSend.getMockImplementation()!;
    fakes.localSend.mockImplementation(async (jobId: string) => {
      const result = await base(jobId);
      if (sentJobId(jobId) === J2) throw new Error("emulator down");
      return result;
    });
    spyConsole();
    const { call } = await loadWorker();

    // Act
    const outcome = await settle(call(SCHED));

    // Assert
    const claims = calls(isClaim);
    expect(claims).toHaveLength(3);
    expectValues(claims[0], [ORG, J1, 60]);
    expectValues(claims[1], [ORG2, J2, 60]);
    expectValues(claims[2], [ORG, J3, 60]);
    expect(localSends()).toEqual([J2, J3]);
    const records = calls(isRecord);
    expect(records).toHaveLength(1);
    expectValues(records[0], [ORG, J3, TICKET3, 60]);
    expect(outcome).toEqual({
      kind: "resolved",
      value: RESULT(COUNTS(0, 1, 1, 1)),
    });
  });

  it("RW-37 still counts a job as sent when the record guard refuses, and does not send again", async () => {
    // Arrange
    setPreviewEnv(ENV_V);
    answer({ record: false });
    spyConsole();
    const { call } = await loadWorker();

    // Act
    const outcome = await settle(call(SCHED));

    // Assert
    expect(fakes.localSend).toHaveBeenCalledTimes(1);
    const records = calls(isRecord);
    expect(records).toHaveLength(1);
    expect(sqlAfter(fakes.pool1.calls.indexOf(records[0]))).toEqual([]);
    expect(outcome).toEqual({ kind: "resolved", value: V_RESULT });
  });

  it("RW-38 does not resend when the record raises after the send was acknowledged", async () => {
    // Arrange
    setPreviewEnv(ENV_V);
    answer({ record: () => new Error("record-boom") });
    const spies = spyConsole();
    const { call } = await loadWorker();

    // Act
    const outcome = await settle(call(SCHED));

    // Assert
    expect(fakes.localSend).toHaveBeenCalledTimes(1);
    expectRunThrows(outcome, spies);
  });

  it("RW-49 sends to the real queue when the SSM switch is true (dev preview worked example)", async () => {
    // Arrange
    setPreviewEnv(ENV_P);
    runtimeParameterAnswer(() => "true");
    answer();
    const spies = spyConsole();
    const { call } = await loadWorker();

    // Act
    const outcome = await settle(call(SCHED));

    // Assert
    expect(fakes.runtimeParameter).toHaveBeenCalledTimes(1);
    expect(fakes.runtimeParameter).toHaveBeenCalledWith(
      "config/live-generation-enabled",
    );
    const log = flow(fakes.pool1);
    expect(log.indexOf("<<runtimeParameter>>")).toBeGreaterThanOrEqual(0);
    expect(log.indexOf("<<runtimeParameter>>")).toBeLessThan(
      log.indexOf("expiry-scan"),
    );
    const work = log.filter((k) => !k.startsWith("<<"));
    expect(work).toEqual([
      "expiry-scan",
      "repair-scan",
      "claim",
      `deployed-send:${J1}`,
      "record",
      "dialogue-recover-scan",
      "dialogue-wake-scan",
      "token-prune",
    ]);
    expectValues(calls(isClaim)[0], [ORG, J1, 60]);
    expect(deployedSends()).toEqual([J1]);
    expectValues(calls(isRecord)[0], [ORG, J1, TICKET, 60]);
    expect(fakes.localSend).not.toHaveBeenCalled();
    expect(spies.summaryLines()).toEqual([SUMMARY(withDialogue(COUNTS(0, 1)))]);
    expect(metricLines(spies)).toEqual([maintenanceMetric("dev", 0)]);
    expect(outcome.kind).toBe("resolved");
  });

  it("RW-50 pauses sending in the dev preview when the switch is false", async () => {
    // Arrange
    setPreviewEnv(ENV_P);
    runtimeParameterAnswer(() => "false");
    answer();
    const spies = spyConsole();
    const { call } = await loadWorker();

    // Act
    const outcome = await settle(call(SCHED));

    // Assert
    expect(calls(isExpiryScan)).toHaveLength(1);
    expect(calls(isRepairScan)).toHaveLength(0);
    expect(calls(isClaim)).toHaveLength(0);
    expect(calls(isRecord)).toHaveLength(0);
    expect(fakes.localSend).not.toHaveBeenCalled();
    expect(fakes.sendDeployedGeneration).not.toHaveBeenCalled();
    expect(outcome).toEqual({
      kind: "resolved",
      value: RESULT(withDialogue(COUNTS(0))),
    });
    expect(spies.summaryLines()).toEqual([SUMMARY(withDialogue(COUNTS(0)))]);
    expect(metricLines(spies)).toHaveLength(1);
  });

  it("RW-51 treats a failed read of the switch as no sender, not a failed run", async () => {
    // Arrange
    setPreviewEnv(ENV_P);
    runtimeParameterAnswer(() => {
      throw new Error("ssm-timeout");
    });
    answer();
    const spies = spyConsole();
    const { call } = await loadWorker();

    // Act
    const outcome = await settle(call(SCHED));

    // Assert
    expect(calls(isRepairScan)).toHaveLength(0);
    expect(fakes.localSend).not.toHaveBeenCalled();
    expect(fakes.sendDeployedGeneration).not.toHaveBeenCalled();
    expect(outcome.kind).toBe("resolved");
    expect(spies.summaryLines()).toEqual([SUMMARY(withDialogue(COUNTS(0)))]);
    expect(metricLines(spies)).toHaveLength(1);
  });

  it("RW-54 does not let the local switch choose the sender in the dev preview", async () => {
    // Arrange
    setPreviewEnv({ ...ENV_P, LOCAL_DISPATCH_ENABLED: "true" });
    runtimeParameterAnswer(() => "false");
    answer();
    spyConsole();
    const { call } = await loadWorker();

    // Act
    await settle(call(SCHED));

    // Assert
    expect(calls(isRepairScan)).toHaveLength(0);
    expect(fakes.localSend).not.toHaveBeenCalled();
    expect(fakes.localSqs).not.toHaveBeenCalled();
    expect(fakes.sendDeployedGeneration).not.toHaveBeenCalled();
  });

  it("RW-57 stops between two waiting jobs when the budget runs out", async () => {
    // Arrange
    setPreviewEnv(ENV_V);
    answer({ repair: [jobRow(J1, ORG), jobRow(J2, ORG2)] });
    const base = fakes.localSend.getMockImplementation()!;
    fakes.localSend.mockImplementation(async (jobId: string) => {
      const result = await base(jobId);
      if (sentJobId(jobId) === J1) vi.setSystemTime(T0 + 120000);
      return result;
    });
    spyConsole();
    const { call } = await loadWorker();

    // Act
    const outcome = await settle(call(SCHED));

    // Assert
    const claims = calls(isClaim);
    expect(claims).toHaveLength(1);
    expectValues(claims[0], [ORG, J1, 60]);
    expect(localSends()).toEqual([J1]);
    const records = calls(isRecord);
    expect(records).toHaveLength(1);
    expectValues(records[0], [ORG, J1, TICKET, 60]);
    expect(outcome).toEqual({
      kind: "resolved",
      value: {
        status: "dispatch_maintenance",
        ...COUNTS(0, 1),
        recovery: REC0,
        output: OUT0,
        purge: false,
        inventory: false,
        invariants: false,
      },
    });
  });

  it("RW-59 sends the exact message to the stack's queue (real-queue sender)", async () => {
    // Arrange
    setPreviewEnv(ENV_P);
    vi.resetModules();
    const { sendDeployedGeneration } =
      await vi.importActual<
        typeof import("../../../src/integrations/aws/local-generation-queue.js")
      >(QUEUE_MODULE);

    // Act
    const outcome = await settle(sendDeployedGeneration(J1));

    // Assert
    expect(outcome.kind).toBe("resolved");
    const sendMessages = fakes.sqsSend.mock.calls
      .map(
        (args) =>
          args[0] as {
            constructor: { name: string };
            input: Record<string, unknown>;
          },
      )
      .filter((cmd) => cmd?.constructor?.name === "SendMessageCommand");
    expect(sendMessages).toHaveLength(1);
    expect(sendMessages[0].input.QueueUrl).toBe(QURL);
    expect(sendMessages[0].input.MessageBody).toBe(MSG1);
    expect(statements(fakes.pool1)).toHaveLength(0);
  });

  it("RW-60 tries the real-queue send once only", async () => {
    // Arrange
    setPreviewEnv(ENV_P);
    fakes.sqsSend.mockImplementation(async () => {
      throw new Error("sqs down");
    });
    vi.resetModules();
    const { sendDeployedGeneration } =
      await vi.importActual<
        typeof import("../../../src/integrations/aws/local-generation-queue.js")
      >(QUEUE_MODULE);

    // Act
    const outcome = await settle(sendDeployedGeneration(J1));

    // Assert
    expect(outcome.kind).toBe("rejected");
    expect(fakes.sqsSend).toHaveBeenCalledTimes(1);
    expect(fakes.sqsOptions.length).toBeGreaterThan(0);
    expect(
      (fakes.sqsOptions.at(-1) as { maxAttempts?: unknown }).maxAttempts,
    ).toBe(1);
  });
});
