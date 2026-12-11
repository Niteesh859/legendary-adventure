/* eslint-disable @typescript-eslint/no-explicit-any -- test fakes and spec-shaped fixtures */
import { expect, vi } from "vitest";
import type { Mock } from "vitest";
import { createFakePool } from "./fake-pool.js";
import type { FakePool, QueryCall } from "./fake-pool.js";
import { DLQ_ARN, ENV_KEYS, GEN_ARN, JOB_7 } from "./worker.helpers.js";
import {
  SEND_MARKER,
  isClaim,
  isDialogueScan,
  isExpire,
  isExpiryScan,
  isRecord,
  isRepairScan,
  isTokenPrune,
  sentJobId,
} from "./worker-maintenance.helpers.js";

/**
 * Shared fakes and settings for the worker tests written at commit f780e6b
 * (functions 15 to 22: the dev preview, the local worker switch and the real repair).
 *
 * The fakes live on globalThis, so every copy of this module (vi.resetModules makes new ones)
 * and every module mock factory sees the same fakes. `resetWorkerFakes()` makes fresh ones per test.
 */

export { DLQ_ARN, GEN_ARN, JOB_7 };

/* ------------------------------------------------------------------ settings */

/** ENV_KEYS of worker.helpers.ts, extended as Function 15 asks. Every key not given is unset. */
export const PREVIEW_ENV_KEYS = [
  ...ENV_KEYS,
  "SSM_PARAMETER_PREFIX",
  "PHASE4_DEV_PREVIEW",
  "LOCAL_PHASE2",
  "LOCAL_MOCK_WORKER_ENABLED",
  "WORKER_LEASE_SECONDS",
  "TTS_RECONCILIATION_MINUTES",
  "SQS_QUEUE_URL",
  "S3_BUCKET_NAME",
  "LOCAL_GENERATION_QUEUE_NAME",
  "GEMINI_API_KEY",
  "LOCAL_GEMINI_JOB_ID",
  "LOCAL_GEMINI_MAX_MICRO_USD",
] as const;
export type PreviewKey = (typeof PREVIEW_ENV_KEYS)[number];
export type PreviewEnv = Partial<Record<PreviewKey, string | undefined>>;

/** Sets exactly the given settings; every other worker key is unset. Restored by vi.unstubAllEnvs. */
export function setPreviewEnv(env: PreviewEnv) {
  for (const key of PREVIEW_ENV_KEYS) vi.stubEnv(key, env[key]);
}

/** Env E: AWS dev stack without the preview. */
export const ENV_E: PreviewEnv = Object.freeze({
  APP_ENV: "dev",
  SQS_GENERATION_ARN: GEN_ARN,
  SQS_DLQ_ARN: DLQ_ARN,
  PROVIDER_MODE: "mock",
  LIVE_GENERATION_ENABLED: "false",
  AWS_LAMBDA_FUNCTION_NAME: "film-assets-dev-worker",
  SSM_PARAMETER_PREFIX: "/film-assets/dev",
  PHASE4_DEV_PREVIEW: "false",
});
/** Env P: E with the dev preview flag on. */
export const ENV_P: PreviewEnv = Object.freeze({
  ...ENV_E,
  PHASE4_DEV_PREVIEW: "true",
});
/** Env W: local worker (E without the Lambda name, with LOCAL_MOCK_WORKER_ENABLED=true). */
export const ENV_W: PreviewEnv = Object.freeze({
  ...ENV_E,
  AWS_LAMBDA_FUNCTION_NAME: undefined,
  LOCAL_MOCK_WORKER_ENABLED: "true",
});
/** Env L: local stack (E without the Lambda name, with LOCAL_DISPATCH_MAINTENANCE=true). */
export const ENV_L: PreviewEnv = Object.freeze({
  ...ENV_E,
  AWS_LAMBDA_FUNCTION_NAME: undefined,
  LOCAL_DISPATCH_MAINTENANCE: "true",
});
export const GEN_ARN_PROD = GEN_ARN.replace("dev", "prod");
export const DLQ_ARN_PROD = DLQ_ARN.replace("dev", "prod");
/** Env X: prod stack with the preview flag forced on. */
export const ENV_X: PreviewEnv = Object.freeze({
  APP_ENV: "prod",
  AWS_LAMBDA_FUNCTION_NAME: "film-assets-prod-worker",
  SSM_PARAMETER_PREFIX: "/film-assets/prod",
  PHASE4_DEV_PREVIEW: "true",
  PROVIDER_MODE: "mock",
  LIVE_GENERATION_ENABLED: "false",
  SQS_GENERATION_ARN: GEN_ARN_PROD,
  SQS_DLQ_ARN: DLQ_ARN_PROD,
});

/* ------------------------------------------------------------------ answers */

export const OUT0 = Object.freeze({ completed: 0, deferred: 0 });
export const REC0 = Object.freeze({
  requeued: 0,
  reconciling: 0,
  refunded: 0,
  skipped: 0,
});
export const COUNTS0 = Object.freeze({
  expired: 0,
  sent: 0,
  deferred: 0,
  skipped: 0,
});
export const PUR0 = Object.freeze({
  projects: 0,
  assetsPending: 0,
  cleaned: 0,
  deferred: 0,
});
export const INV0 = Object.freeze({
  complete: true,
  report: Object.freeze({
    objects: "0",
    bytes: "0",
    orphans: "0",
    retained_mismatches: "0",
    completed_at: "2026-12-09T12:00:01.000Z",
  }),
});
export const INVAR0 = Object.freeze({
  wallet_mismatches: 0,
  budget_mismatches: 0,
  unknown_attempts: 0,
  pending_assets: 0,
  pending_projects: 0,
});
export const PARTS = Object.freeze({
  recovery: REC0,
  output: OUT0,
  purge: PUR0,
  inventory: INV0,
  invariants: INVAR0,
});
const clone = <T>(v: T): T => structuredClone(v) as T;

export const STEP_NAMES = [
  "recoverMockOutputs",
  "recoverMockExecutions",
  "repairAcceptedJobs",
  "purgeWorkspaceStorage",
  "inspectStorageInventory",
  "checkWorkspaceInvariants",
] as const;

/** Metric line of the maintenance run (Function 18), without the timestamp check. */
export function maintenanceMetric(
  env: string,
  ledgerMismatch: number,
  unknownAttempts = 0,
) {
  return {
    _aws: {
      Timestamp: expect.any(Number),
      CloudWatchMetrics: [
        {
          Namespace: "FilmAssets",
          Dimensions: [["Environment"]],
          Metrics: [
            { Name: "MaintenanceSucceeded", Unit: "Count" },
            { Name: "LedgerMismatch", Unit: "Count" },
            { Name: "UnknownAttempts", Unit: "Count" },
          ],
        },
      ],
    },
    Environment: env,
    MaintenanceSucceeded: 1,
    LedgerMismatch: ledgerMismatch,
    UnknownAttempts: unknownAttempts,
  };
}

/** Metric line of the dead-letter branch (Function 17), without the timestamp check. */
export function deadLetterMetric(env: string, handlerErrors: number) {
  return {
    _aws: {
      Timestamp: expect.any(Number),
      CloudWatchMetrics: [
        {
          Namespace: "FilmAssets",
          Dimensions: [["Environment"]],
          Metrics: [
            { Name: "JobDeadLettered", Unit: "Count" },
            { Name: "DlqHandlerErrors", Unit: "Count" },
          ],
        },
      ],
    },
    Environment: env,
    JobDeadLettered: 1,
    DlqHandlerErrors: handlerErrors,
  };
}

/** Asymmetric matcher: a Date, a number of ms or a date string naming the same instant. */
export function sameInstant(ms: number) {
  return {
    asymmetricMatch(other: unknown) {
      if (other instanceof Date) return other.getTime() === ms;
      if (typeof other === "number") return other === ms;
      if (typeof other === "string") return new Date(other).getTime() === ms;
      return false;
    },
    toString() {
      return `sameInstant(${new Date(ms).toISOString()})`;
    },
  };
}

/* ------------------------------------------------------------------ fake pool answers */

/**
 * A one-row answer for a call of a SQL function. The row carries the function's name and
 * every `AS alias` written in the statement, so it matches the column the code reads.
 * `value` may be a function of the call; returning an Error makes the statement fail.
 */
export function fnAnswer(fn: string, value: unknown) {
  return (call: QueryCall) => {
    const v =
      typeof value === "function"
        ? (value as (c: QueryCall) => unknown)(call)
        : value;
    if (v instanceof Error) return v;
    const row: Record<string, unknown> = { [fn]: v };
    for (const m of (call.text ?? "").matchAll(
      /\bas\s+"?([a-z_][a-z0-9_]*)"?/gi,
    ))
      row[m[1]] = v;
    return [row];
  };
}

/** True when the job id is among the statement's values or written in its text. */
export function mentionsJob(call: QueryCall, jobId: string) {
  return (
    (call.values ?? []).some((v) => v === jobId) ||
    (call.text ?? "").includes(jobId)
  );
}

/** Picks an answer by the job id the statement names. */
export function byJob(answers: Record<string, unknown>, fallback?: unknown) {
  return (call: QueryCall) => {
    for (const [jobId, answer] of Object.entries(answers))
      if (mentionsJob(call, jobId))
        return typeof answer === "function"
          ? (answer as (c: QueryCall) => unknown)(call)
          : answer;
    return fallback;
  };
}

export const isDeadLetterCall = (c: QueryCall) =>
  /resolve_mock_dead_letter/i.test(c.text ?? "");
export const isStepMarker = (c: QueryCall) => /^<<.*>>$/.test(c.text ?? "");
export const isTxControl = (c: QueryCall) =>
  /^\s*(begin|commit|rollback|start transaction)\b/i.test(c.text ?? "");

/* ------------------------------------------------------------------ the fakes */

export const DEPLOYED_SEND_MARKER = "<<deployed sender called>>";
export const SEND_MARKER_LOCAL = SEND_MARKER;

type AnyMock = Mock<(...args: any[]) => any>;
export type WorkerFakes = {
  /** Names of the six steps (and runtimeParameter) in call order. */
  order: string[];
  pool1: FakePool;
  poolD: FakePool;
  /** When true, step fakes, runtimeParameter and senders also append a marker to the pool log. */
  markers: boolean;
  createPool: AnyMock;
  deployedPool: AnyMock;
  runtimeParameter: AnyMock;
  previewGemini: AnyMock;
  localSqs: AnyMock;
  localGenerationSender: AnyMock;
  /** The send function localGenerationSender returns. */
  localSend: AnyMock;
  sendDeployedGeneration: AnyMock;
  localOutputStore: AnyMock;
  deployedOutputStore: AnyMock;
  repairAcceptedJobs: AnyMock;
  processMockGeneration: AnyMock;
  recoverMockExecutions: AnyMock;
  recoverMockOutputs: AnyMock;
  processMockOutput: AnyMock;
  purgeWorkspaceStorage: AnyMock;
  checkWorkspaceInvariants: AnyMock;
  inspectStorageInventory: AnyMock;
  storeL: Record<string, unknown>;
  storeD: Record<string, unknown>;
  /** @aws-sdk/client-ssm fake */
  ssmOptions: unknown[];
  ssmSend: AnyMock;
  /** @aws-sdk/client-sqs fake */
  sqsOptions: unknown[];
  sqsSend: AnyMock;
};

const KEY = "__workerPreviewFakes__";
type G = typeof globalThis & { [KEY]?: WorkerFakes };

export function wf(): WorkerFakes {
  const g = globalThis as G;
  if (!g[KEY]) resetWorkerFakes();
  return g[KEY]!;
}

export type ResetOptions = {
  /** createPool and deployedPool hand out the same fake pool (CO and RW files). */
  samePool?: boolean;
  /** Step fakes, runtimeParameter and senders append markers to the pool log (CO and RW files). */
  markers?: boolean;
};

export function resetWorkerFakes(opts: ResetOptions = {}): WorkerFakes {
  const pool1 = createFakePool();
  const poolD = opts.samePool ? pool1 : createFakePool();
  for (const p of new Set([pool1, poolD]))
    p.respond(
      isDeadLetterCall,
      fnAnswer("resolve_mock_dead_letter", "MISSING"),
    );

  const order: string[] = [];
  const mark = (name: string, values: unknown[] = []) => {
    if (fakes.markers)
      fakes.pool1.calls.push({ text: `<<${name}>>`, values, via: "pool" });
  };
  const step = (name: string, answer: () => unknown) =>
    vi.fn(async (..._args: any[]) => {
      order.push(name);
      mark(name);
      return answer();
    });

  const storeL = { name: "STORE_L", put: vi.fn(), read: vi.fn() };
  const storeD = { name: "STORE_D", put: vi.fn(), read: vi.fn() };
  const localSend = vi.fn(async (jobId: string) => {
    if (fakes.markers)
      fakes.pool1.calls.push({
        text: SEND_MARKER_LOCAL,
        values: [jobId],
        via: "pool",
      });
    return { MessageId: "m-0101" };
  });

  const fakes: WorkerFakes = {
    order,
    pool1,
    poolD,
    markers: !!opts.markers,
    createPool: vi.fn((..._args: any[]) => pool1.pool),
    deployedPool: vi.fn(async () => poolD.pool),
    runtimeParameter: vi.fn(async (path: string) => {
      order.push("runtimeParameter");
      mark("runtimeParameter", [path]);
      return "false";
    }),
    previewGemini: vi.fn(async () => undefined),
    localSqs: vi.fn(async () => ({ send: vi.fn(async () => ({})) })),
    localGenerationSender: vi.fn((..._args: any[]) => localSend),
    localSend,
    sendDeployedGeneration: vi.fn(async (jobId: string) => {
      if (fakes.markers)
        fakes.pool1.calls.push({
          text: DEPLOYED_SEND_MARKER,
          values: [jobId],
          via: "pool",
        });
      return undefined;
    }),
    localOutputStore: vi.fn(() => storeL),
    deployedOutputStore: vi.fn(async () => storeD),
    repairAcceptedJobs: step("repairAcceptedJobs", () => clone(COUNTS0)),
    processMockGeneration: vi.fn(async () => ({ status: "skipped" })),
    recoverMockExecutions: step("recoverMockExecutions", () => clone(REC0)),
    recoverMockOutputs: step("recoverMockOutputs", () => clone(OUT0)),
    processMockOutput: vi.fn(async () => undefined),
    purgeWorkspaceStorage: step("purgeWorkspaceStorage", () => clone(PUR0)),
    checkWorkspaceInvariants: step("checkWorkspaceInvariants", () =>
      clone(INVAR0),
    ),
    inspectStorageInventory: step("inspectStorageInventory", () => clone(INV0)),
    storeL,
    storeD,
    ssmOptions: [],
    ssmSend: vi.fn(async () => ({ Parameter: { Value: "false" } })),
    sqsOptions: [],
    sqsSend: vi.fn(async () => ({ MessageId: "m-0101" })),
  };
  (globalThis as G)[KEY] = fakes;
  return fakes;
}

/** Replaces a step fake's answer while keeping its order entry and marker. */
export function stepAnswer(
  name: (typeof STEP_NAMES)[number],
  answer: (...args: any[]) => unknown,
) {
  const f = wf();
  f[name].mockImplementation(async (...args: any[]) => {
    f.order.push(name);
    if (f.markers)
      f.pool1.calls.push({ text: `<<${name}>>`, values: [], via: "pool" });
    return await answer(...args);
  });
}

/** Replaces runtimeParameter's answer while keeping its order entry and marker. */
export function runtimeParameterAnswer(answer: (path: string) => unknown) {
  const f = wf();
  f.runtimeParameter.mockImplementation(async (path: string) => {
    f.order.push("runtimeParameter");
    if (f.markers)
      f.pool1.calls.push({
        text: "<<runtimeParameter>>",
        values: [path],
        via: "pool",
      });
    return await answer(path);
  });
}

/* ------------------------------------------------------------------ module mock factories */

type ImportOriginal = () => Promise<any>;
const call =
  (name: keyof WorkerFakes) =>
  (...args: any[]) =>
    (wf()[name] as AnyMock)(...args);

export async function mockDatabaseClient(importOriginal: ImportOriginal) {
  return { ...(await importOriginal()), createPool: call("createPool") };
}
/** deployedDevPreview stays real. */
export async function mockRuntimeSettings(importOriginal: ImportOriginal) {
  return {
    ...(await importOriginal()),
    deployedPool: call("deployedPool"),
    runtimeParameter: call("runtimeParameter"),
    previewGemini: call("previewGemini"),
  };
}
export async function mockLocalGenerationQueue(importOriginal: ImportOriginal) {
  return {
    ...(await importOriginal()),
    localSqs: call("localSqs"),
    localGenerationSender: call("localGenerationSender"),
    sendDeployedGeneration: call("sendDeployedGeneration"),
  };
}
export async function mockLocalOutputStore(importOriginal: ImportOriginal) {
  return {
    ...(await importOriginal()),
    localOutputStore: call("localOutputStore"),
    deployedOutputStore: call("deployedOutputStore"),
  };
}
export async function mockDispatch(importOriginal: ImportOriginal) {
  return {
    ...(await importOriginal()),
    repairAcceptedJobs: call("repairAcceptedJobs"),
  };
}
/** mockExecutionSettings stays real. */
export async function mockMockExecution(importOriginal: ImportOriginal) {
  return {
    ...(await importOriginal()),
    processMockGeneration: call("processMockGeneration"),
    recoverMockExecutions: call("recoverMockExecutions"),
  };
}
export async function mockMockOutput(importOriginal: ImportOriginal) {
  return {
    ...(await importOriginal()),
    recoverMockOutputs: call("recoverMockOutputs"),
    processMockOutput: call("processMockOutput"),
  };
}
export async function mockVerifiedPurge(importOriginal: ImportOriginal) {
  return {
    ...(await importOriginal()),
    purgeWorkspaceStorage: call("purgeWorkspaceStorage"),
    checkWorkspaceInvariants: call("checkWorkspaceInvariants"),
  };
}
export async function mockStorageInventory(importOriginal: ImportOriginal) {
  return {
    ...(await importOriginal()),
    inspectStorageInventory: call("inspectStorageInventory"),
  };
}
/** SSMClient records its options; send records each command and answers through wf().ssmSend. Commands stay real. */
export async function mockClientSsm(importOriginal: ImportOriginal) {
  const real = await importOriginal();
  class SSMClient {
    constructor(options: unknown) {
      wf().ssmOptions.push(options);
    }
    send(command: unknown, ...rest: unknown[]) {
      return wf().ssmSend(command, ...rest);
    }
    destroy() {}
  }
  return { ...real, SSMClient };
}
/** SQSClient records its options; send records each command and answers through wf().sqsSend. Commands stay real. */
export async function mockClientSqs(importOriginal: ImportOriginal) {
  const real = await importOriginal();
  class SQSClient {
    constructor(options: unknown) {
      wf().sqsOptions.push(options);
    }
    send(command: unknown, ...rest: unknown[]) {
      return wf().sqsSend(command, ...rest);
    }
    destroy() {}
  }
  return { ...real, SQSClient };
}

/* ------------------------------------------------------------------ assertions */

/** Every console call of the spies, flattened to text. */
export function consoleText(spies: {
  log: { mock: { calls: unknown[][] } };
  info: { mock: { calls: unknown[][] } };
  warn: { mock: { calls: unknown[][] } };
  error: { mock: { calls: unknown[][] } };
}) {
  return [spies.log, spies.info, spies.warn, spies.error]
    .flatMap((s) => s.mock.calls)
    .map((args) =>
      args
        .map((a) => {
          if (typeof a === "string") return a;
          if (a instanceof Error) return `${a.message} ${a.stack ?? ""}`;
          try {
            return JSON.stringify(a);
          } catch {
            return String(a);
          }
        })
        .join(" "),
    )
    .join("\n");
}

export const MAIN_PREVIEW_JOB = "50000000-0000-4000-8000-000000000101";

/* ------------------------------------------------------------------ pool log reading */

/** Short name of a pool log entry: SQL kind, step marker or sender marker (with its job id). */
export function kindOf(c: QueryCall): string {
  if (isDialogueScan(c))
    return /WHERE NOT recovery_due/i.test(c.text)
      ? "dialogue-wake-scan"
      : "dialogue-recover-scan";
  if (c.text === SEND_MARKER_LOCAL)
    return `send:${String(sentJobId(c.values?.[0]))}`;
  if (c.text === DEPLOYED_SEND_MARKER)
    return `deployed-send:${String(sentJobId(c.values?.[0]))}`;
  if (isStepMarker(c)) return c.text;
  if (isExpire(c)) return "expire";
  if (isClaim(c)) return "claim";
  if (isRecord(c)) return "record";
  if (isRepairScan(c)) return "repair-scan";
  if (isExpiryScan(c)) return "expiry-scan";
  if (isTokenPrune(c)) return "token-prune";
  if (isTxControl(c)) return "tx";
  return `other:${c.text}`;
}
/** The pool log as kinds, without transaction control statements. */
export function flow(pool: FakePool): string[] {
  return pool.calls.map(kindOf).filter((k) => k !== "tx");
}
/** SQL statements only: no markers. */
export function statements(pool: FakePool): QueryCall[] {
  return pool.calls.filter((c) => !/^<<.*>>$/.test(c.text ?? ""));
}

/**
 * A scan row for a job. The scans name the job id column `job_id` (seen in the statement text the
 * code sends); `id` is kept as well, as the spec writes the rows.
 */
export const jobRow = (jobId: string, orgId: string) => ({
  id: jobId,
  job_id: jobId,
  org_id: orgId,
});
