/* eslint-disable @typescript-eslint/no-explicit-any -- test fakes and spec-shaped fixtures */
import { expect, vi } from "vitest";
import type { QueryCall } from "./fake-pool.js";
import { DLQ_ARN, ENV_KEYS, GEN_ARN, spyConsole } from "./worker.helpers.js";

/**
 * Shared values and fakes for functions 31 to 37 of the unit test specifications
 * (dead letter, expired leases, settle unknown jobs, delete files, clean up stray files,
 * check balances). Every value here comes from the specification's baselines.
 */

// ---------------------------------------------------------------- ids

export const ORG = "20000000-0000-4000-8000-000000000002";
/** J(n) = 50000000-0000-4000-8000-00000000010n */
export const J1 = "50000000-0000-4000-8000-000000000101";
export const J2 = "50000000-0000-4000-8000-000000000102";
export const J3 = "50000000-0000-4000-8000-000000000103";
export const J4 = "50000000-0000-4000-8000-000000000104";
export const A1 = "60000000-0000-4000-8000-000000000101";
export const A2 = "60000000-0000-4000-8000-000000000102";
export const A3 = "60000000-0000-4000-8000-000000000103";
export const AS1 = "70000000-0000-4000-8000-000000000101";
export const P1 = "30000000-0000-4000-8000-000000000101";

// ---------------------------------------------------------------- env

/** Settings the worker reads that ENV_KEYS does not cover. */
export const EXTRA_KEYS = [
  "LOCAL_MOCK_WORKER_ENABLED",
  "SSM_PARAMETER_PREFIX",
  "PHASE4_DEV_PREVIEW",
  "LOCAL_PHASE2",
  "TTS_RECONCILIATION_MINUTES",
  "WORKER_LEASE_SECONDS",
  "S3_BUCKET_NAME",
] as const;
type AnyKey = (typeof ENV_KEYS)[number] | (typeof EXTRA_KEYS)[number];
export type FullEnv = Partial<Record<AnyKey, string | undefined>>;

/** Sets exactly the given settings; every other worker key is unset. Undone by vi.unstubAllEnvs. */
export function setWorkerEnv(env: FullEnv) {
  for (const key of [...ENV_KEYS, ...EXTRA_KEYS]) vi.stubEnv(key, env[key]);
}

/** Env E of Function 18 (AWS dev stack without the preview). */
export const ENV_E: FullEnv = Object.freeze({
  APP_ENV: "dev",
  SQS_GENERATION_ARN: GEN_ARN,
  SQS_DLQ_ARN: DLQ_ARN,
  PROVIDER_MODE: "mock",
  LIVE_GENERATION_ENABLED: "false",
  AWS_LAMBDA_FUNCTION_NAME: "film-assets-dev-worker",
  SSM_PARAMETER_PREFIX: "/film-assets/dev",
  PHASE4_DEV_PREVIEW: "false",
});

/** Env P of Function 31 (deployed dev preview). */
export const ENV_P_DLQ: FullEnv = Object.freeze({
  AWS_LAMBDA_FUNCTION_NAME: "film-assets-dev-worker",
  APP_ENV: "dev",
  SSM_PARAMETER_PREFIX: "/film-assets/dev",
  PHASE4_DEV_PREVIEW: "true",
  SQS_GENERATION_ARN: GEN_ARN,
  SQS_DLQ_ARN: DLQ_ARN,
});

/** Env LW of Function 31 (local worker). */
export const ENV_LW: FullEnv = Object.freeze({
  APP_ENV: "dev",
  PROVIDER_MODE: "mock",
  LIVE_GENERATION_ENABLED: "false",
  LOCAL_MOCK_WORKER_ENABLED: "true",
  SQS_GENERATION_ARN: GEN_ARN,
  SQS_DLQ_ARN: DLQ_ARN,
});

/** Env L of Function 18 (local maintenance on). */
export const ENV_L_MAINT: FullEnv = Object.freeze({
  ...ENV_E,
  AWS_LAMBDA_FUNCTION_NAME: undefined,
  LOCAL_DISPATCH_MAINTENANCE: "true",
});

/** Env P of Function 37 (deployed dev preview, maintenance). */
export const ENV_P_MAINT: FullEnv = Object.freeze({
  ...ENV_E,
  PHASE4_DEV_PREVIEW: "true",
});

// ---------------------------------------------------------------- clock

/** Freezes Date (Date.now and new Date) at ms; timers stay real. Undo with vi.useRealTimers(). */
export function freezeClock(ms: number) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(ms);
}

// ---------------------------------------------------------------- SQL helpers

export const isTxControl = (c: QueryCall) =>
  /^\s*(begin|commit|rollback)\b/i.test(c.text ?? "");

/** Statements other than BEGIN, COMMIT, ROLLBACK and the store markers. */
export const realStatements = (calls: QueryCall[]) =>
  calls.filter((c) => !isTxControl(c) && !isStoreEntry(c));

/**
 * The output column name the statement gives to `fn(...)`: the alias after the call
 * (with or without AS, after an optional ::cast), read from the SQL text the code sends.
 */
export function aliasOf(text: string, fn: string): string | undefined {
  const start = new RegExp(`${fn}\\s*\\(`, "i").exec(text);
  if (!start) return undefined;
  let i = start.index + start[0].length;
  let depth = 1;
  while (i < text.length && depth > 0) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")") depth--;
    i++;
  }
  const rest = text.slice(i);
  const m = /^\s*(?:::\s*[\w\s]+?)?\s*(?:as\s+)?"?([a-z_][a-z0-9_]*)"?/i.exec(
    rest,
  );
  if (!m) return undefined;
  const word = m[1].toLowerCase();
  if (
    [
      "from",
      "where",
      "and",
      "or",
      "limit",
      "order",
      "group",
      "union",
      "as",
      "on",
      "join",
    ].includes(word)
  )
    return undefined;
  return m[1];
}

/**
 * One answer row for a call of SQL function `fn`: the value under the alias the statement uses,
 * under the function's own name (Postgres' default column name) and under the extra names given.
 */
export function fnRow(
  call: QueryCall,
  fn: string,
  value: unknown,
  extra: string[] = [],
) {
  const row: Record<string, unknown> = { [fn]: value };
  for (const name of extra) row[name] = value;
  const alias = aliasOf(call.text ?? "", fn);
  if (alias) row[alias] = value;
  return row;
}

/** True when the statement's values include v (as given or as a string), or the text holds it as a literal. */
export function sends(c: QueryCall | undefined, v: unknown) {
  if (!c) return false;
  const values = c.values ?? [];
  if (values.some((x) => x === v || String(x) === String(v))) return true;
  return typeof v === "string"
    ? (c.text ?? "").includes(v)
    : (c.text ?? "").includes(String(v));
}

// ---------------------------------------------------------------- store call log

export const STORE_MARK = "<<store>>";
export const isStoreEntry = (c: QueryCall) =>
  (c.text ?? "").startsWith(STORE_MARK);
/** Store calls are logged into the fake pool's `calls` so order across the two can be asserted. */
export function storeEntry(op: string, args: unknown[]): QueryCall {
  return { text: `${STORE_MARK} ${op}`, values: args, via: "pool" };
}
export const storeOp = (c: QueryCall) =>
  isStoreEntry(c) ? (c.text ?? "").slice(STORE_MARK.length + 1) : undefined;

export type Listed = { key: string; bytes: number; modified: Date };

/**
 * A fake PurgeStore / InventoryStore. `lists[prefix]` is a queue of answers for list(prefix, ...);
 * an empty queue answers []. `remove` and `verifyUnversioned` resolve unless `fail` says otherwise.
 */
export function makeStore(
  log: QueryCall[],
  opts: {
    lists?: Record<string, Listed[][]>;
    pages?: ({ objects: Listed[]; next?: string } | Error)[];
    removeFails?: Record<string, Error>;
    verifyFails?: Error;
  } = {},
) {
  const lists: Record<string, Listed[][]> = {};
  for (const [k, v] of Object.entries(opts.lists ?? {})) lists[k] = [...v];
  const pages = [...(opts.pages ?? [])];
  const store = {
    verifyUnversioned: vi.fn(async () => {
      log.push(storeEntry("verifyUnversioned", []));
      if (opts.verifyFails) throw opts.verifyFails;
    }),
    list: vi.fn(async (prefix: string, limit: number) => {
      log.push(storeEntry("list", [prefix, limit]));
      const queue = lists[prefix];
      return queue && queue.length ? queue.shift()! : [];
    }),
    remove: vi.fn(async (key: string) => {
      log.push(storeEntry("remove", [key]));
      const failure = opts.removeFails?.[key];
      if (failure) throw failure;
    }),
    page: vi.fn(async (after: string | undefined, limit: number) => {
      log.push(storeEntry("page", [after, limit]));
      const next = pages.length ? pages.shift()! : { objects: [] };
      if (next instanceof Error) throw next;
      return next;
    }),
  };
  const openStore = vi.fn(async () => store);
  return { store, openStore };
}

// ---------------------------------------------------------------- console lines

export type Line = Record<string, unknown>;
export function metricLines(c: ReturnType<typeof spyConsole>): Line[] {
  return c
    .lines()
    .filter((l) => l !== null && typeof l === "object" && "_aws" in l);
}

/** METRIC0 / METRIC1 of Function 31. */
export const DLQ_METRIC = (errors: 0 | 1) => ({
  _aws: {
    Timestamp: expectAnyNumber(),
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
  Environment: "dev",
  JobDeadLettered: 1,
  DlqHandlerErrors: errors,
});
function expectAnyNumber() {
  return expect.any(Number);
}

// ---------------------------------------------------------------- module loading

export const MOD = {
  handler: "../../../src/handlers/worker.handler.js",
  client: "../../../src/database/client.js",
  runtime: "../../../src/integrations/aws/runtime-settings.js",
  queue: "../../../src/integrations/aws/local-generation-queue.js",
  outputStore: "../../../src/integrations/aws/local-output-store.js",
  mockOutput: "../../../src/modules/jobs/mock-output.js",
  mockExecution: "../../../src/modules/jobs/mock-execution.js",
  dispatch: "../../../src/modules/jobs/dispatch.js",
  verifiedPurge: "../../../src/modules/jobs/verified-purge.js",
  inventory: "../../../src/modules/jobs/storage-inventory.js",
} as const;

export const unmockAll = () => {
  for (const path of Object.values(MOD)) vi.doUnmock(path);
};

type Fn = (...args: any[]) => any;
export type CreateWorkerHandler = (
  ...args: any[]
) => (event: unknown, context?: unknown) => Promise<unknown>;

/** Spies for the outside services; none of them may reach a real service. */
export function outsideSpies(pool: unknown) {
  return {
    createPool: vi.fn<Fn>(() => pool),
    runtimeParameter: vi.fn<Fn>(async () => "false"),
    previewGemini: vi.fn<Fn>(async () => undefined),
    deployedPool: vi.fn<Fn>(async () => pool),
  };
}

/**
 * Fresh worker module with the database client and the runtime settings mocked
 * (deployedDevPreview stays real). For the dead-letter branch (functions 31 and 32).
 */
export async function loadDlqHandler(spies: ReturnType<typeof outsideSpies>) {
  vi.resetModules();
  vi.doMock(MOD.client, async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    createPool: spies.createPool,
  }));
  vi.doMock(MOD.runtime, async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    runtimeParameter: spies.runtimeParameter,
    previewGemini: spies.previewGemini,
    deployedPool: spies.deployedPool,
  }));
  const mod = (await import(
    "../../../src/handlers/worker.handler.js"
  )) as unknown as {
    createWorkerHandler: CreateWorkerHandler;
  };
  return mod.createWorkerHandler;
}

/** Canned step answers of the hand-off harness (zeros; inventory REPORT0 of Answer the scheduler). */
export const OUT0 = { completed: 0, deferred: 0 };
export const REC0 = { requeued: 0, reconciling: 0, refunded: 0, skipped: 0 };
export const COUNTS0 = { expired: 0, sent: 0, deferred: 0, skipped: 0 };
export const PUR0 = { projects: 0, assetsPending: 0, cleaned: 0, deferred: 0 };
export const REPORT0 = {
  objects: "0",
  bytes: "0",
  orphans: "0",
  retained_mismatches: "0",
  completed_at: "2026-12-09T12:00:01.000Z",
};
export const INV0 = { complete: true, report: REPORT0 };
export const INVAR0 = {
  wallet_mismatches: 0,
  budget_mismatches: 0,
  unknown_attempts: 0,
  pending_assets: 0,
  pending_projects: 0,
};

export type StepParts = {
  output?: unknown;
  recovery?: unknown;
  counts?: unknown;
  purge?: unknown;
  inventory?: unknown;
  invariants?: unknown;
};

/**
 * Hand-off harness of Function 33: the six step functions module-mocked to resolve canned parts,
 * every other export real; the pool openers and SSM faked. Returns the spies and a handler built
 * with createWorkerHandler(() => POOL, openStore, openStore).
 */
export async function loadHandoff(pool: unknown, parts: StepParts = {}) {
  const outside = outsideSpies(pool);
  const steps = {
    recoverMockOutputs: vi.fn<Fn>(async () => parts.output ?? OUT0),
    recoverMockExecutions: vi.fn<Fn>(async () => parts.recovery ?? REC0),
    repairAcceptedJobs: vi.fn<Fn>(async () => parts.counts ?? COUNTS0),
    purgeWorkspaceStorage: vi.fn<Fn>(async () => parts.purge ?? PUR0),
    inspectStorageInventory: vi.fn<Fn>(async () => parts.inventory ?? INV0),
    checkWorkspaceInvariants: vi.fn<Fn>(async () => parts.invariants ?? INVAR0),
  };
  const fakeStore = {
    put: vi.fn(async () => undefined),
    read: vi.fn(async () => undefined),
    verifyUnversioned: vi.fn(async () => undefined),
    list: vi.fn(async () => []),
    remove: vi.fn(async () => undefined),
    page: vi.fn(async () => ({ objects: [] })),
  };
  const openStore = vi.fn(async () => fakeStore);
  const queue = {
    localSqs: vi.fn<Fn>(async () => ({ send: vi.fn() })),
    localGenerationSender: vi.fn<Fn>(() => vi.fn(async () => undefined)),
    sendDeployedGeneration: vi.fn<Fn>(async () => undefined),
  };

  vi.resetModules();
  vi.doMock(MOD.client, async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    createPool: outside.createPool,
  }));
  vi.doMock(MOD.runtime, async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    runtimeParameter: outside.runtimeParameter,
    previewGemini: outside.previewGemini,
    deployedPool: outside.deployedPool,
  }));
  vi.doMock(MOD.queue, async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    ...queue,
  }));
  vi.doMock(MOD.outputStore, async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    localOutputStore: vi.fn(() => openStore),
    deployedOutputStore: vi.fn(async () => fakeStore),
  }));
  vi.doMock(MOD.mockOutput, async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    recoverMockOutputs: steps.recoverMockOutputs,
  }));
  vi.doMock(MOD.mockExecution, async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    recoverMockExecutions: steps.recoverMockExecutions,
  }));
  vi.doMock(MOD.dispatch, async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    repairAcceptedJobs: steps.repairAcceptedJobs,
  }));
  vi.doMock(MOD.verifiedPurge, async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    purgeWorkspaceStorage: steps.purgeWorkspaceStorage,
    checkWorkspaceInvariants: steps.checkWorkspaceInvariants,
  }));
  vi.doMock(MOD.inventory, async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    inspectStorageInventory: steps.inspectStorageInventory,
  }));
  const mod = (await import(
    "../../../src/handlers/worker.handler.js"
  )) as unknown as {
    createWorkerHandler: CreateWorkerHandler;
  };
  const run = mod.createWorkerHandler(() => pool, openStore, openStore);
  return { run, steps, outside, openStore };
}
