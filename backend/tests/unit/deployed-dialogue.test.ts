import type { Pool } from "pg";
import { afterEach, expect, test, vi } from "vitest";
import { createFakePool } from "./helpers/fake-pool.js";

const fakes = vi.hoisted(() => ({
  deployedPool: vi.fn(),
  deployedDialogueEnabled: vi.fn(),
  runtimeParameter: vi.fn(),
  transport: vi.fn(),
}));

vi.mock("../../src/integrations/aws/runtime-settings.js", async (original) => ({
  ...(await original<
    typeof import("../../src/integrations/aws/runtime-settings.js")
  >()),
  deployedPool: fakes.deployedPool,
  deployedDialogueEnabled: fakes.deployedDialogueEnabled,
  runtimeParameter: fakes.runtimeParameter,
}));

vi.mock("../../src/integrations/gemini/tts.js", async (original) => ({
  ...(await original<typeof import("../../src/integrations/gemini/tts.js")>()),
  geminiDialogueTts: () => fakes.transport,
}));

const job = "891343b0-6efb-44c9-b629-008367463a33";
const org = "aa51ef75-b1fb-4b5b-a84f-f78b925f4263";
const attempt = "ab853d42-3ef5-4b51-9512-8efdb9d995a4";
const token = "d80c75af-0dd5-4911-bbf2-7d02f361e8db";
const queue = "arn:aws:sqs:ap-southeast-2:111111111111:test-generation";

async function worker() {
  vi.stubEnv("APP_ENV", "dev");
  vi.stubEnv("AWS_LAMBDA_FUNCTION_NAME", "film-assets-dev-worker");
  vi.stubEnv("SSM_PARAMETER_PREFIX", "/film-assets/dev");
  vi.stubEnv("PHASE4_DEV_PREVIEW", "true");
  vi.stubEnv("LOCAL_PHASE2", undefined);
  vi.stubEnv("SQS_GENERATION_ARN", queue);
  vi.resetModules();
  const fake = createFakePool();
  fake
    .respond(/SELECT 1 FROM jobs/, [{}])
    .respond(/SELECT org_id FROM jobs/, [{ org_id: org }])
    .respond(/claim_dialogue_output/, [{ output: null }]);
  fakes.deployedPool.mockResolvedValue(fake.pool as unknown as Pool);
  const { handler } = await import("../../src/handlers/worker.handler.js");
  return {
    fake,
    run: () =>
      handler({
        Records: [
          {
            eventSource: "aws:sqs",
            eventSourceARN: queue,
            body: JSON.stringify({ schema_version: 1, job_id: job }),
          },
        ],
      }),
  };
}

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

test("paused dialogue still looks for stored output", async () => {
  fakes.deployedDialogueEnabled.mockResolvedValue(false);
  const { fake, run } = await worker();

  await expect(run()).resolves.toEqual({ status: "skipped" });
  expect(fake.find(/begin_dialogue_call/)).toHaveLength(0);
  expect(fake.find(/claim_dialogue_output/)).toHaveLength(1);
  expect(fakes.runtimeParameter).not.toHaveBeenCalled();
});

test.each([
  {
    scenario: "paid gate closes",
    enabled: false,
    lateBy: 0,
    contacted: false,
  },
  {
    scenario: "UTC rate or month expires during SSM reads",
    enabled: true,
    lateBy: 5_000,
    contacted: false,
  },
  {
    scenario: "less than one provider timeout remains",
    enabled: true,
    lateBy: -10_000,
    contacted: false,
  },
  {
    scenario: "the fence allows the entire provider timeout",
    enabled: true,
    lateBy: -30_000,
    contacted: true,
  },
])(
  "$scenario after the durable claim",
  async ({ enabled, lateBy, contacted }) => {
    const cutoff = new Date("2027-01-01T00:00:00Z");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(cutoff.getTime() - 60_000);
    fakes.deployedDialogueEnabled
      .mockResolvedValueOnce(true)
      .mockImplementationOnce(async () => {
        vi.setSystemTime(cutoff.getTime() + lateBy);
        return enabled;
      });
    fakes.runtimeParameter.mockResolvedValue("fixture-key");
    fakes.transport.mockResolvedValue({ kind: "unknown" });
    const { fake, run } = await worker();
    fake
      .respond(/begin_dialogue_call/, [
        {
          claim: {
            attempt_id: attempt,
            token,
            ordinal: 0,
            policy: { gemini: { modeled_output_tokens: 16384 } },
            call: { start_turn: 0, end_turn: 1, max_output_tokens: 200 },
            input: {
              speakers: [{ id: "ana", voice_id: "Kore" }],
              turns: [{ speaker: "ana", text: "Fixture line" }],
            },
          },
        },
      ])
      .respond(/SELECT org_id, billing_details/, [
        { org_id: org, model: "gemini-3.8-flash-tts", ready: "0" },
      ])
      .respond(/SELECT least\(j.lease_expires_at/, [{ cutoff }])
      .respond(/record_dialogue_call/, [{ status: "refunded" }]);

    await expect(run()).resolves.toEqual({ status: "refunded" });
    expect(fake.find(/begin_dialogue_call/)[0].values).toEqual([
      job,
      180,
      "10000000",
    ]);
    expect(fake.find(/record_dialogue_call/)[0].values).toEqual([
      job,
      attempt,
      token,
      0,
      contacted ? "unknown" : "non_billable",
      null,
      null,
      15,
    ]);
    expect(fakes.deployedDialogueEnabled.mock.calls).toEqual([[org], [org]]);
    const fence = fake.find(/SELECT least\(j.lease_expires_at/);
    if (!enabled) expect(fence).toHaveLength(0);
    else {
      expect(fence[0].values).toEqual([job, attempt, token, 0]);
      expect(fence[0].text).toContain("a.budget_month + interval '1 month'");
    }
    expect(fakes.transport).toHaveBeenCalledTimes(contacted ? 1 : 0);
  },
);
