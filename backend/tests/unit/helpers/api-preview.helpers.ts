/* eslint-disable @typescript-eslint/no-explicit-any -- test fakes and spec-shaped fixtures */
/**
 * Shared fakes for the f780e6b API cases that need a freshly imported
 * backend/src/handlers/api.handler.ts (Startup SU-*, Submit job SJ-79, SJ-81,
 * SJ-94, SJ-95) or a fresh local-generation-queue.ts (SJ-96, SJ-97).
 *
 * loadHandler() resets the module registry, sets the environment of the case,
 * registers the fakes with vi.doMock and imports the handler. It wraps
 * createApp (calling the real one) so the test can read the helpers the
 * handler hands to the router (database opener, admission loader, dispatcher)
 * without reading the handler's code.
 */
import { vi } from "vitest";
import type { Phase2Dependencies } from "../../../src/phase2/api.js";
import {
  apiEvent,
  lambdaContext,
  parseResponse,
  type EventOptions,
} from "./apigw.js";
import {
  CLAIMS,
  DB_URL,
  KEY_FILE,
  STARTUP_VARS,
  makeStartupFakes,
  type StartupFakes,
} from "./startup.helpers.js";

export const DEV_QUEUE =
  "https://sqs.ap-southeast-2.amazonaws.com/111111111111/film-assets-dev-generation";
export const PROD_QUEUE =
  "https://sqs.ap-southeast-2.amazonaws.com/111111111111/film-assets-prod-generation";
export const KEYRING_JSON = JSON.stringify({
  current: 1,
  keys: { "1": "ab".repeat(32) },
});

/** Variables the f780e6b cases name on top of startup.helpers' STARTUP_VARS. */
export const PREVIEW_VARS = [
  "APP_ENV",
  "PHASE4_DEV_PREVIEW",
  "SQS_QUEUE_URL",
  "LOCAL_GENERATION_QUEUE_NAME",
] as const;

/** E_AWS of the Startup baseline (prod, the worked example). */
export const E_AWS: Record<string, string> = {
  SSM_PARAMETER_PREFIX: "/film-assets/prod",
  APP_ENV: "prod",
  PHASE4_DEV_PREVIEW: "false",
  COGNITO_ISSUER: "http://127.0.0.1:5001",
  COGNITO_CLIENT_ID: "film-local",
  S3_BUCKET_NAME: "film-test-assets",
  SQS_QUEUE_URL: PROD_QUEUE,
  AWS_LAMBDA_FUNCTION_NAME: "film-assets-prod-api",
};
/** E_DEV of the Startup baseline (the dev preview). */
export const E_DEV: Record<string, string> = {
  ...E_AWS,
  SSM_PARAMETER_PREFIX: "/film-assets/dev",
  APP_ENV: "dev",
  PHASE4_DEV_PREVIEW: "true",
  SQS_QUEUE_URL: DEV_QUEUE,
  AWS_LAMBDA_FUNCTION_NAME: "film-assets-dev-api",
};
/** E_LOCAL of the Startup baseline. */
export const E_LOCAL: Record<string, string> = {
  LOCAL_PHASE2: "true",
  COGNITO_ISSUER: "http://127.0.0.1:5001",
  COGNITO_CLIENT_ID: "film-local",
};
/** E_DEVP of the Submit job baseline (Cognito settings added so the module loads as in Lambda). */
export const E_DEVP: Record<string, string> = {
  AWS_LAMBDA_FUNCTION_NAME: "film-assets-dev-api",
  APP_ENV: "dev",
  SSM_PARAMETER_PREFIX: "/film-assets/dev",
  PHASE4_DEV_PREVIEW: "true",
  SQS_QUEUE_URL: DEV_QUEUE,
  COGNITO_ISSUER: "http://127.0.0.1:5001",
  COGNITO_CLIENT_ID: "film-local",
};
/** E_PROD of the Submit job baseline. */
export const E_PROD: Record<string, string> = {
  AWS_LAMBDA_FUNCTION_NAME: "film-assets-prod-api",
  APP_ENV: "prod",
  SSM_PARAMETER_PREFIX: "/film-assets/prod",
  PHASE4_DEV_PREVIEW: "false",
  COGNITO_ISSUER: "http://127.0.0.1:5001",
  COGNITO_CLIENT_ID: "film-local",
};

/** Removes every variable any case names, then sets the given ones (undefined = unset). */
export function setEnv(env: Record<string, string | undefined>) {
  for (const key of [...STARTUP_VARS, ...PREVIEW_VARS])
    vi.stubEnv(key, undefined as unknown as string);
  for (const [key, value] of Object.entries(env))
    vi.stubEnv(key, value as unknown as string);
}

export const SRC = {
  app: "../../../src/app.js",
  handler: "../../../src/handlers/api.handler.js",
  dispatch: "../../../src/modules/jobs/dispatch.js",
  queue: "../../../src/integrations/aws/local-generation-queue.js",
  runtime: "../../../src/integrations/aws/runtime-settings.js",
} as const;
const MODULES = [
  "@aws-sdk/client-ssm",
  "@aws-sdk/client-sqs",
  "pg",
  "node:fs/promises",
  SRC.app,
  SRC.dispatch,
  SRC.queue,
  SRC.runtime,
];
/** vi.doUnmock for every module loadHandler may mock. */
export function unmockAll() {
  for (const name of MODULES) vi.doUnmock(name);
}

export type PreviewFakes = StartupFakes & {
  /** Every readFile call made through node:fs/promises. */
  fileReads: () => string[];
  /** For each SSM send: the command's input, its second argument, and whether the signal was aborted at call time. */
  ssmCalls: { input: any; options: any; abortedAtCall: boolean | undefined }[];
  /** SSM GetParameter answers: by name suffix; an Error is thrown. */
  ssmAnswer: (name: string) => unknown;
};

/** Startup fakes plus an SSM fake that answers by Name, as the Startup setup describes. */
export function makePreviewFakes(): PreviewFakes {
  const fakes = makeStartupFakes();
  const ssmCalls: PreviewFakes["ssmCalls"] = [];
  const out: PreviewFakes = {
    ...fakes,
    fileReads: () => fakes.readFile.mock.calls.map(([path]) => String(path)),
    ssmCalls,
    ssmAnswer: (name: string) => {
      if (name.endsWith("secrets/database-url"))
        return { Parameter: { Value: DB_URL } };
      if (name.endsWith("secrets/job-digest/keyring"))
        return { Parameter: { Value: KEYRING_JSON } };
      return { Parameter: {} };
    },
  };
  fakes.ssmSend.mockImplementation(async (command: any, options?: any) => {
    ssmCalls.push({
      input: command?.input,
      options,
      abortedAtCall: options?.abortSignal?.aborted,
    });
    const answer = out.ssmAnswer(String(command?.input?.Name ?? ""));
    if (answer instanceof Error) throw answer;
    return answer;
  });
  fakes.readFile.mockImplementation(async (path: unknown): Promise<any> => {
    const name = String(path);
    if (name === KEY_FILE) return KEYRING_JSON;
    if (name.endsWith("/emulator_credentials"))
      return "[default]\naws_access_key_id = test-access-key\naws_secret_access_key = test-secret-key\n";
    if (name.endsWith("/ca.pem")) return Buffer.from("test-certificate");
    throw Object.assign(new Error("ENOENT: " + name), { code: "ENOENT" });
  });
  return out;
}

/** An error named like an AWS SDK error. */
export const namedError = (name: string, message: string) =>
  Object.assign(new Error(message), { name });

export type LoadOptions = {
  fakes?: PreviewFakes;
  /** Mock dispatchAcceptedJob with fakes.dispatchAcceptedJob. */
  mockDispatch?: boolean;
  /** Replace local-generation-queue.ts exports with these spies. */
  queue?: { sendDeployedGeneration: any; localGenerationSender: any };
  /** Replace runtimeParameter (keeping the real deployedDevPreview). */
  runtimeParameter?: any;
};

export async function loadHandler(
  env: Record<string, string | undefined>,
  options: LoadOptions = {},
) {
  const fakes = options.fakes ?? makePreviewFakes();
  vi.resetModules();
  setEnv(env);
  vi.doMock("@aws-sdk/client-ssm", async (importOriginal) => ({
    ...(await importOriginal<any>()),
    SSMClient: fakes.SSMClient,
  }));
  vi.doMock("@aws-sdk/client-sqs", async (importOriginal) => ({
    ...(await importOriginal<any>()),
    SQSClient: fakes.SQSClient,
  }));
  vi.doMock("pg", async (importOriginal) => {
    const real = await importOriginal<any>();
    return {
      ...real,
      Pool: fakes.Pool,
      default: { ...(real.default ?? real), Pool: fakes.Pool },
    };
  });
  vi.doMock("node:fs/promises", async (importOriginal) => {
    const real = await importOriginal<any>();
    return {
      ...real,
      readFile: fakes.readFile,
      default: { ...(real.default ?? real), readFile: fakes.readFile },
    };
  });
  const createAppCalls: { log: unknown; deps: Phase2Dependencies }[] = [];
  let realCreateApp: any;
  vi.doMock(SRC.app, async (importOriginal) => {
    const real = await importOriginal<typeof import("../../../src/app.js")>();
    realCreateApp = real.createApp;
    return {
      ...real,
      createApp: vi.fn((log: any, deps: any) => {
        createAppCalls.push({ log, deps });
        return real.createApp(log, deps);
      }),
    };
  });
  if (options.mockDispatch)
    vi.doMock(SRC.dispatch, async (importOriginal) => ({
      ...(await importOriginal<any>()),
      dispatchAcceptedJob: fakes.dispatchAcceptedJob,
    }));
  if (options.queue) {
    const queue = options.queue;
    vi.doMock(SRC.queue, async (importOriginal) => ({
      ...(await importOriginal<any>()),
      sendDeployedGeneration: queue.sendDeployedGeneration,
      localGenerationSender: queue.localGenerationSender,
    }));
  }
  if (options.runtimeParameter) {
    const runtimeParameter = options.runtimeParameter;
    vi.doMock(SRC.runtime, async (importOriginal) => ({
      ...(await importOriginal<any>()),
      runtimeParameter,
    }));
  }
  const mod = await import("../../../src/handlers/api.handler.js");
  const call = async (event: EventOptions) =>
    parseResponse(
      await (mod.handler as any)(
        apiEvent({ claims: CLAIMS, ...event }),
        lambdaContext,
      ),
    );
  const deps = () => {
    const last = createAppCalls[createAppCalls.length - 1];
    if (!last) throw new Error("createApp was not called by api.handler.ts");
    return last;
  };
  return {
    mod,
    fakes,
    call,
    createAppCalls,
    /** The helpers api.handler.ts handed to createApp. */
    deps: () => deps().deps,
    /** The log function api.handler.ts handed to createApp. */
    log: () => deps().log,
    /** The real createApp (not the spy). */
    realCreateApp: () =>
      realCreateApp as typeof import("../../../src/app.js").createApp,
  };
}

/** All console output so far, one string per call. */
export function consoleLines(spies: { mock: { calls: unknown[][] } }[]) {
  return spies.flatMap((spy) =>
    spy.mock.calls.map((args) =>
      args.map((a) => (typeof a === "string" ? a : safeJson(a))).join(" "),
    ),
  );
}
function safeJson(value: unknown) {
  try {
    return value instanceof Error
      ? `${value.name}: ${value.message}`
      : JSON.stringify(value);
  } catch {
    return String(value);
  }
}
