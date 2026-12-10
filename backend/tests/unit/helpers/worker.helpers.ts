import { expect, vi } from "vitest";

/**
 * Shared values and small tools for the Worker Lambda unit tests
 * (functions 15 to 22 of the unit test specifications).
 */

export const GEN_ARN =
  "arn:aws:sqs:ap-southeast-2:111111111111:film-assets-dev-generation";
export const DLQ_ARN =
  "arn:aws:sqs:ap-southeast-2:111111111111:film-assets-dev-generation-dlq";

export const JOB_7 = "50000000-0000-4000-8000-000000000007";
export const ORG = "20000000-0000-4000-8000-000000000002";
export const ORG2 = "20000000-0000-4000-8000-000000000003";
/** J(1) .. J(8) = 50000000-0000-4000-8000-00000000010n */
export const J = (n: number) => `50000000-0000-4000-8000-00000000010${n}`;

export const SCHED = Object.freeze({
  source: "film-assets.scheduler",
  schema_version: 1,
  environment: "dev",
});
export const sched = (overrides: Record<string, unknown> = {}) => ({
  ...SCHED,
  ...overrides,
});

export const BODY_7 = JSON.stringify({ schema_version: 1, job_id: JOB_7 });

export function record(arn: string, overrides: Record<string, unknown> = {}) {
  return {
    messageId: "m-0007",
    eventSource: "aws:sqs",
    eventSourceARN: arn,
    body: BODY_7,
    ...overrides,
  };
}
export const MAIN = () => ({ Records: [record(GEN_ARN)] });
export const DLQ = () => ({ Records: [record(DLQ_ARN)] });

/** A record whose body is an enumerable getter that notes when it is read. */
export function bodySpyRecord(arn: string) {
  const spy = { bodyRead: false };
  const rec: Record<string, unknown> = {
    messageId: "m-0007",
    eventSource: "aws:sqs",
    eventSourceARN: arn,
  };
  Object.defineProperty(rec, "body", {
    enumerable: true,
    configurable: true,
    get() {
      spy.bodyRead = true;
      return BODY_7;
    },
  });
  return { rec, spy };
}

/** Every setting the worker reads; any key not given is unset. */
export const ENV_KEYS = [
  "APP_ENV",
  "SQS_GENERATION_ARN",
  "SQS_DLQ_ARN",
  "PROVIDER_MODE",
  "LIVE_GENERATION_ENABLED",
  "AWS_LAMBDA_FUNCTION_NAME",
  "LOCAL_DISPATCH_MAINTENANCE",
  "LOCAL_DISPATCH_ENABLED",
  "DISPATCH_COOLDOWN_SECONDS",
  "DISPATCH_MAINTENANCE_BATCH",
] as const;
export type WorkerEnv = Partial<Record<(typeof ENV_KEYS)[number], string>>;

/** Env E (AWS). */
export const ENV_E: WorkerEnv = Object.freeze({
  APP_ENV: "dev",
  SQS_GENERATION_ARN: GEN_ARN,
  SQS_DLQ_ARN: DLQ_ARN,
  PROVIDER_MODE: "mock",
  LIVE_GENERATION_ENABLED: "false",
  AWS_LAMBDA_FUNCTION_NAME: "film-assets-dev-worker",
});

/** Env L (local stack): E without AWS_LAMBDA_FUNCTION_NAME, with the maintenance switch on. */
export const ENV_L: WorkerEnv = Object.freeze({
  ...ENV_E,
  AWS_LAMBDA_FUNCTION_NAME: undefined,
  LOCAL_DISPATCH_MAINTENANCE: "true",
});

/** Sets exactly the given worker settings in process.env; every other worker key is unset. Restored by vi.unstubAllEnvs. */
export function setEnv(env: WorkerEnv) {
  for (const key of ENV_KEYS) vi.stubEnv(key, env[key]);
}

export type WorkerHandler = (
  event: unknown,
  context?: unknown,
) => Promise<unknown>;

/** Resets the module registry and imports a fresh worker handler (fresh localPool and localSend). */
export async function loadWorker() {
  vi.resetModules();
  const mod = await import("../../../src/handlers/worker.handler.js");
  const handler = mod.handler as unknown as WorkerHandler;
  return { mod, handler, call: (event: unknown) => handler(event, {}) };
}

export type Outcome =
  | { kind: "resolved"; value: unknown }
  | { kind: "rejected"; error: unknown };

/** Awaits a promise and reports how it settled. */
export async function settle(promise: Promise<unknown>): Promise<Outcome> {
  try {
    return { kind: "resolved", value: await promise };
  } catch (error) {
    return { kind: "rejected", error };
  }
}

/**
 * "Rejects with X" (spec, worker baselines): the promise rejects with an Error whose message is exactly X,
 * and never resolves to a value.
 */
export function expectRejectedWith(outcome: Outcome, message: string) {
  expect(outcome.kind).toBe("rejected");
  if (outcome.kind !== "rejected") return;
  expect(outcome.error).toBeInstanceOf(Error);
  expect((outcome.error as Error).message).toBe(message);
}

export function errorMessage(outcome: Outcome) {
  if (outcome.kind !== "rejected") return undefined;
  return outcome.error instanceof Error
    ? outcome.error.message
    : String(outcome.error);
}

/** Silent spies on console.log/info/warn/error. */
export function spyConsole() {
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const info = vi.spyOn(console, "info").mockImplementation(() => {});
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const totalCalls = () =>
    log.mock.calls.length +
    info.mock.calls.length +
    warn.mock.calls.length +
    error.mock.calls.length;
  /** Log lines: console.log calls with one string argument, JSON-parsed (unparsable → raw string). */
  const lines = () =>
    log.mock.calls
      .filter((args) => args.length === 1 && typeof args[0] === "string")
      .map((args) => {
        try {
          return JSON.parse(args[0] as string) as Record<string, unknown>;
        } catch {
          return args[0] as unknown as Record<string, unknown>;
        }
      });
  const summaryLines = () =>
    lines().filter(
      (l) => l && typeof l === "object" && l.event === "dispatch_maintenance",
    );
  return { log, info, warn, error, totalCalls, lines, summaryLines };
}

/** Zero counts as the repair fake resolves them. */
export const ZERO_COUNTS = Object.freeze({
  expired: 0,
  sent: 0,
  deferred: 0,
  skipped: 0,
});
