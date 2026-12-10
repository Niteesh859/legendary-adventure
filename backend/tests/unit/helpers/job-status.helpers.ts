/* eslint-disable @typescript-eslint/no-explicit-any -- test fakes and spec-shaped fixtures */
import { vi } from "vitest";
import { configure as serverlessExpress } from "@codegenie/serverless-express";
import { createApp } from "../../../src/app.js";
import {
  apiEvent,
  lambdaContext,
  parseResponse,
  BASE_CLAIMS,
  BASE_ENV,
  type EventOptions,
} from "./apigw.js";
import type { FakePool } from "./fake-pool.js";

/**
 * Builds an API Gateway v2 handler around createApp() with the dependencies the
 * Job status Setup asks for: the claims reader returns the event's claims, the
 * database opener returns the fake pool, the admission loader returns nothing
 * (as in AWS), and the dispatcher and link signer are spies.
 */
export function jobStatusHandler(fake: FakePool) {
  let currentEvent: ReturnType<typeof apiEvent> | undefined;
  const deps = {
    currentClaims: () =>
      (currentEvent?.requestContext as any)?.authorizer?.jwt?.claims,
    issuer: BASE_ENV.COGNITO_ISSUER,
    clientId: BASE_ENV.COGNITO_CLIENT_ID,
    scope: "film-assets/access",
    database: vi.fn(async () => fake.pool as any),
    admission: vi.fn(async () => undefined),
    dispatch: vi.fn(async () => undefined),
    signWav: vi.fn(async () => "https://signed.example/never"),
  };
  const proxy = serverlessExpress({
    app: createApp(() => undefined, deps),
    respondWithErrors: false,
  });
  const call = async (options: EventOptions) => {
    currentEvent = apiEvent({ claims: BASE_CLAIMS, ...options });
    return parseResponse(await (proxy as any)(currentEvent, lambdaContext));
  };
  return { deps, call };
}
