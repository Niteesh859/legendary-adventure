/* eslint-disable @typescript-eslint/no-explicit-any -- test fakes */
import type { Pool } from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dispatchAdmittedJob } from "../../src/modules/jobs/admitted-dispatch.js";
import { approximateCountRevision } from "../../src/integrations/gemini/local-count.js";
import { createFakePool } from "./helpers/fake-pool.js";
import type { Phase2Dependencies } from "../../src/phase2/api.js";

const ORG = "20000000-0000-4000-8000-000000000002";
const JOB = "50000000-0000-4000-8000-000000000101";
const TICKET = "2026-12-09T12:01:00.000Z";

const hold = vi.hoisted(() => ({
  deps: undefined as any,
  SEND: undefined as any,
  DEPLOYED_SEND: vi.fn(async (_jobId: string) => {}),
  PARAMETER: vi.fn(),
}));
vi.mock("../../src/app.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/app.js")>();
  return {
    ...real,
    createApp: (log: any, deps: any) => {
      hold.deps = deps;
      return real.createApp(log, deps);
    },
  };
});
vi.mock("../../src/integrations/aws/local-generation-queue.js", async () => {
  const { vi: v } = await import("vitest");
  hold.SEND = v.fn(async (_jobId: string) => {});
  return {
    localGenerationSender: () => (jobId: string) => hold.SEND(jobId),
    sendDeployedGeneration: hold.DEPLOYED_SEND,
  };
});
vi.mock("../../src/integrations/aws/runtime-settings.js", async (original) => {
  const real =
    await original<
      typeof import("../../src/integrations/aws/runtime-settings.js")
    >();
  return {
    ...real,
    runtimeParameter: hold.PARAMETER,
    deployedDialogueEnabled: (orgId: string) =>
      real.deployedDialogueEnabled(orgId, hold.PARAMETER),
  };
});

function wakePool(ticket: string | null = TICKET) {
  const fake = createFakePool();
  fake.respond(/claim_dialogue_wake/, [{ ticket }]);
  fake.respond(/record_dialogue_wake/, [{ record_dialogue_wake: true }]);
  fake.respond(/claim_mock_dispatch/, [{ ticket }]);
  fake.respond(/record_mock_dispatch/, [{ record_mock_dispatch: true }]);
  return fake;
}

beforeEach(() => {
  vi.unstubAllEnvs();
  hold.SEND?.mockReset();
  hold.SEND?.mockResolvedValue(undefined);
  hold.DEPLOYED_SEND.mockClear();
  hold.PARAMETER.mockReset();
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("dispatchAdmittedJob", () => {
  it("wakes a dialogue job through claim_dialogue_wake", async () => {
    const fake = wakePool();
    const send = vi.fn(async () => {});
    const outcome = await dispatchAdmittedJob(
      fake.pool as unknown as Pool,
      { org_id: ORG, job_id: JOB },
      send,
      60,
      "dialogue",
    );
    expect(outcome).toBe("sent");
    expect(send).toHaveBeenCalledExactlyOnceWith(JOB);
    expect(fake.find(/claim_dialogue_wake/)[0].values).toEqual([JOB, 60]);
    expect(fake.find(/record_dialogue_wake/)[0].values).toEqual([JOB, TICKET]);
    expect(fake.find(/mock_dispatch/)).toHaveLength(0);
  });

  it("keeps the mock dispatch path for other jobs", async () => {
    const fake = wakePool();
    const send = vi.fn(async () => {});
    expect(
      await dispatchAdmittedJob(
        fake.pool as unknown as Pool,
        { org_id: ORG, job_id: JOB },
        send,
        60,
      ),
    ).toBe("sent");
    expect(fake.find(/claim_mock_dispatch/)[0].values).toEqual([ORG, JOB, 60]);
    expect(fake.find(/dialogue_wake/)).toHaveLength(0);
  });

  it("skips the send when the wake is not claimable (paused or cooling down)", async () => {
    const fake = wakePool(null);
    const send = vi.fn(async () => {});
    expect(
      await dispatchAdmittedJob(
        fake.pool as unknown as Pool,
        { org_id: ORG, job_id: JOB },
        send,
        60,
        "dialogue",
      ),
    ).toBe("skipped");
    expect(send).not.toHaveBeenCalled();
    expect(fake.find(/record_dialogue_wake/)).toHaveLength(0);
  });

  it("reports a failed send as deferred without recording it", async () => {
    const fake = wakePool();
    expect(
      await dispatchAdmittedJob(
        fake.pool as unknown as Pool,
        { org_id: ORG, job_id: JOB },
        async () => {
          throw new Error("queue down");
        },
        60,
        "dialogue",
      ),
    ).toBe("deferred");
    expect(fake.find(/record_dialogue_wake/)).toHaveLength(0);
  });
});

async function loadHandler(env: Record<string, string | undefined>) {
  for (const key of [
    "LOCAL_PHASE2",
    "LOCAL_DISPATCH_ENABLED",
    "AWS_LAMBDA_FUNCTION_NAME",
    "APP_ENV",
    "SSM_PARAMETER_PREFIX",
    "PHASE4_DEV_PREVIEW",
    "GEMINI_COUNT_API_KEY",
    "GEMINI_API_KEY",
    "DISPATCH_COOLDOWN_SECONDS",
  ])
    vi.stubEnv(key, env[key] as string);
  vi.resetModules();
  hold.deps = undefined;
  await import("../../src/handlers/api.handler.js");
  return hold.deps as {
    dispatch: (
      pool: unknown,
      org: string,
      job: string,
      kind?: "dialogue",
    ) => Promise<void>;
    dialogue?: { executionReady?: boolean; settings: unknown };
    openDialogue: Phase2Dependencies["openDialogue"];
  };
}
const local = { LOCAL_PHASE2: "true", LOCAL_DISPATCH_ENABLED: "true" };

describe("the API handler's dialogue wiring", () => {
  it("offers dialogue estimates and admission on the local stack", async () => {
    const deps = await loadHandler(local);
    expect(deps.dialogue?.executionReady).toBe(true);
    expect(deps.dialogue?.settings).toMatchObject({
      counterRevision: approximateCountRevision,
    });
  });

  it("leaves dialogue off in a Lambda", async () => {
    const deps = await loadHandler({
      ...local,
      AWS_LAMBDA_FUNCTION_NAME: "film-api",
    });
    expect(deps.dialogue).toBeUndefined();
  });

  it("sends the first dialogue wake right after admission", async () => {
    const deps = await loadHandler(local);
    const fake = wakePool();
    await deps.dispatch(fake.pool, ORG, JOB, "dialogue");
    expect(hold.SEND).toHaveBeenCalledExactlyOnceWith(JOB);
    expect(fake.find(/claim_dialogue_wake/)[0].values).toEqual([JOB, 60]);
    expect(fake.find(/claim_mock_dispatch/)).toHaveLength(0);
  });

  it("still uses the mock dispatch for schema 1 jobs", async () => {
    const deps = await loadHandler(local);
    const fake = wakePool();
    await deps.dispatch(fake.pool, ORG, JOB);
    expect(fake.find(/claim_mock_dispatch/)).toHaveLength(1);
    expect(fake.find(/dialogue_wake/)).toHaveLength(0);
  });

  it("respects the local dispatch switch", async () => {
    const deps = await loadHandler({
      ...local,
      LOCAL_DISPATCH_ENABLED: "false",
    });
    const fake = wakePool();
    await deps.dispatch(fake.pool, ORG, JOB, "dialogue");
    expect(fake.calls).toHaveLength(0);
    expect(hold.SEND).not.toHaveBeenCalled();
  });

  it("throws so the router logs a deferred dispatch when the send fails", async () => {
    const deps = await loadHandler(local);
    hold.SEND.mockRejectedValue(new Error("queue down"));
    await expect(
      deps.dispatch(wakePool().pool, ORG, JOB, "dialogue"),
    ).rejects.toThrow("Generation send deferred");
  });

  it("admits dialogue only for the configured dev organization and wakes the deployed queue", async () => {
    const deps = await loadHandler({
      AWS_LAMBDA_FUNCTION_NAME: "film-api",
      APP_ENV: "dev",
      SSM_PARAMETER_PREFIX: "/film-assets/dev",
      PHASE4_DEV_PREVIEW: "true",
    });
    hold.PARAMETER.mockResolvedValueOnce("false").mockResolvedValueOnce(ORG);
    await expect(deps.openDialogue?.(ORG)).resolves.toBeUndefined();
    hold.PARAMETER.mockResolvedValueOnce("true").mockResolvedValueOnce(
      "disabled",
    );
    await expect(deps.openDialogue?.(ORG)).resolves.toBeUndefined();
    expect(hold.PARAMETER.mock.calls).toEqual([
      ["config/gemini-dialogue-enabled"],
      ["config/gemini-dialogue-org"],
      ["config/gemini-dialogue-enabled"],
      ["config/gemini-dialogue-org"],
    ]);
    hold.PARAMETER.mockResolvedValueOnce("true")
      .mockResolvedValueOnce(ORG)
      .mockResolvedValueOnce("counter-fixture-key");
    await expect(deps.openDialogue?.(ORG)).resolves.toMatchObject({
      executionReady: true,
      requireFullOutputExposure: true,
    });
    expect(hold.PARAMETER.mock.calls.slice(4)).toEqual([
      ["config/gemini-dialogue-enabled"],
      ["config/gemini-dialogue-org"],
      ["secrets/gemini-count-api-key"],
    ]);
    const fake = wakePool();
    await deps.dispatch(fake.pool, ORG, JOB, "dialogue");
    expect(fake.find(/claim_dialogue_wake/)[0].values).toEqual([JOB, 60]);
    expect(hold.DEPLOYED_SEND).toHaveBeenCalledExactlyOnceWith(JOB);
    expect(hold.SEND).not.toHaveBeenCalled();
  });
});
