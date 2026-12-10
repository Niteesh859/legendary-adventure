/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars -- test fakes and spec-shaped fixtures */
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { SSMClient } from "@aws-sdk/client-ssm";
import {
  createFakePool,
  type FakePool,
  type QueryCall,
} from "../helpers/fake-pool.js";
import { loadApiHandler } from "../helpers/load-api.js";
import type { ApiResponse } from "../helpers/apigw.js";
import {
  estimateRequest,
  normalizeRequest,
} from "../../../src/modules/jobs/contracts.js";
import {
  checkedPrice,
  estimateCredits,
} from "../../../src/modules/pricing/estimate.js";

// Reset spies and stubbed env before each test (the unit-test package ran
// with restoreMocks and unstubEnvs switched on).
beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

// ---------------------------------------------------------------------------
// Baseline ids of Function 8 (Estimate)
// ---------------------------------------------------------------------------
const USER = "10000000-0000-4000-8000-000000000002";
const ORG = "20000000-0000-4000-8000-000000000002";
const P1 = "30000000-0000-4000-8000-000000000001";
const OTHER_ORG = "20000000-0000-4000-8000-000000000003";
const RULE = "40000000-0000-4000-8000-000000000001";
const PX = "3000000a-0000-4000-8000-00000000000b";
const M = "9223372036854775807";

const TEXT =
  "Welcome to the Demo Reel. Every clip here was made from one line of text.";
const STYLE = "calm, warm";
const PATH = `/v1/orgs/${ORG}/estimates`;

// P: estimation policy of the local fixture mock-tts-v1 (backend/scripts/local-pricing.ts).
const P = {
  schema_version: 1,
  voices: ["mock-narrator"],
  max_input_bytes: 4_096,
  max_output_ms: 120_000,
  input_credits_per_thousand: "3",
  input_micro_usd_per_thousand: "7",
  fixed_fee_credits: "0",
  fixed_fee_micro_usd: "2",
  reservation_buffer_bps: 2_500,
};

// PRICE (spec Baseline): rule { id, service, model, provider, billing_unit, enabled }
// with version { pricing_rule_id, version: 1, credits_per_unit: "60",
// output_ms_per_input_token: "20", provider_cost_micro_usd_per_unit, estimation_policy: P,
// created_at }. "Number columns come back as strings, as pg gives a bigint."
// The pricing statement names both tables, so the fake answers it with rule and version
// merged into one row.
const PRICE = {
  id: RULE,
  service: "tts",
  model: "mock-tts-v1",
  provider: "mock",
  billing_unit: "PER_OUTPUT_MINUTE",
  enabled: true,
  pricing_rule_id: RULE,
  version: 1,
  credits_per_unit: "60",
  output_ms_per_input_token: 20, // spec erratum (user decision): integer column, pg returns a number; spec text says "20"
  provider_cost_micro_usd_per_unit: "300",
  estimation_policy: P,
  created_at: "2026-12-01T00:00:00Z",
};

const V = () => ({
  service: "tts",
  model: "mock-tts-v1",
  project_id: P1,
  input: { text: TEXT, voice_id: "mock-narrator", style: STYLE },
});
/** V with the input changed; `style: undefined` means "no style". */
const withInput = (input: Record<string, unknown>) => {
  const body = V();
  const next: Record<string, unknown> = { ...body.input, ...input };
  for (const key of Object.keys(next))
    if (next[key] === undefined) delete next[key];
  return { ...body, input: next };
};
const a = (n: number) => "a".repeat(n);

const KEYRING = JSON.stringify({ current: 1, keys: { "1": "ab".repeat(32) } });

// ---------------------------------------------------------------------------
// Mocks: fake pool, admission key file, dispatcher, queue sender
// ---------------------------------------------------------------------------
const h = vi.hoisted(() => ({
  db: undefined as unknown as import("../helpers/fake-pool.js").FakePool,
  keyFile: undefined as string | undefined,
  dispatch: undefined as unknown as ReturnType<typeof import("vitest").vi.fn>,
  sender: undefined as unknown as ReturnType<typeof import("vitest").vi.fn>,
}));

vi.mock("../../../src/database/client.js", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("../../../src/database/client.js")>();
  return { ...real, createPool: vi.fn(() => h.db.pool) };
});
vi.mock("node:fs/promises", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs/promises")>();
  const readFile = vi.fn(async (file: unknown, ...rest: unknown[]) => {
    if (file === "/local-job-digests.json") {
      if (h.keyFile === undefined)
        throw Object.assign(new Error("ENOENT: no such file"), {
          code: "ENOENT",
        });
      return h.keyFile;
    }
    return (real.readFile as any)(file, ...rest);
  });
  return { ...real, default: { ...real, readFile }, readFile };
});
vi.mock("../../../src/modules/jobs/dispatch.js", async (importOriginal) => {
  const real =
    await importOriginal<
      typeof import("../../../src/modules/jobs/dispatch.js")
    >();
  return {
    ...real,
    dispatchAcceptedJob: (...args: unknown[]) => h.dispatch(...args),
  };
});
vi.mock(
  "../../../src/integrations/aws/local-generation-queue.js",
  async (importOriginal) => {
    const real =
      await importOriginal<
        typeof import("../../../src/integrations/aws/local-generation-queue.js")
      >();
    return {
      ...real,
      localGenerationSender:
        () =>
        (...args: unknown[]) =>
          h.sender(...args),
    };
  },
);

// Every AWS SDK v3 client (SQS, S3, SSM, ...) inherits send from the same base.
const awsSend = () =>
  vi
    .spyOn(Object.getPrototypeOf(SSMClient.prototype), "send")
    .mockImplementation(async () => {
      throw new Error("AWS must not be called");
    });

// ---------------------------------------------------------------------------
// Statement recognition
// ---------------------------------------------------------------------------
const isOrgLock = (c: QueryCall) =>
  c.via === "client" &&
  /organizations/i.test(c.text) &&
  /for\s+update/i.test(c.text);
const isMembership = (c: QueryCall) => /from\s+memberships/i.test(c.text);
const isProject = (c: QueryCall) => /\bprojects\b/i.test(c.text);
const isPricing = (c: QueryCall) =>
  /pricing_rules|pricing_rule_ledger/i.test(c.text);
const isBegin = (c: QueryCall) => /^\s*begin\b/i.test(c.text);
const isCommit = (c: QueryCall) => /^\s*commit\b/i.test(c.text);
const isRollback = (c: QueryCall) => /^\s*rollback\b/i.test(c.text);

/** A value counts as sent when it is in the values or written literally in the text. */
const sent = (c: QueryCall, value: string) =>
  (c.values ?? []).some(
    (v) => String(v).toLowerCase() === value.toLowerCase(),
  ) || c.text.toLowerCase().includes(value.toLowerCase());

// "Use the row shapes of the Check org access tests."
const OWNER_ROW = {
  org_id: ORG,
  user_id: USER,
  role: "OWNER",
  is_active: true,
};

function arrange(db: FakePool) {
  db.respond(/from\s+users/i, [{ id: USER, org_id: ORG, is_active: true }]);
  db.respond(isMembership, [OWNER_ROW]);
  db.respond(isOrgLock, [{ id: ORG, kind: "PERSONAL", is_active: true }]);
  db.respond(isProject, [{ id: P1, org_id: ORG, status: "ACTIVE" }]);
  db.respond(isPricing, [PRICE]);
  return db;
}

let aws: ReturnType<typeof awsSend>;
beforeEach(() => {
  h.db = arrange(createFakePool());
  h.keyFile = KEYRING; // settings S
  h.dispatch = vi.fn(async () => undefined);
  h.sender = vi.fn(async () => undefined);
  aws = awsSend();
  vi.spyOn(console, "log").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** Settings S: deadline 30, reconciling 2, key version 1 current. */
const S_ENV = {
  JOB_DISPATCH_DEADLINE_MINUTES: "30",
  MAX_RECONCILING_JOBS_PER_ORG: "2",
};

async function post(body: unknown, headers?: Record<string, string>) {
  const { call } = await loadApiHandler(S_ENV);
  return call({ method: "POST", path: PATH, body, headers });
}

function expectError(
  res: ApiResponse,
  status: number,
  code: string,
  message?: string,
) {
  expect(res.status).toBe(status);
  expect(res.body?.error?.code).toBe(code);
  if (message !== undefined) expect(res.body.error.message).toBe(message);
  expect(res.body.error.request_id).toBe(res.headers["x-request-id"]);
}
const expect400 = (res: ApiResponse) =>
  expectError(res, 400, "INVALID_REQUEST", "Invalid request");

/** "No transaction": no BEGIN, and nothing after the org access query. */
function expectNoTransaction(db: FakePool) {
  expect(db.calls.some(isBegin)).toBe(false);
  const access = db.calls.findIndex(isMembership);
  expect(access).toBeGreaterThanOrEqual(0);
  expect(db.calls.length - 1).toBe(access);
}

function expectCredits(
  res: ApiResponse,
  estimated: string,
  max: string,
  version = 1,
) {
  expect(res.status).toBe(200);
  expect(res.body).toEqual({
    estimated_credits: estimated,
    max_credits: max,
    pricing_version: version,
  });
}

// Pure-case helpers
// R (spec): "the rates of PRICE and P. 60 credits per output minute, 20 ms per input unit,
// 3 credits per 1,000 units, fixed fee 0, buffer 2500 bps, limits 4096 bytes and 120000 ms."
// R is a set of rates handed to estimateCredits, not a pg row, so the ms rate is the number
// 20 here; the pg-row form ("20", a string) is what the route cases feed through PRICE.
// checkedPrice only turns the rates into the value estimateCredits takes.
const R = (policy: Partial<typeof P> = {}, row: Record<string, unknown> = {}) =>
  checkedPrice({
    ...PRICE,
    output_ms_per_input_token: 20,
    ...row,
    estimation_policy: { ...P, ...policy },
  });
const units = (result: ReturnType<typeof estimateCredits>) => ({
  units: BigInt(result.snapshot.estimated_input_units),
  ms: BigInt(result.snapshot.estimated_output_ms),
  estimated: BigInt(result.quote.estimated_credits),
  max: BigInt(result.quote.max_credits),
});

// ---------------------------------------------------------------------------
// Route: positive paths, order, side effects
// ---------------------------------------------------------------------------
test("ES-01 prices Ravi's line at 3 estimated and 4 max credits, version 1", async () => {
  const res = await post(V());
  expect(res.status).toBe(200);
  expect(Object.keys(res.body).sort()).toEqual(
    ["estimated_credits", "max_credits", "pricing_version"].sort(),
  );
  expect(res.body).toEqual({
    estimated_credits: "3",
    max_credits: "4",
    pricing_version: 1,
  });
  expect(typeof res.body.estimated_credits).toBe("string");
  expect(typeof res.body.max_credits).toBe("string");
  expect(typeof res.body.pricing_version).toBe("number");
});

test("ES-02 runs the checks in order inside one transaction", async () => {
  const res = await post(V());
  expect(res.status).toBe(200);
  const begin = h.db.calls.findIndex(isBegin);
  expect(begin).toBeGreaterThanOrEqual(0);
  const kinds = h.db.calls
    .slice(begin)
    .map((c) =>
      isBegin(c)
        ? "BEGIN"
        : isCommit(c)
          ? "COMMIT"
          : isRollback(c)
            ? "ROLLBACK"
            : isOrgLock(c)
              ? "ORG_LOCK"
              : isMembership(c)
                ? "MEMBERSHIP"
                : isProject(c)
                  ? "PROJECT"
                  : isPricing(c)
                    ? "PRICING"
                    : `OTHER:${c.text}`,
    );
  expect(kinds).toEqual([
    "BEGIN",
    "ORG_LOCK",
    "MEMBERSHIP",
    "PROJECT",
    "PRICING",
    "COMMIT",
  ]);
  const project = h.db.calls.find(isProject)!;
  expect(sent(project, P1)).toBe(true);
  expect(sent(project, ORG)).toBe(true);
  const pricing = h.db.calls.find(isPricing)!;
  expect(sent(pricing, "tts")).toBe(true);
  expect(sent(pricing, "mock-tts-v1")).toBe(true);
});

test("ES-03 saves, holds and sends nothing", async () => {
  const res = await post(V());
  expect(res.status).toBe(200);
  for (const c of h.db.calls) {
    expect(c.text).not.toMatch(/^\s*(insert|update|delete)\b/i);
    expect(c.text).not.toMatch(
      /\b(jobs|credit_reservations|credit_ledger|credit_accounts)\b/i,
    );
  }
  expect(h.dispatch).not.toHaveBeenCalled();
  expect(h.sender).not.toHaveBeenCalled();
  expect(aws).not.toHaveBeenCalled();
});

test("ES-04 without project_id reads no project and still prices", async () => {
  const { project_id: _drop, ...body } = V();
  const res = await post(body);
  expectCredits(res, "3", "4");
  expect(h.db.calls.some(isProject)).toBe(false);
});

// ---------------------------------------------------------------------------
// Route: text and style limits
// ---------------------------------------------------------------------------
test("ES-05 prices a one-character text with V's style (11 units) at 2 and 3", async () => {
  const res = await post(withInput({ text: "a" }));
  expectCredits(res, "2", "3");
});

test("ES-06 refuses empty text with 400 and no transaction", async () => {
  const res = await post(withInput({ text: "" }));
  expect400(res);
  expectNoTransaction(h.db);
});

test("ES-07 refuses blank text with 400 and no transaction", async () => {
  const res = await post(withInput({ text: "  \n\t " }));
  expect400(res);
  expectNoTransaction(h.db);
});

test("ES-08 lets 8,000 characters through the body check and refuses at the model limit", async () => {
  const res = await post(withInput({ text: a(8000), style: undefined }));
  expectError(res, 400, "MODEL_INPUT_LIMIT");
  expect(h.db.calls.some(isBegin)).toBe(true);
  expect(h.db.calls.some(isPricing)).toBe(true);
});

test("ES-09 refuses 8,001 characters with 400 INVALID_REQUEST and no transaction", async () => {
  const res = await post(withInput({ text: a(8001), style: undefined }));
  expect400(res);
  expectNoTransaction(h.db);
});

test("ES-11 refuses a NUL character in the text with 400 and no transaction", async () => {
  const res = await post(withInput({ text: "Hello\u0000world" }));
  expect400(res);
  expectNoTransaction(h.db);
});

test("ES-15 prices a 500-character style (573 units) at 14 and 18", async () => {
  const res = await post(withInput({ style: a(500) }));
  expectCredits(res, "14", "18");
});

test("ES-16 refuses a 501-character style with 400 and no transaction", async () => {
  const res = await post(withInput({ style: a(501) }));
  expect400(res);
  expectNoTransaction(h.db);
});

test("ES-20 refuses Submit job's max_authorized_credits as an unknown field", async () => {
  const res = await post({ ...V(), max_authorized_credits: "4" });
  expect400(res);
  expectNoTransaction(h.db);
});

test("ES-22 refuses a service other than tts (TTS, stt)", async () => {
  const results: ApiResponse[] = [];
  for (const service of ["TTS", "stt"]) {
    h.db = arrange(createFakePool());
    const res = await post({ ...V(), service });
    results.push(res);
    expect400(res);
    expectNoTransaction(h.db);
  }
  expect(results).toHaveLength(2);
});

// ---------------------------------------------------------------------------
// Pure: normalizeRequest
// ---------------------------------------------------------------------------
test("ES-28 normalizeRequest cleans line endings and trims the text", () => {
  const parsed = estimateRequest.parse(
    withInput({ text: "  Line one\r\nLine two \n" }),
  );
  const out = normalizeRequest(parsed);
  expect(out.input.text).toBe("Line one\nLine two");
});

test("ES-30 normalizeRequest puts accents into NFC form", () => {
  const text = "Café au lait";
  expect(text.length).toBe(13);
  const parsed = estimateRequest.parse(withInput({ text }));
  const out = normalizeRequest(parsed);
  expect(out.input.text).toBe("Café au lait");
  expect(out.input.text.length).toBe(12);
});

test("ES-32 normalizeRequest lower-cases project_id and leaves the rest", () => {
  const parsed = estimateRequest.parse({
    ...V(),
    project_id: "3000000A-0000-4000-8000-00000000000B",
  });
  const out = normalizeRequest(parsed);
  expect(out.project_id).toBe(PX);
  expect(out.service).toBe("tts");
  expect(out.model).toBe("mock-tts-v1");
  expect(out.input.voice_id).toBe("mock-narrator");
});

// ---------------------------------------------------------------------------
// Route: admission settings
// ---------------------------------------------------------------------------
test("ES-35 answers 503 UNAVAILABLE without admission settings and reads nothing", async () => {
  h.keyFile = undefined; // the loader returns nothing, as in AWS
  const res = await post(V());
  expectError(res, 503, "UNAVAILABLE");
  expectNoTransaction(h.db);
  expect(h.db.calls.some(isProject)).toBe(false);
  expect(h.db.calls.some(isPricing)).toBe(false);
});

test("ES-37 answers 503 settings before the owner check", async () => {
  h.keyFile = undefined;
  h.db.respond(isMembership, [{ ...OWNER_ROW, role: "MEMBER" }]);
  const res = await post(V());
  expectError(res, 503, "UNAVAILABLE");
  expect(res.status).not.toBe(403);
  expectNoTransaction(h.db);
});

// ---------------------------------------------------------------------------
// Route: project check
// ---------------------------------------------------------------------------
test("ES-40 answers 404 for a missing project and does not price", async () => {
  h.db.respond(isProject, []);
  const res = await post(V());
  expectError(res, 404, "NOT_FOUND");
  expect(h.db.calls.some(isPricing)).toBe(false);
});

test("ES-41 answers 404 for a project of another org and asks only for ORG", async () => {
  h.db.respond(isProject, (c) =>
    sent(c, OTHER_ORG) ? [{ id: P1, org_id: OTHER_ORG, status: "ACTIVE" }] : [],
  );
  const res = await post(V());
  expectError(res, 404, "NOT_FOUND");
  const project = h.db.find(/\bprojects\b/i);
  expect(project.length).toBeGreaterThan(0);
  for (const c of project) {
    expect(sent(c, ORG)).toBe(true);
    expect(sent(c, OTHER_ORG)).toBe(false);
  }
});

test("ES-42 a deleted project is filtered out by the project statement and not priced", async () => {
  // Spec input: the project statement returns [{ id: P1, org_id: ORG, status: "DELETED" }].
  h.db.respond(isProject, [{ id: P1, org_id: ORG, status: "DELETED" }]);
  const res = await post(V());
  // Spec: "ES-42 returns a row the real SQL may already filter out: if the SQL filters
  // DELETED, assert the statement carries the filter instead and report which."
  // The logged project statement filters DELETED (status <> 'DELETED'), so the filter is
  // asserted instead of the 404: the fake ignores SQL, so the status seen here is not the
  // answer a real database would lead to.
  const project = h.db.calls.find(isProject);
  expect(project).toBeDefined();
  expect(
    /status\s*(<>|!=)\s*'deleted'|status\s+in\s*\(\s*'active'|not\s+in\s*\([^)]*'deleted'/i.test(
      project!.text,
    ),
  ).toBe(true);
  // "no pricing statement"
  expect(h.db.calls.some(isPricing)).toBe(false);
  expect(res.status).not.toBe(200);
});

test("ES-43 answers 409 PROJECT_NOT_ACTIVE for an archived project and does not price", async () => {
  h.db.respond(isProject, [{ id: P1, org_id: ORG, status: "ARCHIVED" }]);
  const res = await post(V());
  expectError(res, 409, "PROJECT_NOT_ACTIVE");
  expect(h.db.calls.some(isPricing)).toBe(false);
});

// ---------------------------------------------------------------------------
// Route: price lookup and policy
// ---------------------------------------------------------------------------
test("ES-47 answers 503 PRICING_UNAVAILABLE for an unknown model", async () => {
  h.db.respond(isPricing, []);
  const res = await post({ ...V(), model: "nope-tts" });
  expectError(res, 503, "PRICING_UNAVAILABLE");
  const pricing = h.db.calls.find(isPricing)!;
  expect(sent(pricing, "nope-tts")).toBe(true);
});

test("ES-48 answers 503 pricing for the seeded mock-tts with no policy", async () => {
  h.db.respond(isPricing, [
    {
      ...PRICE,
      model: "mock-tts",
      version: 2,
      credits_per_unit: "5",
      estimation_policy: null,
    },
  ]);
  const res = await post({ ...V(), model: "mock-tts" });
  expectError(res, 503, "PRICING_UNAVAILABLE");
});

test("ES-50 takes the price from the returned row (version 2, 120 per minute)", async () => {
  h.db.respond(isPricing, [{ ...PRICE, version: 2, credits_per_unit: "120" }]);
  const res = await post(V());
  expectCredits(res, "5", "7", 2);
});

// ---------------------------------------------------------------------------
// Route: voice and limits
// ---------------------------------------------------------------------------
test("ES-54 answers 400 VOICE_UNAVAILABLE for a voice not in the policy", async () => {
  const res = await post(withInput({ voice_id: "ghost-voice" }));
  expectError(res, 400, "VOICE_UNAVAILABLE");
});

test("ES-56 checks the voice before the limits", async () => {
  const res = await post(
    withInput({ voice_id: "ghost-voice", text: a(4097), style: undefined }),
  );
  expectError(res, 400, "VOICE_UNAVAILABLE");
  expect(res.body.error.code).not.toBe("MODEL_INPUT_LIMIT");
});

test("ES-57 prices input at the 4,096-byte limit at 95 and 119", async () => {
  const res = await post(withInput({ text: a(4096), style: undefined }));
  expectCredits(res, "95", "119");
});

test("ES-58 refuses input one byte over with 400 MODEL_INPUT_LIMIT", async () => {
  const res = await post(withInput({ text: a(4097), style: undefined }));
  expectError(res, 400, "MODEL_INPUT_LIMIT");
});

test("ES-60 counts the style toward the byte limit", async () => {
  const res = await post(withInput({ text: a(4087), style: STYLE }));
  expectError(res, 400, "MODEL_INPUT_LIMIT");
});

test("ES-61 counts multi-byte letters in UTF-8 bytes", async () => {
  const res = await post(
    withInput({ text: "é".repeat(2048), style: undefined }),
  );
  expectCredits(res, "95", "119");
});

test("ES-63 counts units after line endings are cleaned", async () => {
  const res = await post(
    withInput({ text: a(2048) + "\r\n" + a(2047), style: undefined }),
  );
  expectCredits(res, "95", "119");
});

test("ES-64 counts units after NFC", async () => {
  const res = await post(
    withInput({ text: "é".repeat(2048), style: undefined }),
  );
  expectCredits(res, "95", "119");
});

test("ES-66 prices a length exactly at max_output_ms at 132 and 165", async () => {
  h.db.respond(isPricing, [{ ...PRICE, output_ms_per_input_token: 30 }]);
  const res = await post(withInput({ text: a(4000), style: undefined }));
  expectCredits(res, "132", "165");
});

test("ES-67 refuses a length 30 ms over max_output_ms with 400 MODEL_INPUT_LIMIT", async () => {
  h.db.respond(isPricing, [{ ...PRICE, output_ms_per_input_token: 30 }]);
  const res = await post(withInput({ text: a(4001), style: undefined }));
  expectError(res, 400, "MODEL_INPUT_LIMIT");
});

// ---------------------------------------------------------------------------
// Pure: estimateCredits
// ---------------------------------------------------------------------------
test("ES-69 estimateCredits: the worked example is 83 units, 1660 ms, 3n and 4n", () => {
  // Spec also names the input part 1 and the output part 2. Setup: "assert units and length
  // only if the function returns them". The result holds no separate input or output credit
  // part (only quote and snapshot), so those two cannot be asserted; their sum (3n) is.
  const result = estimateCredits(
    { text: TEXT, voice_id: "mock-narrator", style: STYLE },
    R(),
  );
  expect(units(result)).toEqual({
    units: 83n,
    ms: 1660n,
    estimated: 3n,
    max: 4n,
  });
});

test("ES-71 estimateCredits: exact divisions are not rounded up", () => {
  const result = estimateCredits(
    { text: a(4000), voice_id: "mock-narrator" },
    R(),
  );
  expect(units(result)).toEqual({
    units: 4000n,
    ms: 80000n,
    estimated: 92n,
    max: 115n,
  });
});

test("ES-72 estimateCredits: a small remainder rounds up", () => {
  const result = estimateCredits(
    { text: a(1001), voice_id: "mock-narrator" },
    R(),
  );
  expect(units(result)).toEqual({
    units: 1001n,
    ms: 20020n,
    estimated: 25n,
    max: 32n,
  });
});

test("ES-73 estimateCredits: the fixed fee is added once", () => {
  const result = estimateCredits(
    { text: TEXT, voice_id: "mock-narrator", style: STYLE },
    R({ fixed_fee_credits: "5" }),
  );
  const { estimated, max } = units(result);
  expect({ estimated, max }).toEqual({ estimated: 8n, max: 10n });
});

test("ES-74 estimateCredits: a buffer of 1 bps still rounds up", () => {
  const result = estimateCredits(
    { text: a(4000), voice_id: "mock-narrator" },
    R({ reservation_buffer_bps: 1 }),
  );
  const { estimated, max } = units(result);
  expect({ estimated, max }).toEqual({ estimated: 92n, max: 93n });
});

// ---------------------------------------------------------------------------
// Route: bigint overflow
// ---------------------------------------------------------------------------
test("ES-78 answers 503 pricing when estimated credits do not fit a bigint", async () => {
  h.db.respond(isPricing, [{ ...PRICE, credits_per_unit: M }]);
  const res = await post(withInput({ text: a(3001), style: undefined }));
  expectError(res, 503, "PRICING_UNAVAILABLE");
});

test("ES-79 answers 503 pricing when max credits do not fit while estimated does", async () => {
  h.db.respond(isPricing, [{ ...PRICE, credits_per_unit: M }]);
  const res = await post(withInput({ text: a(2700), style: undefined }));
  expectError(res, 503, "PRICING_UNAVAILABLE");
});

test("ES-80 answers 503 pricing when the provider cost does not fit while credits do", async () => {
  h.db.respond(isPricing, [{ ...PRICE, provider_cost_micro_usd_per_unit: M }]);
  const res = await post(withInput({ text: a(3001), style: undefined }));
  expectError(res, 503, "PRICING_UNAVAILABLE");
});

// ---------------------------------------------------------------------------
// Route: dependency throws
// ---------------------------------------------------------------------------
test("ES-83 answers 500 without the error text when the pricing statement throws, and rolls back", async () => {
  h.db.respond(isPricing, new Error("boom-secret"));
  const res = await post(V());
  expectError(res, 500, "INTERNAL_ERROR", "Internal server error");
  expect(JSON.stringify(res.body)).not.toContain("boom-secret");
  expect(String(res.raw.body)).not.toContain("boom-secret");
  expect(h.db.calls.some(isRollback)).toBe(true);
  expect(h.db.calls.some(isCommit)).toBe(false);
});
