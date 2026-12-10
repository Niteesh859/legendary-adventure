/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars -- test fakes and spec-shaped fixtures */
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { admissionRequest } from "../../../src/modules/jobs/contracts.js";
import {
  admissionSettings,
  equalDigest,
} from "../../../src/modules/jobs/replay.js";
import { dispatchAcceptedJob } from "../../../src/modules/jobs/dispatch.js";
import { SQSClient } from "@aws-sdk/client-sqs";
import { S3Client } from "@aws-sdk/client-s3";
import { SSMClient } from "@aws-sdk/client-ssm";
import {
  B202,
  JOB,
  K1,
  K2,
  KEY,
  KEYRING1,
  KEYRING2,
  KEYRING3,
  MEENA_ORG,
  ORG,
  OTHER_USER,
  P1,
  P2,
  PRICE2,
  RULE,
  STYLE,
  TEXT,
  USER,
  asJson,
  buildRoute,
  digestOf,
  insertColumns,
  is,
  jrow,
  label,
  noTransaction,
  rolledBack,
  seededPool,
  sent,
  settingsFor,
  startsWithWrite,
  vBody,
  vInput,
} from "../helpers/submit-job.helpers.js";

// Reset spies and stubbed env before each test (the unit-test package ran
// with restoreMocks and unstubEnvs switched on).
beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

// ---- Module mocks used only by the SWITCH and DSP cases (SJ-75 to SJ-81) ----
const hold = vi.hoisted(() => ({
  handlerDeps: undefined as any,
  SEND: undefined as any,
}));
vi.mock("../../../src/app.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../../src/app.js")>();
  return {
    ...real,
    createApp: (log: any, deps: any) => {
      // The handler passes signWav; the test's own route builder does not.
      if (deps?.signWav) hold.handlerDeps = deps;
      return real.createApp(log, deps);
    },
  };
});
vi.mock("../../../src/modules/jobs/dispatch.js", async (importOriginal) => {
  const real =
    await importOriginal<
      typeof import("../../../src/modules/jobs/dispatch.js")
    >();
  return { ...real, dispatchAcceptedJob: vi.fn(real.dispatchAcceptedJob) };
});
vi.mock("../../../src/integrations/aws/local-generation-queue.js", async () => {
  const { vi: v } = await import("vitest");
  hold.SEND = v.fn(async (_jobId: string) => ({}));
  return {
    localGenerationSender: () => (jobId: string) => hold.SEND(jobId),
    generationSender: v.fn(),
    localSqs: v.fn(),
  };
});

/** The dispatch option exactly as api.handler.ts builds it. */
async function handlerDispatch() {
  if (!hold.handlerDeps) await import("../../../src/handlers/api.handler.js");
  return hold.handlerDeps.dispatch as (
    pool: any,
    org: string,
    job: string,
  ) => Promise<void>;
}
const dispatchMock = vi.mocked(dispatchAcceptedJob);

// Spec Setup: "Outside SJ-75 to SJ-81 no SQS call is expected; no S3 or SSM call is
// expected in any case." Every AWS SDK v3 send is spied on (and refused, so nothing
// leaves the machine); the queue sender itself is the SEND spy above.
let aws: { sqs: any; s3: any; ssm: any };
const DISPATCH_IDS = ["SJ-75", "SJ-76", "SJ-78", "SJ-79", "SJ-80", "SJ-81"];

let logs: { log: any; warn: any; error: any };
const logged = (needle: string) =>
  [logs.log, logs.warn, logs.error].some((spy) =>
    spy.mock.calls.some((args: unknown[]) =>
      args.map(String).join(" ").includes(needle),
    ),
  );

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-09T12:00:00.000Z"));
  const refuse = async () => {
    throw new Error("unexpected AWS call in a unit test");
  };
  aws = {
    sqs: vi
      .spyOn(SQSClient.prototype as any, "send")
      .mockImplementation(refuse),
    s3: vi.spyOn(S3Client.prototype as any, "send").mockImplementation(refuse),
    ssm: vi
      .spyOn(SSMClient.prototype as any, "send")
      .mockImplementation(refuse),
  };
  logs = {
    log: vi.spyOn(console, "log").mockImplementation(() => {}),
    warn: vi.spyOn(console, "warn").mockImplementation(() => {}),
    error: vi.spyOn(console, "error").mockImplementation(() => {}),
  };
});
afterEach(() => {
  const name = expect.getState().currentTestName ?? "";
  expect(aws.s3).not.toHaveBeenCalled();
  expect(aws.ssm).not.toHaveBeenCalled();
  if (!DISPATCH_IDS.some((id) => name.startsWith(id))) {
    expect(aws.sqs).not.toHaveBeenCalled();
    expect(hold.SEND?.mock.calls.length ?? 0).toBe(0);
  }
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const expectError = (
  res: any,
  status: number,
  code: string,
  message?: string,
) => {
  expect(res.status).toBe(status);
  expect(res.body.error.code).toBe(code);
  if (message) expect(res.body.error.message).toBe(message);
  expect(res.body.error.request_id).toBe(res.headers["x-request-id"]);
};
const insertOf = (fake: ReturnType<typeof seededPool>) => {
  const inserts = fake.find(/insert\s+into\s+jobs/i);
  expect(inserts).toHaveLength(1);
  return insertColumns(inserts[0]);
};

// ========================= Admission =========================

test("SJ-01 happy path answers 202 with exactly the four B202 keys", async () => {
  const { call } = buildRoute();

  const res = await call();

  expect(res.status).toBe(202);
  expect(res.body).toEqual(B202);
  expect(Object.keys(res.body).sort()).toEqual([
    "job_id",
    "reserved_credits",
    "settlement_status",
    "status",
  ]);
  expect(typeof res.body.reserved_credits).toBe("string");
});

test("SJ-02 runs every check in one transaction in the documented order", async () => {
  const { fake, call } = buildRoute();

  const res = await call();

  expect(res.status).toBe(202);
  const firstBegin = fake.calls.findIndex(is.begin);
  const before = fake.calls.slice(0, firstBegin).map(label);
  expect(before).toContain("membership");
  const tx = fake.calls.slice(firstBegin);
  expect(tx.every((c) => c.via === "client")).toBe(true);
  // Spec: "count statement(s)" and "pricing statement(s)": one or more of each, in a row.
  const steps = tx
    .map(label)
    .filter(
      (l, i, all) =>
        !(i > 0 && all[i - 1] === l && (l === "count" || l === "pricing")),
    );
  expect(steps).toEqual([
    "BEGIN",
    "org lock",
    "membership",
    "replay lookup",
    "project read",
    "count",
    "provider call",
    "pricing",
    "job insert",
    "reserve call",
    "COMMIT",
  ]);
  const reserve = tx.find(is.reserve)!;
  expect(sent(reserve, JOB) && sent(reserve, ORG)).toBe(true);
  expect(fake.calls.some(is.rollback)).toBe(false);
});

test("SJ-03 admissionRequest accepts max_authorized_credits 1 and 9223372036854775807 with every digit", () => {
  const values = ["1", "9223372036854775807"];

  const results = values.map((v) =>
    admissionRequest.safeParse(vBody({ max_authorized_credits: v })),
  );

  results.forEach((r, i) => {
    expect(r.success).toBe(true);
    const value = r.data!.max_authorized_credits as unknown;
    // Spec: "data.max_authorized_credits is 1n, then 9223372036854775807n with every
    // digit kept. If the schema keeps a string, compare the digits and report".
    if (typeof value === "bigint") expect(value).toBe(BigInt(values[i]));
    else {
      expect(typeof value).toBe("string");
      expect(value).toBe(values[i]);
    }
  });
});

test("SJ-04 admissionRequest rejects max_authorized_credits 0 and 9223372036854775808", () => {
  const values = ["0", "9223372036854775808"];

  const results = values.map(
    (v) =>
      admissionRequest.safeParse(vBody({ max_authorized_credits: v })).success,
  );

  expect(results).toEqual([false, false]);
});

test("SJ-05 admissionRequest rejects a sign, decimals or a JSON number", () => {
  const values: unknown[] = ["+4", "-4", "4.0", "4.5", 4];

  const results = values.map(
    (v) =>
      admissionRequest.safeParse(vBody({ max_authorized_credits: v })).success,
  );

  expect(results).toEqual([false, false, false, false, false]);
});

test("SJ-07 the largest amount goes through the route with every digit", async () => {
  const { fake, call } = buildRoute();

  const res = await call(
    vBody({ max_authorized_credits: "9223372036854775807" }),
  );

  expect(res.status).toBe(202);
  expect(res.body).toEqual(B202);
  const cols = insertOf(fake);
  expect(String(cols.max_authorized_credits)).toBe("9223372036854775807");
  expect(String(cols.reserved_credits)).toBe("4");
});

test("SJ-09 the caller cannot set reserved_credits (400, no transaction)", async () => {
  const { fake, call } = buildRoute();

  const res = await call({ ...vBody(), reserved_credits: "1" });

  expectError(res, 400, "INVALID_REQUEST", "Invalid request");
  expect(noTransaction(fake)).toBe(true);
});

test("SJ-11 the text is cleaned before it is stored, priced and fingerprinted", async () => {
  const { fake, call } = buildRoute();
  const raw =
    "  Welcome to the Demo Reel.\r\nEvery clip here was made from one line of text.  ";
  const clean =
    "Welcome to the Demo Reel.\nEvery clip here was made from one line of text.";

  const res = await call(vInput({ text: raw }));

  expect(res.status).toBe(202);
  expect(res.body).toEqual(B202);
  const cols = insertOf(fake);
  expect(asJson(cols.normalized_input).text).toBe(clean);
  expect(asJson(cols.billing_details).estimated_input_units).toBe("83");
  expect(cols.request_digest).toBe(digestOf(1, { text: clean }));
});

test("SJ-13 a missing Idempotency-Key is refused with 400 and no transaction", async () => {
  const { fake, call } = buildRoute();

  const res = await call(vBody(), null);

  expectError(res, 400, "INVALID_REQUEST", "Invalid request");
  expect(noTransaction(fake)).toBe(true);
});

test("SJ-16 admissionSettings defaults: 30 minutes, 2 reconciling, key version 1 is K1", () => {
  const env = {};

  const config = { settings: admissionSettings.parse(env), digests: KEYRING1 };

  expect(config.settings.JOB_DISPATCH_DEADLINE_MINUTES).toBe(30);
  expect(config.settings.MAX_RECONCILING_JOBS_PER_ORG).toBe(2);
  expect(config.digests.current).toBe(1);
  expect(config.digests.keys.get(config.digests.current)).toEqual(K1);
});

test("SJ-17 admissionSettings reads both settings and a rotated keyring", () => {
  const env = {
    JOB_DISPATCH_DEADLINE_MINUTES: "45",
    MAX_RECONCILING_JOBS_PER_ORG: "3",
  };

  const config = { settings: admissionSettings.parse(env), digests: KEYRING2 };

  expect(config.settings.JOB_DISPATCH_DEADLINE_MINUTES).toBe(45);
  expect(config.settings.MAX_RECONCILING_JOBS_PER_ORG).toBe(3);
  expect(config.digests.current).toBe(2);
  expect(config.digests.keys.get(2)).toEqual(K2);
  expect(config.digests.keys.get(1)).toEqual(K1);
});

test("SJ-20 settings not loaded gives 503 UNAVAILABLE with no transaction", async () => {
  const { fake, call } = buildRoute({ admission: undefined });

  const res = await call();

  expectError(res, 503, "UNAVAILABLE");
  expect(noTransaction(fake)).toBe(true);
  expect(fake.find(/\bjobs\b/i)).toHaveLength(0);
});

test("SJ-23 the replay lookup follows the membership re-read and is scoped to org, user and key", async () => {
  const { fake, call } = buildRoute();

  await call();

  const labels = fake.calls.map(label);
  const replayAt = labels.indexOf("replay lookup");
  expect(replayAt).toBeGreaterThan(0);
  expect(labels[replayAt - 1]).toBe("membership");
  expect(labels[replayAt - 2]).toBe("org lock");
  const replay = fake.calls[replayAt];
  expect(sent(replay, ORG) && sent(replay, USER) && sent(replay, KEY)).toBe(
    true,
  );
});

test("SJ-24 the same key and request return the existing job with no other check or write", async () => {
  const fake = seededPool({ replay: [jrow()] });
  const { call } = buildRoute({ fake });

  const res = await call();

  expect(res.status).toBe(202);
  expect(res.body).toEqual(B202);
  for (const check of [
    is.project,
    is.count,
    is.provider,
    is.pricing,
    is.insertJob,
    is.reserve,
  ])
    expect(fake.calls.filter(check)).toHaveLength(0);
  expect(startsWithWrite(fake)).toHaveLength(0);
});

test("SJ-25 a replay shows the job's current statuses", async () => {
  const fake = seededPool({
    replay: [jrow({ status: "FAILED" })],
    reservation: "RELEASED",
  });
  const { call } = buildRoute({ fake });

  const res = await call();

  expect(res.status).toBe(202);
  expect(res.body).toEqual({
    job_id: JOB,
    status: "FAILED",
    settlement_status: "RELEASED",
    reserved_credits: "4",
  });
});

test("SJ-26 a replay works after the project was archived and runs no other check", async () => {
  const fake = seededPool({
    replay: [jrow()],
    project: [{ id: P1, org_id: ORG, status: "ARCHIVED" }],
    count: { active: 1, reconciling: 2 },
    provider: [{ enabled: false }],
    pricing: [],
    reserve: [{ reserved: false }],
  });
  const { call } = buildRoute({ fake });

  const res = await call();

  expect(res.status).toBe(202);
  expect(res.body).toEqual(B202);
  for (const check of [
    is.project,
    is.count,
    is.provider,
    is.pricing,
    is.insertJob,
    is.reserve,
  ])
    expect(fake.calls.filter(check)).toHaveLength(0);
});

test("SJ-28 the same key with a changed request is a 409 IDEMPOTENCY_CONFLICT", async () => {
  const inputs = [
    vBody({ max_authorized_credits: "5" }),
    vInput({ text: "Welcome to the Demo Reel." }),
  ];

  for (const body of inputs) {
    const fake = seededPool({ replay: [jrow()] });
    const { call } = buildRoute({ fake });

    const res = await call(body);

    expectError(res, 409, "IDEMPOTENCY_CONFLICT");
    expect(fake.calls.filter(is.insertJob)).toHaveLength(0);
    expect(fake.calls.filter(is.reserve)).toHaveLength(0);
    expect(startsWithWrite(fake)).toHaveLength(0);
  }
});

test("SJ-29 an old job is checked with its own key version after rotation", async () => {
  const fake = seededPool({ replay: [jrow()] });
  const { call } = buildRoute({ fake, admission: settingsFor({}, KEYRING2) });

  const res = await call();

  expect(res.status).toBe(202);
  expect(res.body).toEqual(B202);
});

test("SJ-30 the job's key version is gone from the keyring gives 503 REPLAY_KEY_UNAVAILABLE", async () => {
  const fake = seededPool({ replay: [jrow()] });
  const { call } = buildRoute({ fake, admission: settingsFor({}, KEYRING3) });

  const res = await call();

  expectError(res, 503, "REPLAY_KEY_UNAVAILABLE");
  expect(fake.calls.filter(is.insertJob)).toHaveLength(0);
  expect(fake.calls.filter(is.reserve)).toHaveLength(0);
});

test("SJ-31 a job without a reservation row gives 503 RESERVATION_UNAVAILABLE", async () => {
  // Spec: "the reservation read returns no row (or a null status if it is joined)".
  // seededPool answers a separate reservation read with no row, and a joined one with null.
  const fake = seededPool({ replay: [jrow()], reservation: null });
  const { call } = buildRoute({ fake });

  const res = await call();

  expectError(res, 503, "RESERVATION_UNAVAILABLE");
  expect(fake.calls.filter(is.insertJob)).toHaveLength(0);
  expect(fake.calls.filter(is.reserve)).toHaveLength(0);
});

test("SJ-36 requestDigest is stable and decodes to 32 bytes", () => {
  const first = digestOf(1);

  const second = digestOf(1);

  expect(equalDigest(first, second)).toBe(true);
  expect(first).toBe(second);
  expect(Buffer.from(first, "hex")).toHaveLength(32);
});

test("SJ-37 every listed field changes the digest", () => {
  const DIG1 = digestOf(1);
  const changes = [
    { org: MEENA_ORG },
    { user: OTHER_USER },
    { key: "gen-9c2f42" },
    { project_id: P2 },
    { project_id: undefined },
    { service: "tts2" },
    { model: "mock-tts-v2" },
    { text: "Welcome to the Demo Reel." },
    { voice_id: "mock-villain" },
    { style: "calm" },
    { style: undefined },
    { max_authorized_credits: "5" },
  ];

  const results = changes.map((change) =>
    equalDigest(DIG1, digestOf(1, change)),
  );

  expect(results).toEqual(changes.map(() => false));
});

test("SJ-38 the key version changes the digest", () => {
  const DIG1 = digestOf(1);

  const DIG2 = digestOf(2);

  expect(DIG2).not.toBe(DIG1);
  expect(equalDigest(DIG1, DIG2)).toBe(false);
});

test("SJ-41 equalDigest compares safely", () => {
  const DIG1 = digestOf(1);
  const copy = String(DIG1);
  const lastChanged =
    DIG1.slice(0, -2) + (DIG1.slice(-2) === "00" ? "01" : "00");
  const shorter = DIG1.slice(0, -2);

  const results = [
    () => equalDigest(DIG1, copy),
    () => equalDigest(DIG1, lastChanged),
    () => equalDigest(DIG1, shorter),
  ].map((run) => {
    try {
      return run();
    } catch (error) {
      return "threw: " + (error as Error).message;
    }
  });

  expect(results).toEqual([true, false, false]);
});

test("SJ-42 a missing project is 404 before any count", async () => {
  const fake = seededPool({
    project: [],
    count: { active: 1, reconciling: 1 },
  });
  const { call } = buildRoute({ fake });

  const res = await call();

  expectError(res, 404, "NOT_FOUND");
  expect(fake.calls.filter(is.count)).toHaveLength(0);
  expect(fake.calls.filter(is.insertJob)).toHaveLength(0);
  expect(rolledBack(fake)).toBe(true);
});

test("SJ-43 an archived project is 409 PROJECT_NOT_ACTIVE", async () => {
  const fake = seededPool({ project: [{ id: P1, status: "ARCHIVED" }] });
  const { call } = buildRoute({ fake });

  const res = await call();

  expectError(res, 409, "PROJECT_NOT_ACTIVE");
  expect(fake.calls.filter(is.count)).toHaveLength(0);
  expect(fake.calls.filter(is.insertJob)).toHaveLength(0);
  expect(rolledBack(fake)).toBe(true);
});

test("SJ-45 no project_id skips the project read and stores a null project", async () => {
  const { fake, call } = buildRoute();
  const { project_id: _drop, ...body } = vBody();

  const res = await call(body);

  expect(res.status).toBe(202);
  expect(res.body).toEqual(B202);
  expect(fake.calls.filter(is.project)).toHaveLength(0);
  const cols = insertOf(fake);
  expect(cols.project_id).toBeNull();
  expect(cols.request_digest).toBe(digestOf(1, { project_id: undefined }));
});

test("SJ-46 an active job already in the org is 409 ACTIVE_JOB_LIMIT before the provider call", async () => {
  const fake = seededPool({
    count: { active: 1, reconciling: 1 },
    provider: [{ enabled: false }],
  });
  const { call } = buildRoute({ fake });

  const res = await call();

  expectError(res, 409, "ACTIVE_JOB_LIMIT");
  expect(fake.calls.filter(is.provider)).toHaveLength(0);
  expect(fake.calls.filter(is.insertJob)).toHaveLength(0);
  expect(rolledBack(fake)).toBe(true);
});

test("SJ-47 reconciling jobs at the default limit is 409 RECONCILING_JOB_LIMIT", async () => {
  const fake = seededPool({ count: { active: 0, reconciling: 2 } });
  const { call } = buildRoute({ fake });

  const res = await call();

  expectError(res, 409, "RECONCILING_JOB_LIMIT");
  expect(fake.calls.filter(is.provider)).toHaveLength(0);
  expect(fake.calls.filter(is.insertJob)).toHaveLength(0);
  expect(rolledBack(fake)).toBe(true);
});

test("SJ-48 the reconciling limit comes from the settings", async () => {
  const admission = settingsFor({ MAX_RECONCILING_JOBS_PER_ORG: "3" });
  const runs = [2, 3].map((reconciling) =>
    buildRoute({
      fake: seededPool({ count: { active: 0, reconciling } }),
      admission,
    }),
  );

  const [under, at] = [await runs[0].call(), await runs[1].call()];

  expect(under.status).toBe(202);
  expect(under.body).toEqual(B202);
  expectError(at, 409, "RECONCILING_JOB_LIMIT");
});

test("SJ-52 a paused or missing provider is 503 PROVIDER_UNAVAILABLE before pricing", async () => {
  for (const enabled of [false, null]) {
    const fake = seededPool({ provider: [{ enabled }], pricing: [] });
    const { call } = buildRoute({ fake });

    const res = await call();

    expectError(res, 503, "PROVIDER_UNAVAILABLE");
    expect(fake.calls.filter(is.pricing)).toHaveLength(0);
    expect(fake.calls.filter(is.insertJob)).toHaveLength(0);
    expect(rolledBack(fake)).toBe(true);
  }
});

test("SJ-54 the hold is the fresh max credits, not the authorised amount", async () => {
  const { fake, call } = buildRoute();

  const res = await call(vBody({ max_authorized_credits: "10" }));

  expect(res.status).toBe(202);
  expect(res.body).toEqual(B202);
  const cols = insertOf(fake);
  expect(String(cols.reserved_credits)).toBe("4");
  expect(String(cols.max_authorized_credits)).toBe("10");
  expect(cols.pricing_rule_id).toBe(RULE);
  expect(Number(cols.pricing_version)).toBe(1);
});

test("SJ-55 pricing errors pass through", async () => {
  const inputs = [
    {
      fake: seededPool({ pricing: [] }),
      body: vBody(),
      status: 503,
      code: "PRICING_UNAVAILABLE",
    },
    {
      fake: seededPool(),
      body: vInput({ voice_id: "mock-villain" }),
      status: 400,
      code: "VOICE_UNAVAILABLE",
    },
    {
      fake: seededPool(),
      body: vInput({ text: "a".repeat(4087) }),
      status: 400,
      code: "MODEL_INPUT_LIMIT",
    },
  ];

  for (const input of inputs) {
    const { call } = buildRoute({ fake: input.fake });

    const res = await call(input.body);

    expectError(res, input.status, input.code);
    expect(input.fake.calls.filter(is.insertJob)).toHaveLength(0);
    expect(input.fake.calls.filter(is.reserve)).toHaveLength(0);
    expect(rolledBack(input.fake)).toBe(true);
  }
});

test("SJ-57 max credits above what was authorised is 409 ESTIMATE_CHANGED with the estimate", async () => {
  const { fake, call } = buildRoute();

  const res = await call(vBody({ max_authorized_credits: "3" }));

  expectError(res, 409, "ESTIMATE_CHANGED");
  expect(res.body.error.estimate).toMatchObject({
    estimated_credits: "3",
    max_credits: "4",
  });
  expect(fake.calls.filter(is.insertJob)).toHaveLength(0);
  expect(fake.calls.filter(is.reserve)).toHaveLength(0);
  expect(rolledBack(fake)).toBe(true);
});

test("SJ-58 the price rose after the estimate", async () => {
  const first = buildRoute({ fake: seededPool({ pricing: [PRICE2] }) });
  const second = buildRoute({ fake: seededPool({ pricing: [PRICE2] }) });

  const [refused, accepted] = [
    await first.call(),
    await second.call(vBody({ max_authorized_credits: "5" })),
  ];

  expectError(refused, 409, "ESTIMATE_CHANGED");
  expect(refused.body.error.estimate).toMatchObject({
    estimated_credits: "4",
    max_credits: "5",
  });
  expect(accepted.status).toBe(202);
  expect(accepted.body).toEqual({ ...B202, reserved_credits: "5" });
  expect(Number(insertOf(second.fake).pricing_version)).toBe(2);
});

test("SJ-60 the job row carries identity, cleaned input and fingerprint", async () => {
  const { fake, call } = buildRoute();

  await call();

  const cols = insertOf(fake);
  expect(cols.org_id).toBe(ORG);
  expect(cols.project_id).toBe(P1);
  expect(cols.requested_by).toBe(USER);
  expect(cols.service).toBe("tts");
  expect(asJson(cols.normalized_input)).toMatchObject({
    text: TEXT,
    voice_id: "mock-narrator",
    style: STYLE,
  });
  expect(cols.request_digest).toBe(digestOf(1));
  expect(Number(cols.digest_key_version)).toBe(1);
  expect(cols.idempotency_key).toBe(KEY);
});

test("SJ-61 the pricing snapshot is stored in billing_details", async () => {
  const { fake, call } = buildRoute();

  await call();

  expect(asJson(insertOf(fake).billing_details)).toMatchObject({
    estimated_credits: "3",
    max_credits: "4",
    estimated_input_units: "83",
    estimated_output_ms: "1660",
  });
});

test("SJ-62 the dispatch deadline is now plus the setting (30, then 45 minutes)", async () => {
  const runs = [
    { admission: settingsFor({}), minutes: 30, at: "2026-12-09T12:30:00.000Z" },
    {
      admission: settingsFor({ JOB_DISPATCH_DEADLINE_MINUTES: "45" }),
      minutes: 45,
      at: "2026-12-09T12:45:00.000Z",
    },
  ];

  for (const run of runs) {
    const { fake, call } = buildRoute({ admission: run.admission });

    await call();

    const deadline = insertOf(fake).dispatch_deadline;
    if (deadline instanceof Date || typeof deadline === "string")
      expect(new Date(deadline).toISOString()).toBe(run.at);
    else {
      // Spec-permitted alternate form (Setup, Fake clock): "If the code leaves
      // dispatch_deadline to SQL now(), assert instead that the insert is sent the
      // minutes (30, then 45) and report it." Taken only when the insert sends an
      // SQL clock expression instead of a timestamp value.
      expect(deadline.expr).toMatch(
        /now\(\)|clock_timestamp|statement_timestamp|current_timestamp/i,
      );
      expect(deadline.params.map(String)).toEqual([String(run.minutes)]);
    }
  }
});

test("SJ-63 a new job is fingerprinted with the current key", async () => {
  const { fake, call } = buildRoute({ admission: settingsFor({}, KEYRING2) });

  const res = await call();

  expect(res.status).toBe(202);
  expect(res.body).toEqual(B202);
  const cols = insertOf(fake);
  expect(cols.request_digest).toBe(digestOf(2));
  expect(Number(cols.digest_key_version)).toBe(2);
});

test("SJ-66 not enough available credits is 409 INSUFFICIENT_CREDITS and rolls back the insert", async () => {
  const fake = seededPool({ reserve: [{ reserved: false }] });
  const { call, DISPATCH } = buildRoute({ fake });

  const res = await call();

  expectError(res, 409, "INSUFFICIENT_CREDITS");
  const labels = fake.calls.map(label);
  expect(labels.indexOf("ROLLBACK")).toBeGreaterThan(
    labels.indexOf("job insert"),
  );
  expect(labels.indexOf("job insert")).toBeGreaterThan(-1);
  expect(labels).not.toContain("COMMIT");
  expect(DISPATCH).not.toHaveBeenCalled();
});

test("SJ-68 a failing reserve call is a 500 that hides the error text", async () => {
  const fake = seededPool({ reserve: new Error("boom-secret") });
  const { call, DISPATCH } = buildRoute({ fake });

  const res = await call();

  expectError(res, 500, "INTERNAL_ERROR", "Internal server error");
  expect(JSON.stringify(res.body)).not.toContain("boom-secret");
  expect(rolledBack(fake)).toBe(true);
  expect(DISPATCH).not.toHaveBeenCalled();
});

// ========================= Dispatch =========================

test("SJ-72 dispatch runs once for a newly accepted job, after the commit", async () => {
  const { fake, call, DISPATCH, dispatchSeen } = buildRoute();

  const res = await call();

  expect(res.status).toBe(202);
  expect(res.body).toEqual(B202);
  expect(DISPATCH).toHaveBeenCalledTimes(1);
  expect(DISPATCH).toHaveBeenCalledWith(fake.pool, ORG, JOB);
  expect(dispatchSeen[0].texts.some((t) => /^\s*commit\b/i.test(t))).toBe(true);
});

test("SJ-73 dispatch never runs for a replay", async () => {
  const { call, DISPATCH } = buildRoute({
    fake: seededPool({ replay: [jrow()] }),
  });

  const res = await call();

  expect(res.status).toBe(202);
  expect(res.body).toEqual(B202);
  expect(DISPATCH).not.toHaveBeenCalled();
});

test("SJ-74 dispatch never runs when admission failed", async () => {
  const inputs = [
    {
      route: buildRoute(),
      headers: null,
      status: 400,
      code: "INVALID_REQUEST",
    },
    {
      route: buildRoute({ admission: undefined }),
      headers: undefined,
      status: 503,
      code: "UNAVAILABLE",
    },
    {
      route: buildRoute({
        fake: seededPool({ count: { active: 1, reconciling: 1 } }),
      }),
      headers: undefined,
      status: 409,
      code: "ACTIVE_JOB_LIMIT",
    },
    {
      route: buildRoute({
        fake: seededPool({ reserve: [{ reserved: false }] }),
      }),
      headers: undefined,
      status: 409,
      code: "INSUFFICIENT_CREDITS",
    },
    {
      route: buildRoute({
        fake: seededPool({ reserve: new Error("boom-secret") }),
      }),
      headers: undefined,
      status: 500,
      code: "INTERNAL_ERROR",
    },
  ];

  for (const input of inputs) {
    const res = await input.route.call(vBody(), input.headers as any);

    expectError(res, input.status, input.code);
    expect(input.route.DISPATCH).not.toHaveBeenCalled();
  }
});

test("SJ-75 the local dispatch switch on calls dispatchAcceptedJob once", async () => {
  vi.stubEnv("LOCAL_PHASE2", "true");
  vi.stubEnv("LOCAL_DISPATCH_ENABLED", "true");
  vi.stubEnv("AWS_LAMBDA_FUNCTION_NAME", undefined as any);
  const dispatch = await handlerDispatch();
  dispatchMock.mockResolvedValue("sent");
  const { call } = buildRoute({ dispatch });

  const res = await call();

  expect(res.status).toBe(202);
  expect(res.body).toEqual(B202);
  expect(dispatchMock).toHaveBeenCalledTimes(1);
  // Spec: "dispatchAcceptedJob called once for JOB" (the argument layout is not specified).
  const forJob = dispatchMock.mock.calls[0].some(
    (arg: any) =>
      arg === JOB ||
      (arg && typeof arg === "object" && Object.values(arg).includes(JOB)),
  );
  expect(forJob).toBe(true);
});

test("SJ-76 the local dispatch switch off never calls dispatchAcceptedJob or the sender", async () => {
  const on = {
    LOCAL_PHASE2: "true",
    LOCAL_DISPATCH_ENABLED: "true",
    AWS_LAMBDA_FUNCTION_NAME: undefined,
  };
  const variants: Record<string, string | undefined>[] = [
    { ...on, LOCAL_DISPATCH_ENABLED: undefined },
    { ...on, LOCAL_DISPATCH_ENABLED: "false" },
    { ...on, LOCAL_PHASE2: undefined },
    { ...on, AWS_LAMBDA_FUNCTION_NAME: "film-api" },
  ];
  const dispatch = await handlerDispatch();

  for (const env of variants) {
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v as any);
    dispatchMock.mockReset();
    hold.SEND.mockClear();
    const { call } = buildRoute({ dispatch });

    const res = await call();

    expect(res.status).toBe(202);
    expect(res.body).toEqual(B202);
    expect(dispatchMock).not.toHaveBeenCalled();
    expect(hold.SEND).not.toHaveBeenCalled();
  }
});

const DSP_ENV = () => {
  vi.stubEnv("LOCAL_PHASE2", "true");
  vi.stubEnv("LOCAL_DISPATCH_ENABLED", "true");
  vi.stubEnv("AWS_LAMBDA_FUNCTION_NAME", undefined as any);
  vi.stubEnv("DISPATCH_COOLDOWN_SECONDS", undefined as any);
};
const TICKET = "2026-12-09T12:01:00.000Z";
const dspPool = () =>
  seededPool()
    .respond(is.claim, [{ ticket: TICKET }])
    .respond(is.record, [{ record_mock_dispatch: true }]);
const commitIndex = (fake: ReturnType<typeof seededPool>) =>
  fake.calls.findIndex(is.commit);

test("SJ-78 a successful send answers 202 with no deferred log line", async () => {
  DSP_ENV();
  const dispatch = await handlerDispatch();
  hold.SEND.mockResolvedValue({});
  const fake = dspPool();
  const { call } = buildRoute({ fake, dispatch });

  const res = await call();

  expect(res.status).toBe(202);
  expect(res.body).toEqual(B202);
  expect(hold.SEND).toHaveBeenCalledTimes(1);
  expect(logged("job_dispatch_deferred")).toBe(false);
});

test("SJ-79 a failed send still answers 202 and logs job_dispatch_deferred", async () => {
  DSP_ENV();
  const dispatch = await handlerDispatch();
  hold.SEND.mockRejectedValue(new Error("queue-down"));
  const fake = dspPool();
  const { call } = buildRoute({ fake, dispatch });

  const res = await call();

  expect(res.status).toBe(202);
  expect(res.body).toEqual(B202);
  expect(logged("job_dispatch_deferred")).toBe(true);
  expect(fake.calls.filter(is.record)).toHaveLength(0);
  const after = fake.calls.slice(commitIndex(fake) + 1);
  expect(
    after.filter((c) => /^\s*(update|delete)\b/i.test(c.text)),
  ).toHaveLength(0);
});

test("SJ-80 a claim that returns nothing skips the send", async () => {
  DSP_ENV();
  const dispatch = await handlerDispatch();
  const fake = dspPool().respond(is.claim, [{ ticket: null }]);
  const { call } = buildRoute({ fake, dispatch });

  const res = await call();

  expect(res.status).toBe(202);
  expect(res.body).toEqual(B202);
  expect(hold.SEND).not.toHaveBeenCalled();
});

test("SJ-81 a failed record still answers 202 and logs job_dispatch_deferred", async () => {
  DSP_ENV();
  const dispatch = await handlerDispatch();
  hold.SEND.mockResolvedValue({});
  const fake = dspPool().respond(is.record, new Error("record-failed"));
  const { call } = buildRoute({ fake, dispatch });

  const res = await call();

  expect(res.status).toBe(202);
  expect(res.body).toEqual(B202);
  expect(logged("job_dispatch_deferred")).toBe(true);
  const after = fake.calls.slice(commitIndex(fake) + 1);
  expect(
    after.filter((c) => /^\s*(update|delete)\b/i.test(c.text)),
  ).toHaveLength(0);
});
