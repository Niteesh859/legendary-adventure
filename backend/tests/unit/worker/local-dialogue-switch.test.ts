import type { Pool } from "pg";
import { describe, expect, it } from "vitest";
import { localMockDialogue } from "../../../src/handlers/worker.handler.js";

// The dialogue executor may only run on a developer machine, with mock
// providers and live generation switched off, and only when asked for.
const local: NodeJS.ProcessEnv = {
  APP_ENV: "dev",
  PROVIDER_MODE: "mock",
  LIVE_GENERATION_ENABLED: "false",
  LOCAL_DIALOGUE_WORKER_ENABLED: "true",
};

describe("localMockDialogue", () => {
  it("returns a runner and wake sender when every local switch is set", () => {
    const dialogue = localMockDialogue({ ...local });
    expect(dialogue).toBeDefined();
    expect(typeof dialogue!.run).toBe("function");
    expect(typeof dialogue!.send).toBe("function");
  });

  it.each([
    ["inside a Lambda", { AWS_LAMBDA_FUNCTION_NAME: "worker" }],
    [
      "in the deployed dev preview",
      {
        AWS_LAMBDA_FUNCTION_NAME: "worker",
        SSM_PARAMETER_PREFIX: "/film-assets/dev",
        PHASE4_DEV_PREVIEW: "true",
      },
    ],
    ["outside the dev app", { APP_ENV: "prod" }],
    ["with a real provider", { PROVIDER_MODE: "gemini" }],
    ["with live generation on", { LIVE_GENERATION_ENABLED: "true" }],
    ["with live generation unset", { LIVE_GENERATION_ENABLED: undefined }],
    ["without the opt-in", { LOCAL_DIALOGUE_WORKER_ENABLED: undefined }],
    ["with a loose opt-in", { LOCAL_DIALOGUE_WORKER_ENABLED: "1" }],
    ["with a zero ceiling", { LOCAL_DIALOGUE_MAX_MICRO_USD: "0" }],
    ["with a negative ceiling", { LOCAL_DIALOGUE_MAX_MICRO_USD: "-1" }],
    ["with a non-numeric ceiling", { LOCAL_DIALOGUE_MAX_MICRO_USD: "5e6" }],
    [
      "with a ceiling past bigint",
      { LOCAL_DIALOGUE_MAX_MICRO_USD: "10000000000000000000" },
    ],
  ])("stays off %s", (_, change) => {
    expect(localMockDialogue({ ...local, ...change })).toBeUndefined();
  });

  it("accepts an explicit positive ceiling", () => {
    expect(
      localMockDialogue({ ...local, LOCAL_DIALOGUE_MAX_MICRO_USD: "1" }),
    ).toBeDefined();
  });

  it("refuses to run with a lease longer than the reconciliation window", () => {
    const dialogue = localMockDialogue({
      ...local,
      WORKER_LEASE_SECONDS: "600",
      TTS_RECONCILIATION_MINUTES: "9",
    })!;
    // The configuration is read before the database is touched.
    expect(() => dialogue.run({} as Pool, "job")).toThrow(
      "Invalid mock execution configuration",
    );
  });
});
