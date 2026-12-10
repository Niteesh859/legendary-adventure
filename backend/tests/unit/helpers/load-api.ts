/* eslint-disable @typescript-eslint/no-explicit-any -- test fakes and spec-shaped fixtures */
import { vi } from "vitest";
import {
  apiEvent,
  lambdaContext,
  parseResponse,
  BASE_ENV,
  type EventOptions,
} from "./apigw.js";

/**
 * api.handler.ts reads COGNITO_* and builds the app at import time, so each test
 * sets its env with vi.stubEnv, then loads a fresh copy with loadApiHandler().
 *
 * To give the handler a fake pool, the calling test file must mock
 * "../../../src/database/client.js" (see README) so createPool returns it, and set
 * LOCAL_PHASE2=true (the handler then opens the local database via createPool).
 */
export function stubEnv(env: Record<string, string | undefined>) {
  for (const [key, value] of Object.entries(env))
    vi.stubEnv(key, value as string);
}

export async function loadApiHandler(
  env: Record<string, string | undefined> = {},
) {
  stubEnv({
    ...BASE_ENV,
    LOCAL_PHASE2: "true",
    AWS_LAMBDA_FUNCTION_NAME: undefined,
    ...env,
  });
  vi.resetModules();
  const mod = await import("../../../src/handlers/api.handler.js");
  const call = async (options: EventOptions) =>
    parseResponse(await (mod.handler as any)(apiEvent(options), lambdaContext));
  return { handler: mod.handler, call };
}
