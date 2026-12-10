/* eslint-disable @typescript-eslint/no-explicit-any -- test fakes and spec-shaped fixtures */
// Function 13: Admin. Spec: UNIT_TESTS/spec/unit-test-specifications.md lines 1381-1538.
// Units: router.use("/admin") gate, POST /admin/orgs/:orgId/credits/grants and
// PATCH /admin/accounts/:kind/:id in backend/src/phase2/api.ts, manualCreditGrant
// in backend/src/modules/credits/grants.ts, creditGrantRequest / adminAccount schemas.
//
// Setup (per spec): the app is built with createApp(log, deps) where the claims
// reader returns V of Read the caller, the database opener returns the fake pool,
// the admission loader returns nothing and the dispatcher and link signer are spies.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { configure as serverlessExpress } from "@codegenie/serverless-express";
import { SQSClient } from "@aws-sdk/client-sqs";
import { S3Client } from "@aws-sdk/client-s3";
import { SSMClient } from "@aws-sdk/client-ssm";
import { createApp } from "../../../src/app.js";
import {
  createFakePool,
  type Answer,
  type FakePool,
  type QueryCall,
} from "../helpers/fake-pool.js";
import {
  apiEvent,
  BASE_CLAIMS,
  BASE_ENV,
  lambdaContext,
  parseResponse,
  type ApiResponse,
  type EventOptions,
} from "../helpers/apigw.js";

// Reset spies and stubbed env before each test (the unit-test package ran
// with restoreMocks and unstubEnvs switched on).
beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

// ---------------------------------------------------------------- baseline ids
const ADMIN = "10000000-0000-4000-8000-000000000001";
const ADMIN_ORG = "20000000-0000-4000-8000-000000000001";
const USER = "10000000-0000-4000-8000-000000000002";
const ORG = "20000000-0000-4000-8000-000000000002";
const MEENA = "10000000-0000-4000-8000-000000000003";
const MEENA_ORG = "20000000-0000-4000-8000-000000000003";
const KIRAN = "10000000-0000-4000-8000-000000000009";
const TEAM_ORG = "20000000-0000-4000-8000-000000000007";
const NO_ID = "20000000-0000-4000-8000-000000000099";
const ADMIN2 = "10000000-0000-4000-8000-0000000000a2";

const KEY = "welcome-meena-1";
const KEY1 = `manual-grant:${MEENA_ORG}:${ADMIN}:${KEY}`;

const grantPath = (org: string) => `/v1/admin/orgs/${org}/credits/grants`;
const accountPath = (kind: string, id: string) =>
  `/v1/admin/accounts/${kind}/${id}`;

/** VG: the valid grant (worked example). */
const VG = (
  change: {
    org?: string;
    credits?: string;
    reason?: unknown;
    key?: string | null;
  } = {},
): EventOptions => ({
  method: "POST",
  path: grantPath(change.org ?? MEENA_ORG),
  headers: change.key === null ? {} : { "Idempotency-Key": change.key ?? KEY },
  body: {
    credits: change.credits ?? "50",
    reason: "reason" in change ? change.reason : "Welcome credits",
  },
});

const VA_BODY = { active: false, reason: "Chargeback under review" };
/** VA: the valid suspend. */
const VA = (
  change: { kind?: string; id?: string; body?: unknown } = {},
): EventOptions => ({
  method: "PATCH",
  path: accountPath(change.kind ?? "users", change.id ?? MEENA),
  body: "body" in change ? change.body : VA_BODY,
});

/** REPLAY: the earlier grant with its audit row, in the columns the code reads. */
const REPLAY_ROW = {
  grant_id: "29",
  credits: "50",
  reason: "Welcome credits",
  id: "29",
  available_delta: "50",
  target_type: "credit_grant",
  target_id: "29",
  action: "CREDIT_GRANT",
};

// ------------------------------------------------------- statement recognition
type Kind =
  | "BEGIN"
  | "COMMIT"
  | "ROLLBACK"
  | "user"
  | "gate"
  | "lock"
  | "recheck"
  | "replay"
  | "grant"
  | "update"
  | "audit"
  | "other";

/** Case-insensitive, quotes ignored, whitespace collapsed. */
const norm = (text: string) =>
  String(text ?? "")
    .toLowerCase()
    .replace(/["'`]/g, "")
    .replace(/\s+/g, " ")
    .trim();

function kindOf(call: QueryCall): Kind {
  const t = norm(call.text);
  if (/^begin\b/.test(t)) return "BEGIN";
  if (/^commit\b/.test(t)) return "COMMIT";
  if (/^rollback\b/.test(t)) return "ROLLBACK";
  if (t.includes("record_manual_credit_grant")) return "grant";
  if (/^insert into admin_audit\b/.test(t)) return "audit";
  if (/^update\b/.test(t) && /\b(users|organizations)\b/.test(t))
    return "update";
  if (t.includes("platform_admins"))
    return call.via === "pool" ? "gate" : "recheck";
  if (/^select\b/.test(t) && t.includes("credit_ledger")) return "replay";
  if (
    call.via === "client" &&
    t.includes("organizations") &&
    t.includes("for update")
  )
    return "lock";
  if (call.via === "pool" && /\bfrom users\b/.test(t)) return "user";
  return "other";
}

const is = (kind: Kind) => (call: QueryCall) => kindOf(call) === kind;
const ofKind = (fake: FakePool, kind: Kind) => fake.calls.filter(is(kind));

/**
 * Spec (Setup): "A value counts as sent when it is in the parameters of the
 * statement or written as a literal in its text." A text literal is a quoted
 * SQL string ('user') or, for booleans and numbers, the bare word (false). A
 * plain substring is NOT enough: "user" would otherwise match any column name
 * such as actor_user_id.
 */
function sent(call: QueryCall, value: unknown) {
  if ((call.values ?? []).some((v) => v === value)) return true;
  const text = String(call.text ?? "").toLowerCase();
  if (typeof value === "string")
    return text.includes(`'${value.replace(/'/g, "''").toLowerCase()}'`);
  if (typeof value === "boolean" || typeof value === "number")
    return new RegExp(`(^|[^a-z0-9_])${value}([^a-z0-9_]|$)`).test(text);
  return false;
}
/** An amount counts as sent when a parameter has the same digits. */
function amountSent(call: QueryCall, digits: string) {
  if (
    (call.values ?? []).some(
      (v) =>
        (typeof v === "string" ||
          typeof v === "number" ||
          typeof v === "bigint") &&
        String(v) === digits,
    )
  )
    return true;
  return new RegExp(`(^|[^0-9])${digits}([^0-9]|$)`).test(norm(call.text));
}
const sameDigits = (v: unknown, digits: string) =>
  (typeof v === "string" || typeof v === "number" || typeof v === "bigint") &&
  String(v) === digits;

// ------------------------------------------------------------------ fake pool
type PoolAnswers = Partial<
  Record<Exclude<Kind, "BEGIN" | "COMMIT" | "ROLLBACK" | "other">, Answer>
>;

const callerRow = (id: string, org: string) => ({
  id,
  org_id: org,
  is_active: true,
});
const gateRow = (id: string) => ({
  "?column?": 1,
  user_id: id,
  is_active: true,
  id,
  platform_admin_is_active: true,
  user_is_active: true,
});
const ADMIN_CALLER = callerRow(ADMIN, ADMIN_ORG);
const N_CALLER = callerRow(USER, ORG);

function makePool(answers: PoolAnswers = {}) {
  const fake = createFakePool();
  const defaults: Required<PoolAnswers> = {
    user: [ADMIN_CALLER],
    gate: [gateRow(ADMIN)],
    lock: [{ id: MEENA_ORG, kind: "PERSONAL", is_active: true }],
    recheck: [gateRow(ADMIN)],
    replay: [],
    grant: [{ grant_id: "29" }],
    update: (call: QueryCall) => ({
      rows: [{ id: (call.values ?? [])[0] }],
      rowCount: 1,
    }),
    audit: { rows: [], rowCount: 1 },
  };
  for (const [kind, answer] of Object.entries({ ...defaults, ...answers }))
    fake.respond(is(kind as Kind), answer as Answer);
  return fake;
}
const N_POOL = () => makePool({ user: [N_CALLER], gate: [] });

// ---------------------------------------------------------------- app harness
let deps: {
  admission: ReturnType<typeof vi.fn>;
  dispatch: ReturnType<typeof vi.fn>;
  signWav: ReturnType<typeof vi.fn>;
};
const aws = vi.hoisted(() => ({ sends: [] as unknown[] }));

beforeEach(() => {
  deps = {
    admission: vi.fn(async () => undefined),
    dispatch: vi.fn(async () => undefined),
    signWav: vi.fn(async () => "https://signed.example/wav"),
  };
  aws.sends = [];
  for (const Client of [SQSClient, S3Client, SSMClient])
    aws.sends.push(
      vi
        .spyOn(Client.prototype as any, "send")
        .mockRejectedValue(new Error("no AWS in unit tests")),
    );
});

afterEach(() => {
  // No SQS, S3 or SSM call is expected in any case.
  for (const spy of aws.sends) expect(spy).not.toHaveBeenCalled();
});

async function call(fake: FakePool, event: EventOptions): Promise<ApiResponse> {
  const app = createApp(() => undefined, {
    currentClaims: () => BASE_CLAIMS,
    issuer: BASE_ENV.COGNITO_ISSUER,
    clientId: BASE_ENV.COGNITO_CLIENT_ID,
    scope: "film-assets/access",
    database: async () => fake.pool as any,
    admission: deps.admission as any,
    dispatch: deps.dispatch as any,
    signWav: deps.signWav as any,
  });
  const proxy = serverlessExpress({ app, respondWithErrors: false });
  return parseResponse(await (proxy as any)(apiEvent(event), lambdaContext));
}

// ---------------------------------------------------------------- assertions
function expectError(
  res: ApiResponse,
  status: number,
  code: string,
  message?: string,
) {
  expect(res.status).toBe(status);
  expect(Object.keys(res.body).sort()).toEqual(["error"]);
  expect(Object.keys(res.body.error).sort()).toEqual([
    "code",
    "message",
    "request_id",
  ]);
  expect(res.body.error.code).toBe(code);
  if (message !== undefined) expect(res.body.error.message).toBe(message);
  expect(res.body.error.request_id).toBe(res.headers["x-request-id"]);
}
const expect400 = (res: ApiResponse) =>
  expectError(res, 400, "INVALID_REQUEST", "Invalid request");

function expectNoTransaction(fake: FakePool) {
  expect(ofKind(fake, "BEGIN")).toHaveLength(0);
  expect(fake.pool.connect).not.toHaveBeenCalled();
}
function expectRolledBack(fake: FakePool) {
  expect(ofKind(fake, "BEGIN")).toHaveLength(1);
  expect(ofKind(fake, "ROLLBACK")).toHaveLength(1);
  expect(ofKind(fake, "COMMIT")).toHaveLength(0);
}
const startsWithWrite = (call: QueryCall) =>
  /^(insert|update)\b/.test(norm(call.text));
const afterGate = (fake: FakePool) => {
  const at = fake.calls.findIndex(is("gate"));
  expect(at).toBeGreaterThanOrEqual(0);
  return fake.calls.slice(at + 1);
};

// =============================================================== Admin gate
test("AD-02 a caller who is not a platform admin cannot grant: 403, no transaction, nothing after the gate", async () => {
  const fake = N_POOL();

  const res = await call(fake, VG());

  expectError(res, 403, "FORBIDDEN");
  expectNoTransaction(fake);
  expect(fake.calls.filter(is("gate"))).toHaveLength(1);
  expect(afterGate(fake)).toEqual([]);
  expect(
    fake.texts().some((t) => norm(t).includes("record_manual_credit_grant")),
  ).toBe(false);
});

test("AD-03 a caller who is not a platform admin cannot suspend: 403, no transaction, no update or audit", async () => {
  const fake = N_POOL();

  const res = await call(fake, VA());

  expectError(res, 403, "FORBIDDEN");
  expectNoTransaction(fake);
  expect(ofKind(fake, "update")).toHaveLength(0);
  expect(ofKind(fake, "audit")).toHaveLength(0);
});

// Spec, Function 13 note above the case table: "AD-04 and AD-39 return a row
// that the real SQL may already filter out: they hold as written if the code
// compares the value itself; if the code filters in SQL, assert instead that
// the statement carries the filter (the active flags, PERSONAL) and report
// which form the code uses."
// So both tests feed exactly the spec's row. If the answer is the spec's
// (the code compared the value), every expected item is asserted. Otherwise the
// only permitted alternative is that the statement carries the filter.
const whereOf = (text: string) => {
  const t = norm(text);
  const at = t.indexOf(" where ");
  return at < 0 ? "" : t.slice(at);
};
/** `<ref>.is_active` appears in `where` as a positive condition (not negated, not = false). */
const positiveFlag = (where: string, ref: string) => {
  const flag = `\\b${ref}\\.is_active\\b`;
  return (
    new RegExp(flag).test(where) &&
    !new RegExp(`\\bnot ${flag}`).test(where) &&
    !new RegExp(`${flag} ?(=|is) ?(false|not true)`).test(where)
  );
};
function filtersAdminFlag(text: string) {
  const t = norm(text);
  const alias = /platform_admins(?: as)? (\w+)/.exec(t)?.[1];
  const where = whereOf(text);
  return (
    (alias !== undefined &&
      alias !== "where" &&
      alias !== "join" &&
      positiveFlag(where, alias)) ||
    positiveFlag(where, "platform_admins")
  );
}
const filtersPersonal = (text: string) =>
  /\bkind ?= ?personal\b/.test(whereOf(text)) &&
  !/\bnot \(?kind ?= ?personal\b/.test(whereOf(text));

test("AD-04 a switched-off admin row gets 403 with no transaction and no grant call", async () => {
  // Spec input: VG; the gate query returns its row with the platform_admins
  // active flag false (the users flag stays true).
  const inactive = {
    ...gateRow(ADMIN),
    is_active: false,
    platform_admin_is_active: false,
  };
  // The gate is answered the way Postgres would answer it: no row when the
  // statement filters on the platform_admins active flag, otherwise the
  // switched-off row for the code to compare. Either form must end in the
  // spec's 403, so a gate that does neither fails here.
  const fake = makePool({
    gate: (c: QueryCall) => (filtersAdminFlag(c.text) ? [] : [inactive]),
  });

  const res = await call(fake, VG());

  expectError(res, 403, "FORBIDDEN");
  expectNoTransaction(fake);
  expect(ofKind(fake, "grant")).toHaveLength(0);
  const gate = ofKind(fake, "gate")[0];
  expect(gate).toBeDefined();
  const form = filtersAdminFlag(gate.text)
    ? "filters in SQL"
    : "compares the value in code";
  console.info(`[AD-04] form used by the code: ${form}`);
});

test("AD-06 403 comes before the input checks of a grant", async () => {
  const fake = N_POOL();

  const res = await call(fake, {
    method: "POST",
    path: grantPath("not-a-uuid"),
    body: {},
  });

  expectError(res, 403, "FORBIDDEN");
  expectNoTransaction(fake);
});

test("AD-07 403 comes before a wrong kind and an unknown admin path", async () => {
  const inputs: EventOptions[] = [
    VA({ kind: "teams", id: MEENA }),
    { method: "GET", path: "/v1/admin/nope" },
  ];
  for (const input of inputs) {
    const fake = N_POOL();

    const res = await call(fake, input);

    expectError(res, 403, "FORBIDDEN");
    expectNoTransaction(fake);
  }
});

// ==================================================================== Grant
test("AD-14 grant happy path answers 200 with exactly grant_id and credits as strings", async () => {
  const fake = makePool();

  const res = await call(fake, VG());

  expect(res.status).toBe(200);
  expect(res.body).toStrictEqual({ grant_id: "29", credits: "50" });
  expect(typeof res.body.grant_id).toBe("string");
  expect(typeof res.body.credits).toBe("string");
});

test("AD-15 grant runs in one transaction with checks in the documented order", async () => {
  const fake = makePool();

  const res = await call(fake, VG());

  expect(res.status).toBe(200);
  const after = afterGate(fake);
  expect(after.map(kindOf)).toEqual([
    "BEGIN",
    "lock",
    "recheck",
    "replay",
    "grant",
    "COMMIT",
  ]);
  expect(after.every((c) => c.via === "client")).toBe(true);
  expect(fake.pool.connect).toHaveBeenCalledTimes(1);
  expect(sent(after[1], MEENA_ORG)).toBe(true);
  expect(sent(after[2], ADMIN)).toBe(true);
  expect(ofKind(fake, "ROLLBACK")).toHaveLength(0);
});

// record_manual_credit_grant builds the operation key itself
// ('manual-grant:' || org || ':' || actor || ':' || p_key, migration 0003),
// so the grant call takes the raw Idempotency-Key and the result is KEY1.
test("AD-16 grant call is sent org, admin, amount, the raw key, reason and request id in signature order", async () => {
  const fake = makePool();

  const res = await call(fake, VG());

  expect(res.status).toBe(200);
  const grants = ofKind(fake, "grant");
  expect(grants).toHaveLength(1);
  const values = grants[0].values ?? [];
  expect(values).toHaveLength(6);
  expect.soft(values[0]).toBe(MEENA_ORG);
  expect.soft(values[1]).toBe(ADMIN);
  expect.soft(sameDigits(values[2], "50")).toBe(true);
  expect.soft(values[3]).toBe(KEY);
  expect.soft(values[4]).toBe("Welcome credits");
  expect.soft(values[5]).toBe(res.headers["x-request-id"]);
});

test("AD-17 grant writes only through the SQL function, needs no membership and never dispatches", async () => {
  const fake = makePool();

  const res = await call(fake, VG());

  expect(res.status).toBe(200);
  expect(fake.calls.filter(startsWithWrite)).toEqual([]);
  expect(fake.texts().some((t) => norm(t).includes("memberships"))).toBe(false);
  expect(deps.dispatch).not.toHaveBeenCalled();
});

test("AD-18 a large amount keeps every digit", async () => {
  const fake = makePool({ grant: [{ grant_id: "30" }] });

  const res = await call(fake, VG({ credits: "9007199254740993" }));

  const grant = ofKind(fake, "grant")[0];
  expect(grant).toBeDefined();
  expect(amountSent(grant, "9007199254740993")).toBe(true);
  expect(amountSent(grant, "9007199254740992")).toBe(false);
  expect(res.status).toBe(200);
  expect(res.body).toStrictEqual({
    grant_id: "30",
    credits: "9007199254740993",
  });
});

test("AD-19 smallest amount 1 is granted", async () => {
  const fake = makePool();

  const res = await call(fake, VG({ credits: "1" }));

  expect(res.status).toBe(200);
  expect(res.body.credits).toBe("1");
  expect(amountSent(ofKind(fake, "grant")[0], "1")).toBe(true);
});

test("AD-20 an amount that is not positive is refused with 400", async () => {
  for (const credits of ["0", "-50"]) {
    const fake = makePool();

    const res = await call(fake, VG({ credits }));

    expect400(res);
    expectNoTransaction(fake);
  }
});

test("AD-21 an amount that is not a whole number in text is refused with 400", async () => {
  for (const credits of ["1.5", "abc", ""]) {
    const fake = makePool();

    const res = await call(fake, VG({ credits }));

    expect400(res);
    expectNoTransaction(fake);
  }
});

test("AD-26 a reason of 500 characters is accepted and sent whole", async () => {
  const fake = makePool();
  const reason = "a".repeat(500);

  const res = await call(fake, VG({ reason }));

  expect(res.status).toBe(200);
  expect(sent(ofKind(fake, "grant")[0], reason)).toBe(true);
});

test("AD-27 a reason outside 1 to 500 characters is refused with 400", async () => {
  for (const reason of ["", "a".repeat(501)]) {
    const fake = makePool();

    const res = await call(fake, VG({ reason }));

    expect400(res);
    expectNoTransaction(fake);
  }
});

test("AD-28 the reason is cleaned like job text before the grant call", async () => {
  const fake = makePool();

  const res = await call(fake, VG({ reason: "  Welcome\r\ncredits  " }));

  expect(res.status).toBe(200);
  const grant = ofKind(fake, "grant")[0];
  expect(grant).toBeDefined();
  expect(sent(grant, "Welcome\ncredits")).toBe(true);
  expect(
    (grant.values ?? []).some((v) => typeof v === "string" && v.includes("\r")),
  ).toBe(false);
});

test("AD-33 Idempotency-Key is required", async () => {
  const fake = makePool();

  const res = await call(fake, VG({ key: null }));

  expect400(res);
  expectNoTransaction(fake);
});

test("AD-38 a target org that does not exist gives 404 and rolls back", async () => {
  const fake = makePool({ lock: [] });

  const res = await call(fake, VG({ org: NO_ID }));

  expectError(res, 404, "NOT_FOUND");
  expect(ofKind(fake, "grant")).toHaveLength(0);
  expectRolledBack(fake);
});

test("AD-39 a team target org gives 404 and rolls back", async () => {
  // Spec input: VG with org TEAM_ORG; the org lock returns
  // { id: TEAM_ORG, kind: "TEAM", is_active: true }. See the spec sentence
  // quoted above AD-04 for the permitted alternate form.
  // The org lock is answered the way Postgres would answer it: no row when the
  // statement keeps only PERSONAL orgs, otherwise the TEAM row for the code to
  // compare. Either form must end in the spec's 404.
  const fake = makePool({
    lock: (c: QueryCall) =>
      filtersPersonal(c.text)
        ? []
        : [{ id: TEAM_ORG, kind: "TEAM", is_active: true }],
  });

  const res = await call(fake, VG({ org: TEAM_ORG }));

  expectError(res, 404, "NOT_FOUND");
  expect(ofKind(fake, "grant")).toHaveLength(0);
  expectRolledBack(fake);
  const lock = ofKind(fake, "lock")[0];
  expect(lock).toBeDefined();
  const form = filtersPersonal(lock.text)
    ? "filters in SQL"
    : "compares the value in code";
  console.info(`[AD-39] form used by the code: ${form}`);
});

test("AD-40 a caller who stopped being an active admin between the checks gets 403 and a rollback", async () => {
  const fake = makePool({ recheck: [] });

  const res = await call(fake, VG());

  expectError(res, 403, "FORBIDDEN");
  expect(ofKind(fake, "grant")).toHaveLength(0);
  expectRolledBack(fake);
});

test("AD-41 a missing org is reported before the second admin check", async () => {
  const fake = makePool({ lock: [], recheck: [] });

  const res = await call(fake, VG({ org: NO_ID }));

  expectError(res, 404, "NOT_FOUND");
});

test("AD-42 the replay lookup uses the operation key", async () => {
  const fake = makePool();

  const res = await call(fake, VG());

  expect(res.status).toBe(200);
  const replay = ofKind(fake, "replay");
  expect(replay).toHaveLength(1);
  expect(sent(replay[0], KEY1)).toBe(true);
});

test("AD-43 the same grant sent again is answered from the earlier grant", async () => {
  const fake = makePool({ replay: [REPLAY_ROW] });

  const res = await call(fake, VG());

  expect(res.status).toBe(200);
  expect(res.body).toStrictEqual({ grant_id: "29", credits: "50" });
  expect(ofKind(fake, "grant")).toHaveLength(0);
  expect(fake.calls.filter(startsWithWrite)).toEqual([]);
});

test("AD-44 the same key with different credits gets 409 IDEMPOTENCY_CONFLICT", async () => {
  const fake = makePool({ replay: [REPLAY_ROW] });

  const res = await call(fake, VG({ credits: "60" }));

  expectError(res, 409, "IDEMPOTENCY_CONFLICT");
  expect(ofKind(fake, "grant")).toHaveLength(0);
});

test("AD-45 the same key with a different reason gets 409 IDEMPOTENCY_CONFLICT", async () => {
  const fake = makePool({ replay: [REPLAY_ROW] });

  const res = await call(fake, VG({ reason: "Goodwill credits" }));

  expectError(res, 409, "IDEMPOTENCY_CONFLICT");
  expect(ofKind(fake, "grant")).toHaveLength(0);
});

test("AD-46 the replay compares the cleaned reason", async () => {
  const fake = makePool({ replay: [REPLAY_ROW] });

  const res = await call(fake, VG({ reason: "  Welcome credits  " }));

  expect(res.status).toBe(200);
  expect(res.body).toStrictEqual({ grant_id: "29", credits: "50" });
  expect(ofKind(fake, "grant")).toHaveLength(0);
});

test("AD-47 the idempotency key belongs to one admin", async () => {
  const fake = makePool({
    user: [callerRow(ADMIN2, ADMIN_ORG)],
    gate: [gateRow(ADMIN2)],
    recheck: [gateRow(ADMIN2)],
    replay: (c: QueryCall) => (sent(c, KEY1) ? [REPLAY_ROW] : []),
    grant: [{ grant_id: "30" }],
  });

  const res = await call(fake, VG());

  const replay = ofKind(fake, "replay");
  expect(replay).toHaveLength(1);
  expect(sent(replay[0], `manual-grant:${MEENA_ORG}:${ADMIN2}:${KEY}`)).toBe(
    true,
  );
  const grants = ofKind(fake, "grant");
  expect(grants).toHaveLength(1);
  expect(sent(grants[0], ADMIN2)).toBe(true);
  expect(res.status).toBe(200);
  expect(res.body.grant_id).toBe("30");
});

test("AD-48 the idempotency key belongs to one org", async () => {
  const fake = makePool({
    lock: [{ id: ORG, kind: "PERSONAL", is_active: true }],
    replay: (c: QueryCall) => (sent(c, KEY1) ? [REPLAY_ROW] : []),
    grant: [{ grant_id: "30" }],
  });

  const res = await call(fake, VG({ org: ORG }));

  const replay = ofKind(fake, "replay");
  expect(replay).toHaveLength(1);
  expect(sent(replay[0], `manual-grant:${ORG}:${ADMIN}:${KEY}`)).toBe(true);
  const grants = ofKind(fake, "grant");
  expect(grants).toHaveLength(1);
  expect(sent(grants[0], ORG)).toBe(true);
  expect(res.status).toBe(200);
  expect(res.body.grant_id).toBe("30");
});

test("AD-49 a replay is answered even when the org has been suspended since", async () => {
  const fake = makePool({
    lock: [{ id: MEENA_ORG, kind: "PERSONAL", is_active: false }],
    replay: [REPLAY_ROW],
  });

  const res = await call(fake, VG());

  expect(res.status).toBe(200);
  expect(res.body).toStrictEqual({ grant_id: "29", credits: "50" });
  expect(ofKind(fake, "grant")).toHaveLength(0);
});

test("AD-53 a suspended target org gets 409 ORGANIZATION_INACTIVE and a rollback", async () => {
  const fake = makePool({
    lock: [{ id: MEENA_ORG, kind: "PERSONAL", is_active: false }],
  });

  const res = await call(fake, VG());

  expectError(res, 409, "ORGANIZATION_INACTIVE");
  expect(ofKind(fake, "grant")).toHaveLength(0);
  expectRolledBack(fake);
});

test("AD-54 a grant that would not fit the wallet gets 409 CREDIT_LIMIT and no COMMIT", async () => {
  const fake = makePool({ grant: [{ grant_id: null }] });

  const res = await call(fake, VG());

  expectError(res, 409, "CREDIT_LIMIT");
  expect(res.body).not.toHaveProperty("grant_id");
  expect(res.body.error).not.toHaveProperty("grant_id");
  expect(ofKind(fake, "COMMIT")).toHaveLength(0);
});

// ======================================================= Suspend or restore
test("AD-60 suspend a user", async () => {
  const fake = makePool();

  const res = await call(fake, VA());

  expect(res.status).toBe(204);
  expect(res.body ?? "").toBe("");
  const [update] = ofKind(fake, "update");
  expect(update).toBeDefined();
  expect(norm(update.text)).toMatch(/\busers\b/);
  expect(norm(update.text)).not.toMatch(/\borganizations\b/);
  expect(sent(update, MEENA)).toBe(true);
  expect(sent(update, false)).toBe(true);
  const [audit] = ofKind(fake, "audit");
  expect(audit).toBeDefined();
  for (const value of [
    ADMIN,
    "USER_SUSPEND",
    "user",
    MEENA,
    "Chargeback under review",
  ])
    expect(sent(audit, value)).toBe(true);
});

test("AD-61 restore a user", async () => {
  const fake = makePool();

  const res = await call(
    fake,
    VA({ id: KIRAN, body: { active: true, reason: "Appeal accepted" } }),
  );

  expect(res.status).toBe(204);
  const [update] = ofKind(fake, "update");
  expect(update).toBeDefined();
  expect(norm(update.text)).toMatch(/\busers\b/);
  expect(sent(update, KIRAN)).toBe(true);
  expect(sent(update, true)).toBe(true);
  const [audit] = ofKind(fake, "audit");
  expect(audit).toBeDefined();
  for (const value of ["USER_REACTIVATE", "user", KIRAN, "Appeal accepted"])
    expect(sent(audit, value)).toBe(true);
});

test("AD-62 suspend an org", async () => {
  const fake = makePool();

  const res = await call(fake, VA({ kind: "organizations", id: MEENA_ORG }));

  expect(res.status).toBe(204);
  const [update] = ofKind(fake, "update");
  expect(update).toBeDefined();
  expect(norm(update.text)).toMatch(/\borganizations\b/);
  expect(norm(update.text)).not.toMatch(/\busers\b/);
  expect(sent(update, MEENA_ORG)).toBe(true);
  expect(sent(update, false)).toBe(true);
  const [audit] = ofKind(fake, "audit");
  expect(audit).toBeDefined();
  for (const value of ["ORG_SUSPEND", "organization", MEENA_ORG])
    expect(sent(audit, value)).toBe(true);
});

test("AD-63 restore an org", async () => {
  const fake = makePool();

  const res = await call(
    fake,
    VA({
      kind: "organizations",
      id: MEENA_ORG,
      body: { active: true, reason: "Appeal accepted" },
    }),
  );

  expect(res.status).toBe(204);
  const [update] = ofKind(fake, "update");
  expect(update).toBeDefined();
  expect(norm(update.text)).toMatch(/\borganizations\b/);
  expect(sent(update, true)).toBe(true);
  const [audit] = ofKind(fake, "audit");
  expect(audit).toBeDefined();
  for (const value of ["ORG_REACTIVATE", "organization", MEENA_ORG])
    expect(sent(audit, value)).toBe(true);
});

test("AD-64 the account change and its audit row share one transaction", async () => {
  const fake = makePool();

  const res = await call(fake, VA());

  expect(res.status).toBe(204);
  const after = afterGate(fake);
  expect(after.map(kindOf)).toEqual(["BEGIN", "update", "audit", "COMMIT"]);
  expect(after.every((c) => c.via === "client")).toBe(true);
  expect(fake.pool.connect).toHaveBeenCalledTimes(1);
  expect(fake.texts().some((t) => norm(t).includes("memberships"))).toBe(false);
});

test("AD-65 a kind that is not allowed gives 404", async () => {
  const fake = makePool();

  const res = await call(fake, VA({ kind: "teams" }));

  expectError(res, 404, "NOT_FOUND");
  expectNoTransaction(fake);
  expect(ofKind(fake, "update")).toHaveLength(0);
});

test("AD-66 near misses of the kind never reach a table", async () => {
  for (const kind of ["orgs", "user", "platform_admins"]) {
    const fake = makePool();

    const res = await call(fake, VA({ kind }));

    expectError(res, 404, "NOT_FOUND");
    expectNoTransaction(fake);
    expect(fake.calls.filter((c) => /^update\b/.test(norm(c.text)))).toEqual(
      [],
    );
  }
});

test("AD-70 active missing or not a boolean is refused with 400", async () => {
  const bodies = [
    { reason: "Chargeback under review" },
    { active: "false", reason: "Chargeback under review" },
    { active: 0, reason: "Chargeback under review" },
    { active: null, reason: "Chargeback under review" },
  ];
  for (const body of bodies) {
    const fake = makePool();

    const res = await call(fake, VA({ body }));

    expect400(res);
    expectNoTransaction(fake);
  }
});

test("AD-71 a reason is required to suspend or restore", async () => {
  for (const body of [{ active: false }, { active: false, reason: "" }]) {
    const fake = makePool();

    const res = await call(fake, VA({ body }));

    expect400(res);
    expectNoTransaction(fake);
    expect(ofKind(fake, "update")).toHaveLength(0);
  }
});

test("AD-76 an admin cannot suspend their own user row", async () => {
  const fake = makePool();

  const res = await call(fake, VA({ id: ADMIN }));

  expectError(res, 409, "INVALID_STATE");
  expect(ofKind(fake, "update")).toHaveLength(0);
  expect(ofKind(fake, "audit")).toHaveLength(0);
  expect(ofKind(fake, "COMMIT")).toHaveLength(0);
});

test("AD-78 the own-row rule holds for an upper-case id (assumed outcome)", async () => {
  const fake = makePool({
    user: [callerRow(ADMIN2, ADMIN_ORG)],
    gate: [gateRow(ADMIN2)],
  });

  const res = await call(fake, VA({ id: ADMIN2.toUpperCase() }));

  expectError(res, 409, "INVALID_STATE");
  expect(ofKind(fake, "update")).toHaveLength(0);
  expect(ofKind(fake, "audit")).toHaveLength(0);
});

test("AD-81 no row with that id gives 404, no audit row and a rollback", async () => {
  const fake = makePool({ update: { rows: [], rowCount: 0 } });

  const res = await call(fake, VA({ id: NO_ID }));

  expectError(res, 404, "NOT_FOUND");
  expect(ofKind(fake, "audit")).toHaveLength(0);
  expectRolledBack(fake);
});

test("AD-82 a failing audit insert rolls the change back and leaks nothing", async () => {
  const fake = makePool({ audit: new Error("boom-secret") });

  const res = await call(fake, VA());

  expectError(res, 500, "INTERNAL_ERROR", "Internal server error");
  expect(JSON.stringify(res.body)).not.toContain("boom-secret");
  expect(String(res.raw?.body ?? "")).not.toContain("boom-secret");
  expectRolledBack(fake);
});
