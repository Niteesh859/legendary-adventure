import { configure as serverlessExpress } from "@codegenie/serverless-express";
import { readFile } from "node:fs/promises";
import { AsyncLocalStorage } from "node:async_hooks";
import { z } from "zod";
import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";
import { createApp } from "../app.js";
import { signWav } from "../phase2/wav.js";
import { createPool } from "../database/client.js";

import type { AdmissionConfig } from "../modules/jobs/admission.js";
import { admissionSettings } from "../modules/jobs/replay.js";
import { dispatchAcceptedJob } from "../modules/jobs/dispatch.js";
import { dispatchSettings } from "../modules/jobs/dispatch-settings.js";
import { localGenerationSender } from "../integrations/aws/local-generation-queue.js";

const localKeys = z.object({
  current: z.number().int().positive().max(2_147_483_647),
  keys: z.record(
    z.string().regex(/^[1-9][0-9]{0,9}$/),
    z.string().regex(/^[0-9a-f]{64}$/),
  ),
});

async function localAdmission(): Promise<AdmissionConfig | undefined> {
  if (
    process.env.LOCAL_PHASE2 !== "true" ||
    process.env.AWS_LAMBDA_FUNCTION_NAME
  )
    return undefined;
  const settings = admissionSettings.safeParse(process.env);
  if (!settings.success) return undefined;
  try {
    const { current, keys } = localKeys.parse(
      JSON.parse(await readFile("/local-job-digests.json", "utf8")),
    );
    const versions = new Map(
      Object.entries(keys).map(([version, key]) => [
        Number(version),
        Buffer.from(key, "hex"),
      ]),
    );
    if (versions.has(current))
      return { settings: settings.data, digests: { current, keys: versions } };
  } catch {
    // Missing or invalid mock configuration leaves admission disabled.
  }
  return undefined;
}

const eventSchema = z.object({
  requestContext: z.object({
    authorizer: z.object({ jwt: z.object({ claims: z.unknown() }) }),
  }),
});
const invocation = new AsyncLocalStorage<unknown>();
let opening: Promise<ReturnType<typeof createPool> | undefined> | undefined;

async function openDatabase() {
  if (process.env.LOCAL_PHASE2 === "true") {
    const localUrl =
      "postgres://film_runtime:film_runtime@postgres:5432/film_local";
    return createPool(localUrl);
  }
  const prefix = process.env.SSM_PARAMETER_PREFIX;
  if (
    !process.env.AWS_LAMBDA_FUNCTION_NAME ||
    !prefix ||
    !/^\/film-assets\/(?:dev|prod)$/.test(prefix)
  )
    return undefined;
  const ssm = new SSMClient({});
  try {
    const result = await ssm.send(
      new GetParameterCommand({
        Name: prefix + "/secrets/database-url",
        WithDecryption: true,
      }),
    );
    return result.Parameter?.Value
      ? createPool(result.Parameter.Value)
      : undefined;
  } finally {
    ssm.destroy();
  }
}
const sendGeneration = localGenerationSender("container");

const proxy = serverlessExpress({
  app: createApp(undefined, {
    currentClaims: () =>
      eventSchema.safeParse(invocation.getStore()).data?.requestContext
        .authorizer.jwt.claims,
    issuer: process.env.COGNITO_ISSUER ?? "",
    clientId: process.env.COGNITO_CLIENT_ID ?? "",
    scope: process.env.COGNITO_API_SCOPE ?? "film-assets/access",
    signWav,
    admission: localAdmission,
    dispatch: async (pool, org_id, job_id) => {
      if (
        process.env.LOCAL_PHASE2 !== "true" ||
        process.env.AWS_LAMBDA_FUNCTION_NAME
      )
        return;
      const config = dispatchSettings(process.env);
      if (config.LOCAL_DISPATCH_ENABLED !== "true") return;
      const outcome = await dispatchAcceptedJob(
        pool,
        { org_id, job_id },
        sendGeneration,
        config.DISPATCH_COOLDOWN_SECONDS,
      );
      if (outcome === "deferred") throw new Error("Generation send deferred");
    },
    database: async () => {
      opening ??= openDatabase();
      try {
        const pool = await opening;
        if (!pool) opening = undefined;
        return pool;
      } catch {
        opening = undefined;
        return undefined;
      }
    },
  }),
  respondWithErrors: false,
});
export const handler = (...args: Parameters<typeof proxy>) =>
  invocation.run(args[0], () => proxy(...args));
