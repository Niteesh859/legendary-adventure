import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createWorkerHandler,
  localDialogueProvider,
  localMockDialogue,
} from "../../../src/handlers/worker.handler.js";
import type { DialogueProvider } from "../../../src/modules/jobs/dialogue-execution.js";
import { mockDialogueProvider } from "../../../src/modules/jobs/dialogue-mock-provider.js";
import { createFakePool } from "../helpers/fake-pool.js";
import {
  DLQ_ARN,
  GEN_ARN,
  record,
  spyConsole,
} from "../helpers/worker.helpers.js";

// Real Gemini dialogue TTS may only be chosen by an explicit local opt-in
// with a key present. These tests never reach the network: the Gemini
// factory is a spy, or the default factory is only constructed.
const local: NodeJS.ProcessEnv = {
  APP_ENV: "dev",
  PROVIDER_MODE: "mock",
  LIVE_GENERATION_ENABLED: "false",
  LOCAL_DIALOGUE_WORKER_ENABLED: "true",
};
const fakeGemini = () => {
  const provider: DialogueProvider = vi.fn(async () => ({
    kind: "non_billable" as const,
  }));
  return { provider, factory: vi.fn((_key: string) => provider) };
};

describe("localDialogueProvider", () => {
  it("uses the mock provider by default", () => {
    const { factory } = fakeGemini();
    expect(localDialogueProvider({}, factory)).toBe(mockDialogueProvider);
    expect(factory).not.toHaveBeenCalled();
  });

  it.each([
    ["a key without the opt-in", { GEMINI_API_KEY: "fixture" }],
    [
      "an explicit mock choice",
      { LOCAL_DIALOGUE_PROVIDER: "mock", GEMINI_API_KEY: "fixture" },
    ],
    ["the opt-in without a key", { LOCAL_DIALOGUE_PROVIDER: "gemini" }],
    [
      "the opt-in with an empty key",
      { LOCAL_DIALOGUE_PROVIDER: "gemini", GEMINI_API_KEY: "" },
    ],
    [
      "a loosely spelled opt-in",
      { LOCAL_DIALOGUE_PROVIDER: "Gemini", GEMINI_API_KEY: "fixture" },
    ],
  ])("keeps the mock with %s", (_, env) => {
    const { factory } = fakeGemini();
    expect(localDialogueProvider(env, factory)).toBe(mockDialogueProvider);
    expect(factory).not.toHaveBeenCalled();
  });

  it("chooses Gemini with the opt-in and a key", () => {
    const { factory, provider } = fakeGemini();
    expect(
      localDialogueProvider(
        { LOCAL_DIALOGUE_PROVIDER: "gemini", GEMINI_API_KEY: "fixture" },
        factory,
      ),
    ).toBe(provider);
    expect(factory).toHaveBeenCalledExactlyOnceWith("fixture");
  });

  it("builds the real adapter by default without calling it", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const provider = localDialogueProvider({
      LOCAL_DIALOGUE_PROVIDER: "gemini",
      GEMINI_API_KEY: "fixture",
    });
    expect(provider).not.toBe(mockDialogueProvider);
    expect(typeof provider).toBe("function");
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

describe("localMockDialogue provider selection", () => {
  it("passes the Gemini choice through every existing guard", () => {
    const { factory } = fakeGemini();
    const dialogue = localMockDialogue(
      {
        ...local,
        LOCAL_DIALOGUE_PROVIDER: "gemini",
        GEMINI_API_KEY: "fixture",
      },
      factory,
    );
    expect(dialogue).toBeDefined();
    expect(factory).toHaveBeenCalledExactlyOnceWith("fixture");
  });

  it("does not build the mock-only default into a Gemini run", () => {
    const { factory } = fakeGemini();
    expect(localMockDialogue({ ...local }, factory)).toBeDefined();
    expect(factory).not.toHaveBeenCalled();
  });

  it.each([
    ["inside a Lambda", { AWS_LAMBDA_FUNCTION_NAME: "worker" }],
    ["outside the dev app", { APP_ENV: "prod" }],
    ["with a real provider mode", { PROVIDER_MODE: "gemini" }],
    ["with live generation on", { LIVE_GENERATION_ENABLED: "true" }],
    ["without the worker opt-in", { LOCAL_DIALOGUE_WORKER_ENABLED: undefined }],
    ["with an invalid ceiling", { LOCAL_DIALOGUE_MAX_MICRO_USD: "0" }],
  ])("never builds Gemini %s", (_, change) => {
    const { factory } = fakeGemini();
    expect(
      localMockDialogue(
        {
          ...local,
          LOCAL_DIALOGUE_PROVIDER: "gemini",
          GEMINI_API_KEY: "fixture",
          ...change,
        },
        factory,
      ),
    ).toBeUndefined();
    expect(factory).not.toHaveBeenCalled();
  });
});

describe("dialogue dead letters", () => {
  const JOB = "50000000-0000-4000-8000-000000000101";
  beforeEach(() => {
    for (const [key, value] of Object.entries({
      APP_ENV: "dev",
      PROVIDER_MODE: "mock",
      LIVE_GENERATION_ENABLED: "false",
      LOCAL_MOCK_WORKER_ENABLED: "true",
      SQS_GENERATION_ARN: GEN_ARN,
      SQS_DLQ_ARN: DLQ_ARN,
      AWS_LAMBDA_FUNCTION_NAME: undefined,
      PHASE4_DEV_PREVIEW: undefined,
    }))
      vi.stubEnv(key, value as string);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  // Migration 0022 returns DEFERRED; the handler passes any disposition through.
  it.each(["DEFERRED", "deferred"])(
    "acknowledges a %s disposition without a refund or an error",
    async (disposition) => {
      const console = spyConsole();
      const fake = createFakePool();
      fake.respond(/billing_details->>'schema_version'='2'/, [
        { "?column?": 1 },
      ]);
      fake.respond(/resolve_dialogue_dead_letter/, [{ disposition }]);
      const run = vi.fn();
      const handler = createWorkerHandler(
        async () => fake.pool as never,
        undefined,
        undefined,
        () => undefined,
        { run, send: vi.fn() },
      );
      const event = {
        Records: [
          record(DLQ_ARN, {
            body: JSON.stringify({ schema_version: 1, job_id: JOB }),
          }),
        ],
      };

      await expect(handler(event)).resolves.toEqual({ status: disposition });

      expect(run).not.toHaveBeenCalled();
      expect(fake.find(/resolve_dialogue_dead_letter/)[0].values).toEqual([
        JOB,
      ]);
      expect(
        fake.find(/resolve_mock_dead_letter|release|refund/i),
      ).toHaveLength(0);
      expect(fake.calls).toHaveLength(2);
      const metric = console.lines().find((line) => line.JobDeadLettered);
      expect(metric).toMatchObject({ JobDeadLettered: 1, DlqHandlerErrors: 0 });
    },
  );
});
