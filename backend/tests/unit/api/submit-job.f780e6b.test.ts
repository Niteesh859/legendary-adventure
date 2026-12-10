/* eslint-disable @typescript-eslint/no-explicit-any -- test fakes and spec-shaped fixtures */
/**
 * Spec Function 9 (Submit job), cases new or changed at commit f780e6b.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { S3Client } from "@aws-sdk/client-s3";
import { SQSClient } from "@aws-sdk/client-sqs";
import { SSMClient } from "@aws-sdk/client-ssm";
import { admissionSettings } from "../../../src/modules/jobs/replay.js";
import type { QueryCall } from "../helpers/fake-pool.js";
import {
  B202,
  JOB,
  ORG,
  PRICE1,
  S,
  asJson,
  buildRoute,
  insertColumns,
  is,
  label,
  noTransaction,
  rolledBack,
  seededPool,
  vBody,
  vInput,
  type Defaults,
} from "../helpers/submit-job.helpers.js";
import {
  DEV_QUEUE,
  E_DEVP,
  E_PROD,
  consoleLines,
  loadHandler,
  setEnv,
  unmockAll,
} from "../helpers/api-preview.helpers.js";

beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

// ---- Baseline additions for f780e6b ----
const RULE_G = "40000000-0000-4000-8000-000000000002";
const NOW = "2026-12-09T12:00:00.000Z";
const TICKET = "2026-12-09T12:01:00.000Z";
const CARD = {
  input_micro_usd_per_million: "500000",
  output_micro_usd_per_million: "9000000",
  valid_until: "2027-01-01T00:00:00Z",
  max_output_tokens: 250,
};
/** PG: shape copied from backend/scripts/local-gemini-pricing.ts. */
const PG = {
  schema_version: 1,
  voices: ["Kore"],
  max_input_bytes: 256,
  max_output_ms: 12_000,
  input_credits_per_thousand: "3",
  input_micro_usd_per_thousand: "0",
  fixed_fee_credits: "0",
  fixed_fee_micro_usd: "0",
  reservation_buffer_bps: 2_500,
  gemini: CARD,
};
/** The pricing statement also selects the rule's provider. */
const PRICE1M = { ...PRICE1, provider: "mock" };
const PRICEG = {
  id: RULE_G,
  model: "gemini-3.8-flash-tts",
  provider: "gemini",
  version: 1,
  credits_per_unit: "60",
  output_ms_per_input_token: 20,
  provider_cost_micro_usd_per_unit: "0",
  estimation_policy: PG,
};
const vgBody = (input: Record<string, unknown> = {}) => ({
  ...vInput({ voice_id: "Kore", ...input }),
  model: "gemini-3.8-flash-tts",
});

const isGeminiSwitch = (c: QueryCall) =>
  /lock_generation_provider/i.test(c.text);
const isAnySwitch = (c: QueryCall) => is.provider(c) || isGeminiSwitch(c);
const sentValue = (c: QueryCall, value: string) =>
  (c.values ?? []).some((v) => String(v) === value) ||
  c.text.includes(`'${value}'`);

/**
 * The provider call answers in the column the statement names
 * (`... AS <name>`), as a database would.
 */
const switchAnswer = (value: boolean | null) => (call: QueryCall) => {
  const column =
    /\)\s*(?:::\w+\s*)?as\s+(\w+)/i.exec(call.text)?.[1] ?? "enabled";
  return [{ [column]: value }];
};

/** seededPool with the mock price carrying its provider, a Gemini switch, and an optional switch answer. */
function pool(d: Defaults & { switchValue?: boolean | null } = {}) {
  const fake = seededPool({ pricing: [PRICE1M], ...d });
  const value = d.switchValue === undefined ? true : d.switchValue;
  fake.respond(isAnySwitch, switchAnswer(value));
  return fake;
}

let awsSends: { mock: { calls: unknown[][] } }[] = [];
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
  awsSends = [
    vi.spyOn(S3Client.prototype, "send"),
    vi.spyOn(SQSClient.prototype, "send"),
    vi.spyOn(SSMClient.prototype, "send"),
  ];
});
afterEach(() => {
  vi.useRealTimers();
  unmockAll();
});
const noAwsCall = () => awsSends.every((spy) => spy.mock.calls.length === 0);

const indexOf = (calls: QueryCall[], pred: (c: QueryCall) => boolean) =>
  calls.findIndex(pred);
const lastIndexOf = (calls: QueryCall[], pred: (c: QueryCall) => boolean) => {
  for (let i = calls.length - 1; i >= 0; i--) if (pred(calls[i])) return i;
  return -1;
};
/** Labels with consecutive repeats of the same label collapsed (several counts or pricing reads). */
const collapsed = (labels: string[]) =>
  labels.filter((l, i) => i === 0 || l !== labels[i - 1]);

const flush = async () => {
  for (let i = 0; i < 5; i++)
    await new Promise((resolve) => setImmediate(resolve));
};

describe("Submit job: admission (f780e6b)", () => {
  it("SJ-02 runs the admission checks in one transaction in the documented order", async () => {
    const fake = pool();
    const { call } = buildRoute({ fake, admission: S() });

    const res = await call();

    expect(res.status).toBe(202);
    const firstBegin = indexOf(fake.calls, is.begin);
    expect(firstBegin).toBeGreaterThan(-1);
    const tx = fake.calls.slice(firstBegin);
    expect(collapsed(tx.map(label))).toEqual([
      "BEGIN",
      "org lock",
      "membership",
      "replay lookup",
      "project read",
      "count",
      "pricing",
      "provider call",
      "job insert",
      "reserve call",
      "COMMIT",
    ]);
    expect(tx.every((c) => c.via === "client")).toBe(true);
    expect(fake.pool.connect).toHaveBeenCalledTimes(1);
    const reserve = tx.find(is.reserve)!;
    expect(sentValue(reserve, JOB)).toBe(true);
    expect(sentValue(reserve, ORG)).toBe(true);
    expect(fake.calls.some(is.rollback)).toBe(false);
  });

  it("SJ-18 admissionSettings refuses deadline minutes 0 and 1441 and reconciling limits 0 and 101", () => {
    const inputs = [
      { JOB_DISPATCH_DEADLINE_MINUTES: "0" },
      { JOB_DISPATCH_DEADLINE_MINUTES: "1441" },
      { MAX_RECONCILING_JOBS_PER_ORG: "0" },
      { MAX_RECONCILING_JOBS_PER_ORG: "101" },
    ];

    const results = inputs.map((env) => admissionSettings.safeParse(env));

    for (const result of results) expect(result.success).toBe(false);
  });

  it("SJ-20 answers 503 UNAVAILABLE when the settings are not loaded, before any transaction", async () => {
    const fake = pool();
    const { call, DISPATCH } = buildRoute({ fake, admission: undefined });

    const res = await call();

    expect(res.status).toBe(503);
    expect(res.body).toEqual({
      error: {
        code: "UNAVAILABLE",
        message: "Admission is unavailable",
        request_id: res.headers["x-request-id"],
      },
    });
    expect(noTransaction(fake)).toBe(true);
    expect(fake.calls.filter((c) => /\bjobs\b/i.test(c.text))).toEqual([]);
    expect(DISPATCH).not.toHaveBeenCalled();
    expect(noAwsCall()).toBe(true);
  });

  it("SJ-52 answers 503 PROVIDER_UNAVAILABLE when the mock switch is false or null, after pricing", async () => {
    for (const switchValue of [false, null]) {
      const fake = pool({ switchValue });
      const { call, DISPATCH } = buildRoute({ fake, admission: S() });

      const res = await call();

      expect(res.status, `switch ${switchValue}`).toBe(503);
      expect(res.body.error.code).toBe("PROVIDER_UNAVAILABLE");
      const switchAt = indexOf(fake.calls, is.provider);
      expect(switchAt).toBeGreaterThan(lastIndexOf(fake.calls, is.pricing));
      expect(lastIndexOf(fake.calls, is.pricing)).toBeGreaterThan(-1);
      expect(fake.calls.some(is.insertJob)).toBe(false);
      expect(fake.calls.some(is.reserve)).toBe(false);
      expect(rolledBack(fake)).toBe(true);
      expect(DISPATCH).not.toHaveBeenCalled();
    }
  });

  it("SJ-55 passes pricing errors through before the provider switch is read", async () => {
    const cases = [
      {
        fake: pool({ switchValue: false, pricing: [] }),
        body: vBody(),
        status: 503,
        code: "PRICING_UNAVAILABLE",
      },
      {
        fake: pool({ switchValue: false }),
        body: vInput({ voice_id: "mock-villain" }),
        status: 400,
        code: "VOICE_UNAVAILABLE",
      },
      {
        fake: pool({ switchValue: false }),
        body: vInput({ text: "a".repeat(4087) }),
        status: 400,
        code: "MODEL_INPUT_LIMIT",
      },
    ];

    for (const { fake, body, status, code } of cases) {
      const { call } = buildRoute({ fake, admission: S() });
      const res = await call(body);

      expect(res.status, code).toBe(status);
      expect(res.body.error.code).toBe(code);
      expect(fake.calls.some(isAnySwitch), code).toBe(false);
      expect(fake.calls.some(is.insertJob)).toBe(false);
      expect(fake.calls.some(is.reserve)).toBe(false);
      expect(rolledBack(fake)).toBe(true);
    }
  });

  it("SJ-89 a Gemini job checks the Gemini switch between pricing and the job insert", async () => {
    const fake = pool({ pricing: [PRICEG] });
    const { call } = buildRoute({ fake, admission: S() });

    const res = await call(vgBody());

    expect(res.status).toBe(202);
    expect(res.body).toEqual(B202);
    const switches = fake.calls.filter(isGeminiSwitch);
    expect(switches.length).toBeGreaterThan(0);
    expect(switches.some((c) => sentValue(c, "gemini"))).toBe(true);
    const switchAt = indexOf(fake.calls, isGeminiSwitch);
    expect(switchAt).toBeGreaterThan(lastIndexOf(fake.calls, is.pricing));
    expect(switchAt).toBeLessThan(indexOf(fake.calls, is.insertJob));
    expect(fake.calls.some(is.provider)).toBe(false);
  });

  it("SJ-90 stores the Gemini price snapshot with the worst-case provider cost", async () => {
    const fake = pool({ pricing: [PRICEG] });
    const { call } = buildRoute({ fake, admission: S() });

    const res = await call(vgBody());

    expect(res.status).toBe(202);
    const insert = fake.calls.find(is.insertJob)!;
    const cols = insertColumns(insert);
    expect(String(cols.pricing_rule_id)).toBe(RULE_G);
    expect(String(cols.pricing_version)).toBe("1");
    const billing = asJson(cols.billing_details);
    expect(billing).toMatchObject({
      provider: "gemini",
      model: "gemini-3.8-flash-tts",
      estimated_credits: "3",
      max_credits: "4",
      estimated_input_units: "83",
      estimated_output_ms: "1660",
      estimated_provider_micro_usd: "151552",
    });
    expect(billing.estimation_policy.gemini).toMatchObject(CARD);
  });

  it("SJ-91 answers 503 PROVIDER_UNAVAILABLE when the Gemini switch is false or null", async () => {
    for (const switchValue of [false, null]) {
      const fake = pool({ pricing: [PRICEG], switchValue });
      const { call, DISPATCH } = buildRoute({ fake, admission: S() });

      const res = await call(vgBody());

      expect(res.status, `switch ${switchValue}`).toBe(503);
      expect(res.body.error.code).toBe("PROVIDER_UNAVAILABLE");
      expect(fake.calls.some(is.insertJob)).toBe(false);
      expect(fake.calls.some(is.reserve)).toBe(false);
      expect(rolledBack(fake)).toBe(true);
      expect(DISPATCH).not.toHaveBeenCalled();
    }
  });

  it("SJ-92 the Gemini provider cost does not depend on the text", async () => {
    const fake = pool({ pricing: [PRICEG] });
    const { call } = buildRoute({ fake, admission: S() });

    const res = await call(vgBody({ text: "Hi", style: undefined }));

    expect(res.status).toBe(202);
    expect(res.body).toEqual({
      job_id: JOB,
      status: "ACCEPTED",
      settlement_status: "RESERVED",
      reserved_credits: "3",
    });
    const billing = asJson(
      insertColumns(fake.calls.find(is.insertJob)!).billing_details,
    );
    expect(billing).toMatchObject({
      estimated_input_units: "2",
      estimated_output_ms: "40",
      estimated_credits: "2",
      max_credits: "3",
      estimated_provider_micro_usd: "151552",
    });
  });

  it("SJ-93 reports a paused provider before a changed estimate", async () => {
    const fake = pool({ switchValue: false });
    const { call } = buildRoute({ fake, admission: S() });

    const res = await call(vBody({ max_authorized_credits: "3" }));

    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe("PROVIDER_UNAVAILABLE");
    expect(fake.calls.some(is.insertJob)).toBe(false);
    expect(rolledBack(fake)).toBe(true);
  });
});

/**
 * DSP and SWITCH: the dispatcher is the `dispatch` option api.handler.ts hands
 * to createApp, read from a fresh import of the handler. The route itself is
 * built with the test's fake pool and settings S, so only the dispatcher is
 * the handler's.
 */
async function handlerDispatch(
  env: Record<string, string | undefined>,
  options: { mockDispatch?: boolean } = {},
) {
  const sendDeployed = vi.fn(async (_job: string) => undefined);
  const localSend = vi.fn(async (_job: string) => undefined);
  const localGenerationSender = vi.fn(() => localSend);
  const runtimeParameter = vi.fn(async (_path: string) => undefined);
  const loaded = await loadHandler(env, {
    mockDispatch: options.mockDispatch,
    queue: { sendDeployedGeneration: sendDeployed, localGenerationSender },
    runtimeParameter,
  });
  const dispatch = loaded.deps().dispatch!;
  const appFactory = ((_log: unknown, deps: any) =>
    loaded.realCreateApp()(loaded.log() as any, deps)) as any;
  return {
    loaded,
    dispatch,
    appFactory,
    sendDeployed,
    localSend,
    runtimeParameter,
  };
}

const dspPool = (d: { record?: unknown } = {}) => {
  const fake = pool();
  fake.respond(is.claim, (call) => {
    const column = /\bas\s+(\w+)\s*$/i.exec(call.text.trim())?.[1] ?? "ticket";
    return [{ [column]: TICKET }];
  });
  fake.respond(is.record, (d.record as any) ?? [{ recorded: true }]);
  return fake;
};
const afterCommitWrites = (calls: QueryCall[]) => {
  const commit = indexOf(calls, is.commit);
  return calls
    .slice(commit + 1)
    .filter((c) => /^\s*(update|delete)\b/i.test(c.text));
};
const argsCarry = (args: unknown[], value: unknown) =>
  args.some(
    (a) =>
      a === value ||
      (a !== null &&
        typeof a === "object" &&
        Object.values(a as object).includes(value)),
  );

describe("Submit job: dispatch (f780e6b)", () => {
  it("SJ-79 answers 202 and logs job_dispatch_deferred when the send fails", async () => {
    const spies = [
      vi.spyOn(console, "log").mockImplementation(() => {}),
      vi.spyOn(console, "warn").mockImplementation(() => {}),
      vi.spyOn(console, "error").mockImplementation(() => {}),
    ];
    const h = await handlerDispatch(E_DEVP);
    h.sendDeployed.mockRejectedValue(new Error("queue-down"));
    const fake = dspPool();
    const { call } = buildRoute({
      fake,
      admission: S(),
      dispatch: h.dispatch,
      appFactory: h.appFactory,
    });

    const res = await call();
    await flush();

    expect(res.status).toBe(202);
    expect(res.body).toEqual(B202);
    expect(h.sendDeployed).toHaveBeenCalledTimes(1);
    const lines = consoleLines(spies);
    expect(
      lines.some((l) => l.includes("job_dispatch_deferred") && l.includes(JOB)),
    ).toBe(true);
    expect(fake.calls.some(is.record)).toBe(false);
    expect(afterCommitWrites(fake.calls)).toEqual([]);
  });

  it("SJ-81 answers 202 and logs job_dispatch_deferred when recording the send fails", async () => {
    const spies = [
      vi.spyOn(console, "log").mockImplementation(() => {}),
      vi.spyOn(console, "warn").mockImplementation(() => {}),
      vi.spyOn(console, "error").mockImplementation(() => {}),
    ];
    const h = await handlerDispatch(E_DEVP);
    const fake = dspPool({ record: new Error("record-failed") });
    const { call } = buildRoute({
      fake,
      admission: S(),
      dispatch: h.dispatch,
      appFactory: h.appFactory,
    });

    const res = await call();
    await flush();

    expect(res.status).toBe(202);
    expect(res.body).toEqual(B202);
    const lines = consoleLines(spies);
    expect(
      lines.some((l) => l.includes("job_dispatch_deferred") && l.includes(JOB)),
    ).toBe(true);
    expect(afterCommitWrites(fake.calls)).toEqual([]);
  });

  it("SJ-94 the dev preview always sends, through sendDeployedGeneration", async () => {
    const h = await handlerDispatch(E_DEVP, { mockDispatch: true });
    const fake = pool();
    const { call } = buildRoute({
      fake,
      admission: S(),
      dispatch: h.dispatch,
      appFactory: h.appFactory,
    });

    const res = await call();
    await flush();

    expect(res.status).toBe(202);
    expect(res.body).toEqual(B202);
    const spy = h.loaded.fakes.dispatchAcceptedJob;
    expect(spy).toHaveBeenCalledTimes(1);
    const args = spy.mock.calls[0];
    expect(argsCarry(args, JOB)).toBe(true);
    expect(argsCarry(args, 60)).toBe(true);
    expect(args).toContain(h.sendDeployed);
    expect(h.localSend).not.toHaveBeenCalled();
    expect(
      h.runtimeParameter.mock.calls.some(([path]) =>
        String(path).includes("config/live-generation-enabled"),
      ),
    ).toBe(false);
  });

  it("SJ-95 prod never sends, whatever the local switch says", async () => {
    const envs = [
      { ...E_PROD, LOCAL_DISPATCH_ENABLED: "true" },
      { ...E_DEVP, PHASE4_DEV_PREVIEW: "false" },
      { ...E_DEVP, LOCAL_PHASE2: "true" },
    ];

    for (const env of envs) {
      const h = await handlerDispatch(env, { mockDispatch: true });
      const fake = pool();
      const { call } = buildRoute({
        fake,
        admission: S(),
        dispatch: h.dispatch,
        appFactory: h.appFactory,
      });

      const res = await call();
      await flush();

      expect(res.status, JSON.stringify(env)).toBe(202);
      expect(res.body).toEqual(B202);
      expect(
        h.loaded.fakes.dispatchAcceptedJob,
        JSON.stringify(env),
      ).not.toHaveBeenCalled();
      expect(h.sendDeployed).not.toHaveBeenCalled();
      expect(h.localSend).not.toHaveBeenCalled();
    }
  });

  async function freshQueue() {
    const sends: { name: string; input: any }[] = [];
    const SQSClientSpy = vi.fn(function (_config: unknown) {
      return {
        send: vi.fn(async (command: any) => {
          sends.push({
            name: command?.constructor?.name,
            input: command?.input,
          });
          return { MessageId: "m-1" };
        }),
        destroy: vi.fn(),
      };
    });
    const readFile = vi.fn(async () => {
      throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
    });
    vi.resetModules();
    setEnv({ SQS_QUEUE_URL: DEV_QUEUE });
    vi.doMock("@aws-sdk/client-sqs", async (importOriginal) => ({
      ...(await importOriginal<any>()),
      SQSClient: SQSClientSpy,
    }));
    vi.doMock("node:fs/promises", async (importOriginal) => {
      const real = await importOriginal<any>();
      return {
        ...real,
        readFile,
        default: { ...(real.default ?? real), readFile },
      };
    });
    const mod = await import(
      "../../../src/integrations/aws/local-generation-queue.js"
    );
    return { mod, sends, SQSClientSpy, readFile };
  }

  it("SJ-96 sendDeployedGeneration sends one message to SQS_QUEUE_URL", async () => {
    const q = await freshQueue();

    await expect(q.mod.sendDeployedGeneration(JOB)).resolves.toBeUndefined();

    const messages = q.sends.filter((s) => s.name === "SendMessageCommand");
    expect(messages).toHaveLength(1);
    expect(messages[0].input.QueueUrl).toBe(DEV_QUEUE);
    expect(messages[0].input.MessageBody).toBe(
      '{"schema_version":1,"job_id":"8d3f0000-0000-4000-8000-0000000041c7"}',
    );
    expect(q.sends.filter((s) => s.name === "GetQueueUrlCommand")).toEqual([]);
    expect(q.readFile).not.toHaveBeenCalled();
  });

  it("SJ-97 sendDeployedGeneration makes one client on its first send and keeps it", async () => {
    const q = await freshQueue();
    const beforeFirst = q.SQSClientSpy.mock.calls.length;

    await q.mod.sendDeployedGeneration(JOB);
    const afterFirst = q.SQSClientSpy.mock.calls.length;
    await q.mod.sendDeployedGeneration(JOB);

    expect(beforeFirst).toBe(0);
    expect(afterFirst).toBe(1);
    expect(q.SQSClientSpy).toHaveBeenCalledTimes(1);
    expect(q.SQSClientSpy.mock.calls[0][0]).toMatchObject({ maxAttempts: 1 });
    expect(q.sends.filter((s) => s.name === "SendMessageCommand")).toHaveLength(
      2,
    );
  });
});
