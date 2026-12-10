/* eslint-disable @typescript-eslint/no-unused-vars -- test fakes and spec-shaped fixtures */
/**
 * Function 7: Projects (spec lines 555-707), Build cases only.
 * Drives the real API Lambda handler with API Gateway v2 events and a fake pg pool.
 */
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { SSMClient } from "@aws-sdk/client-ssm";
import { SQSClient } from "@aws-sdk/client-sqs";
import { S3Client } from "@aws-sdk/client-s3";
import {
  createFakePool,
  sqlError,
  type FakePool,
  type QueryCall,
} from "../helpers/fake-pool.js";
import { loadApiHandler } from "../helpers/load-api.js";
import type { EventOptions } from "../helpers/apigw.js";

// Reset spies and stubbed env before each test (the unit-test package ran
// with restoreMocks and unstubEnvs switched on).
beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const db = vi.hoisted(() => ({ current: undefined as FakePool | undefined }));
vi.mock("../../../src/database/client.js", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("../../../src/database/client.js")>();
  return { ...real, createPool: vi.fn(() => db.current!.pool) };
});

// ---- Baseline ids (spec, Function 7) ----
const ORG = "20000000-0000-4000-8000-000000000002";
const USER = "10000000-0000-4000-8000-000000000002";
const P1 = "30000000-0000-4000-8000-000000000001";
const P2 = "30000000-0000-4000-8000-000000000002";
const NEW = "c41d0000-0000-4000-8000-000000009e07";
const OTHER_ORG = "20000000-0000-4000-8000-000000000003";

const P1row = {
  id: P1,
  name: "Demo Reel",
  status: "ACTIVE",
  created_at: "2026-12-05T10:00:00.000000Z",
  trashed_at: null,
  purge_after: null,
};
const P2row = {
  id: P2,
  name: "Old Pilot",
  status: "ARCHIVED",
  created_at: "2026-11-20T10:00:00.000000Z",
  trashed_at: null,
  purge_after: null,
};
const NEWrow = {
  id: NEW,
  name: "Teaser",
  status: "ACTIVE",
  created_at: "2026-12-09T12:00:00.482913Z",
  trashed_at: null,
  purge_after: null,
};
const SIX_FIELDS = [
  "created_at",
  "id",
  "name",
  "purge_after",
  "status",
  "trashed_at",
];

/** rows(n): R1..Rn, each its own UUID, name Project k, ACTIVE, one second earlier per row. */
function rows(n: number) {
  const start = Date.UTC(2026, 11, 9, 12, 0, 0);
  return Array.from({ length: n }, (_, i) => {
    const k = i + 1;
    return {
      id: `31000000-0000-4000-8000-${String(k).padStart(12, "0")}`,
      name: `Project ${k}`,
      status: "ACTIVE",
      created_at: new Date(start - i * 1000).toISOString().replace("Z", "000Z"),
      trashed_at: null,
      purge_after: null,
    };
  });
}

// ---- SQL classifiers ----
// Statements are recognised as the Check org access spec defines them (spec Function 3, Setup): org access is a
// select naming memberships outside a transaction; the org lock is inside a transaction, names organizations and
// contains for update; the membership re-check is inside a transaction and names memberships.
const is = (word: string) => (c: QueryCall) =>
  new RegExp(`^\\s*${word}\\b`, "i").test(c.text);
/** True when the call sits between a BEGIN and its COMMIT/ROLLBACK in the current fake pool's log. */
function inTransaction(c: QueryCall) {
  const log = db.current!.calls;
  const at = log.lastIndexOf(c);
  let open = false;
  for (let i = 0; i < at; i++) {
    if (is("begin")(log[i])) open = true;
    else if (is("commit")(log[i]) || is("rollback")(log[i])) open = false;
  }
  return open;
}
const isProject = (c: QueryCall) => /\bprojects\b/i.test(c.text);
const isOrgLock = (c: QueryCall) =>
  inTransaction(c) &&
  /\borganizations\b/i.test(c.text) &&
  /for\s+update/i.test(c.text) &&
  !/memberships/i.test(c.text);
const isRecheck = (c: QueryCall) =>
  inTransaction(c) && /\bmemberships\b/i.test(c.text);
const isOrgAccess = (c: QueryCall) =>
  !inTransaction(c) && is("select")(c) && /\bmemberships\b/i.test(c.text);
const isInsert = (c: QueryCall) => isProject(c) && /^\s*insert\b/i.test(c.text);
const isUpdate = (c: QueryCall) => isProject(c) && /^\s*update\b/i.test(c.text);
const isLockedRead = (c: QueryCall) =>
  isProject(c) && /^\s*select\b/i.test(c.text) && /for\s+update/i.test(c.text);

/** A value is "sent" when it is a parameter or a literal in the statement text. */
const sent = (c: QueryCall, value: unknown) =>
  (c.values ?? []).some((v) => v === value || String(v) === String(value)) ||
  literal(String(value)).test(c.text);
/** A whole-word literal (so TRASHED does not match the trashed_at column). */
const literal = (value: string) =>
  new RegExp(
    `(^|[^a-z0-9_])${value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^a-z0-9_])`,
    "i",
  );
/** "Asks for n rows": n is a parameter or written as LIMIT n. */
const asksFor = (c: QueryCall, n: number) =>
  (c.values ?? []).some((v) => v === n || v === String(n)) ||
  new RegExp(`limit\\s+${n}\\b`, "i").test(c.text);

// ---- Fake pool with the default answers of the Setup ----
// Setup: "Use the row shapes of the Check org access tests" -> the membership row of Check org access V.
const OWNER_ROW = {
  org_id: ORG,
  user_id: USER,
  role: "OWNER",
  is_active: true,
};
const MEMBER_ROW = { ...OWNER_ROW, role: "MEMBER" };
function basePool() {
  const fake = createFakePool();
  fake
    .respond(/from\s+users\b/i, [{ id: USER, org_id: ORG, is_active: true }])
    .respond((c) => isOrgAccess(c), [OWNER_ROW])
    .respond(
      (c) => isOrgLock(c),
      [{ id: ORG, kind: "PERSONAL", is_active: true }],
    )
    .respond((c) => isRecheck(c), [OWNER_ROW]);
  return fake;
}

let awsSends: Array<{ mockClear(): unknown }> = [];
beforeEach(() => {
  db.current = basePool();
  awsSends = [
    vi.spyOn(SSMClient.prototype, "send"),
    vi.spyOn(SQSClient.prototype, "send"),
    vi.spyOn(S3Client.prototype, "send"),
  ];
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function act(options: EventOptions) {
  const { call } = await loadApiHandler();
  return call(options);
}

function expectNoAwsCalls() {
  for (const spy of awsSends) expect(spy).not.toHaveBeenCalled();
}

function expectError(
  res: Awaited<ReturnType<typeof act>>,
  status: number,
  code: string,
  message?: string,
) {
  expect(res.status).toBe(status);
  expect(res.body.error.code).toBe(code);
  if (message !== undefined) expect(res.body.error.message).toBe(message);
  expect(res.body.error.request_id).toBe(res.headers["x-request-id"]);
}

/** "Write order": from BEGIN on the log is BEGIN, org lock, re-check, the project statements, COMMIT. */
function expectWriteOrder(
  fake: FakePool,
  projectSteps: ((c: QueryCall) => boolean)[],
) {
  const begin = fake.calls.findIndex(is("begin"));
  expect(begin).toBeGreaterThanOrEqual(0);
  const tail = fake.calls.slice(begin);
  const steps = [
    is("begin"),
    isOrgLock,
    isRecheck,
    ...projectSteps,
    is("commit"),
  ];
  expect(tail.length).toBe(steps.length);
  steps.forEach((step, i) =>
    expect(step(tail[i]), `step ${i}: ${tail[i]?.text}`).toBe(true),
  );
}

function expectRolledBack(fake: FakePool) {
  expect(fake.calls.some(is("begin"))).toBe(true);
  expect(fake.calls.some(is("rollback"))).toBe(true);
  expect(fake.calls.some(is("commit"))).toBe(false);
}

function expectNoTransactionNoProject(fake: FakePool) {
  expect(fake.calls.some(is("begin"))).toBe(false);
  expect(fake.calls.some(isOrgLock)).toBe(false);
  expect(fake.calls.some(isProject)).toBe(false);
}

const nameTaken = () =>
  sqlError(
    'duplicate key value violates unique constraint "projects_active_name_uq"',
    {
      code: "23505",
      constraint: "projects_active_name_uq",
    },
  );

const listPath = `/v1/orgs/${ORG}/projects`;
const onePath = (id: string) => `/v1/orgs/${ORG}/projects/${id}`;

// ======================= List =======================

test("PJ-01 List happy path returns ACTIVE and ARCHIVED projects with next_cursor null", async () => {
  const fake = db.current!.respond((c) => isProject(c), [P1row, P2row]);
  const res = await act({ path: listPath });
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ items: [P1row, P2row], next_cursor: null });
  for (const item of res.body.items)
    expect(Object.keys(item).sort()).toEqual(SIX_FIELDS);
  const statements = fake.calls.filter(isProject);
  expect(statements).toHaveLength(1);
  expect(sent(statements[0], ORG)).toBe(true);
  expectNoAwsCalls();
});

test("PJ-02 List with no limit asks for 31 rows", async () => {
  const fake = db.current!.respond((c) => isProject(c), [P1row, P2row]);
  const res = await act({ path: listPath });
  expect(res.status).toBe(200);
  const [statement] = fake.calls.filter(isProject);
  expect(asksFor(statement, 31)).toBe(true);
  expectNoAwsCalls();
});

test("PJ-03 List with 31 rows returns R1..R30 and next_cursor is the id of R30", async () => {
  const r = rows(31);
  db.current!.respond((c) => isProject(c), r);
  const res = await act({ path: listPath });
  expect(res.status).toBe(200);
  expect(res.body.items).toEqual(r.slice(0, 30));
  expect(res.body.next_cursor).toBe(r[29].id);
  expect(res.raw.body).not.toContain(r[30].id);
  expectNoAwsCalls();
});

test("PJ-04 List with exactly 30 rows returns 30 items and next_cursor null", async () => {
  const r = rows(30);
  db.current!.respond((c) => isProject(c), r);
  const res = await act({ path: listPath });
  expect(res.status).toBe(200);
  expect(res.body.items).toHaveLength(30);
  expect(res.body.items).toEqual(r);
  expect(res.body.next_cursor).toBeNull();
  expectNoAwsCalls();
});

test("PJ-05 List for an org with no projects returns an empty page", async () => {
  const res = await act({ path: listPath });
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ items: [], next_cursor: null });
  expectNoAwsCalls();
});

test("PJ-06 List with limit=1 asks for 2 rows and returns R1 with next_cursor R1", async () => {
  const r = rows(2);
  const fake = db.current!.respond((c) => isProject(c), r);
  const res = await act({ path: listPath, query: { limit: "1" } });
  expect(res.status).toBe(200);
  const [statement] = fake.calls.filter(isProject);
  expect(asksFor(statement, 2)).toBe(true);
  expect(res.body.items).toEqual([r[0]]);
  expect(res.body.next_cursor).toBe(r[0].id);
  expectNoAwsCalls();
});

test("PJ-12 List with a cursor on the last page sends the cursor, asks for 3 rows, next_cursor null", async () => {
  const r = rows(4);
  const fake = db.current!.respond((c) => isProject(c), [r[2], r[3]]);
  const res = await act({
    path: listPath,
    query: { limit: "2", cursor: r[1].id },
  });
  expect(res.status).toBe(200);
  const [statement] = fake.calls.filter(isProject);
  expect(sent(statement, r[1].id)).toBe(true);
  expect(asksFor(statement, 3)).toBe(true);
  expect(res.body).toEqual({ items: [r[2], r[3]], next_cursor: null });
  expectNoAwsCalls();
});

test("PJ-14 List with project_id=P1 returns an empty page", async () => {
  // Arrange: record V for List's project statement on a separate fake pool, as the reference for "V's".
  const reference = (db.current = basePool().respond(
    (c) => isProject(c),
    [P1row, P2row],
  ));
  await act({ path: listPath });
  const [vStatement] = reference.calls.filter(isProject);
  expect(
    vStatement,
    "reference run of V for List issued no project statement",
  ).toBeDefined();
  const sameAsV = (c: QueryCall) =>
    c.text === vStatement.text &&
    JSON.stringify(c.values) === JSON.stringify(vStatement.values);
  // Spec: "Either no project statement is issued, or the one issued differs from V's and the fake returns no rows
  // for it". So the fake answers V's exact statement with V's rows, and anything else with no rows.
  const fake = (db.current = basePool().respond(
    (c) => isProject(c) && sameAsV(c),
    [P1row, P2row],
  ));
  for (const spy of awsSends) spy.mockClear();
  const res = await act({ path: listPath, query: { project_id: P1 } });
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ items: [], next_cursor: null });
  const statements = fake.calls.filter(isProject);
  expect(statements.some(sameAsV)).toBe(false);
  console.info(
    `PJ-14 form: ${statements.length === 0 ? "no project statement" : `${statements.length} project statement(s) differing from V's`}`,
  );
  expectNoAwsCalls();
});

// ======================= Read one =======================

test("PJ-23 Read one happy path returns P1row through a plain read", async () => {
  const fake = db.current!.respond((c) => isProject(c), [P1row]);
  const res = await act({ path: onePath(P1) });
  expect(res.status).toBe(200);
  expect(res.body).toEqual(P1row);
  const statements = fake.calls.filter(isProject);
  expect(statements).toHaveLength(1);
  expect(sent(statements[0], P1)).toBe(true);
  expect(sent(statements[0], ORG)).toBe(true);
  expect(fake.calls.some(is("begin"))).toBe(false);
  expect(fake.calls.some((c) => /for\s+update/i.test(c.text))).toBe(false);
  expectNoAwsCalls();
});

test("PJ-24 Read one returns an archived project", async () => {
  db.current!.respond((c) => isProject(c), [P2row]);
  const res = await act({ path: onePath(P2) });
  expect(res.status).toBe(200);
  expect(res.body).toEqual(P2row);
  expect(res.body.status).toBe("ARCHIVED");
  expectNoAwsCalls();
});

test("PJ-25 Read one of a missing project returns 404", async () => {
  const res = await act({ path: onePath(P1) });
  // Spec: "assert the code and report the message".
  expectError(res, 404, "NOT_FOUND");
  console.info(`PJ-25 404 message: ${res.body.error.message}`);
  expectNoAwsCalls();
});

test("PJ-26 Read one of a project of another org returns 404 and is scoped to ORG", async () => {
  const fake = db.current!.respond(
    (c) => isProject(c) && sent(c, OTHER_ORG),
    [P1row],
  );
  const res = await act({ path: onePath(P1) });
  expectError(res, 404, "NOT_FOUND");
  const [statement] = fake.calls.filter(isProject);
  expect(sent(statement, ORG)).toBe(true);
  expect(sent(statement, OTHER_ORG)).toBe(false);
  expectNoAwsCalls();
});

test("PJ-27 Read one of a project in the bin returns 404 and asks only for ACTIVE and ARCHIVED", async () => {
  const fake = db.current!;
  const res = await act({ path: onePath(P1) });
  expectError(res, 404, "NOT_FOUND");
  const [statement] = fake.calls.filter(isProject);
  expect(sent(statement, "ACTIVE")).toBe(true);
  expect(sent(statement, "ARCHIVED")).toBe(true);
  expect(sent(statement, "TRASHED")).toBe(false);
  expect(sent(statement, "PURGE_PENDING")).toBe(false);
  expectNoAwsCalls();
});

// ======================= Create =======================

test("PJ-31 Create happy path returns 201 with NEWrow in write order", async () => {
  const fake = db.current!.respond((c) => isInsert(c), [NEWrow]);
  const res = await act({
    method: "POST",
    path: listPath,
    body: { name: "Teaser" },
  });
  expect(res.status).toBe(201);
  expect(res.body).toEqual(NEWrow);
  expect(res.body.status).toBe("ACTIVE");
  expect(res.body.trashed_at).toBeNull();
  expect(res.body.purge_after).toBeNull();
  expectWriteOrder(fake, [isInsert]);
  const [insert] = fake.calls.filter(isInsert);
  // Spec: "insert values are Teaser, ORG and USER (as created_by)" -> exactly these three values, any order.
  expect([...(insert.values ?? [])].sort()).toEqual(
    ["Teaser", ORG, USER].sort(),
  );
  expect(insert.text).toMatch(/\bcreated_by\b/i);
  expectNoAwsCalls();
});

test("PJ-33 Create trims the name before the insert", async () => {
  const fake = db.current!.respond((c) => isInsert(c), [NEWrow]);
  const res = await act({
    method: "POST",
    path: listPath,
    body: { name: "  Teaser  " },
  });
  expect(res.status).toBe(201);
  const [insert] = fake.calls.filter(isInsert);
  expect(insert.values).toContain("Teaser");
  expect(insert.values).not.toContain("  Teaser  ");
  expectNoAwsCalls();
});

test("PJ-44 Create: every bad input is refused with 400 before any transaction", async () => {
  const cases: [string, unknown][] = [
    ["PJ-36 name over limit", { name: "a".repeat(201) }],
    ["PJ-38 empty name", { name: "" }],
    ["PJ-39 spaces only", { name: "   " }],
    ["PJ-40 name missing", {}],
    ["PJ-41 name not text", { name: 123 }],
    ["PJ-42 unknown field", { name: "Teaser", org_id: OTHER_ORG }],
    ["PJ-43 body not an object", ["Teaser"]],
  ];
  const outcomes = [];
  for (const [label, body] of cases) {
    const fake = (db.current = basePool().respond(
      (c) => isInsert(c),
      [NEWrow],
    ));
    const res = await act({ method: "POST", path: listPath, body });
    outcomes.push({
      label,
      status: res.status,
      code: res.body?.error?.code,
      message: res.body?.error?.message,
      begin: fake.calls.some(is("begin")),
      orgLock: fake.calls.some(isOrgLock),
      project: fake.calls.some(isProject),
    });
  }
  expect(outcomes).toEqual(
    cases.map(([label]) => ({
      label,
      status: 400,
      code: "INVALID_REQUEST",
      message: "Invalid request",
      begin: false,
      orgLock: false,
      project: false,
    })),
  );
  expectNoAwsCalls();
});

test("PJ-45 Create: 400 for an empty name wins over the 403 of a non-owner", async () => {
  const fake = db.current!.respond((c) => isRecheck(c), [MEMBER_ROW]);
  const res = await act({ method: "POST", path: listPath, body: { name: "" } });
  expectError(res, 400, "INVALID_REQUEST", "Invalid request");
  expect(fake.calls.some(is("begin"))).toBe(false);
  expectNoAwsCalls();
});

test("PJ-46 Create with a name taken by an active project returns 409 and rolls back", async () => {
  const fake = db.current!.respond((c) => isInsert(c), nameTaken());
  const res = await act({
    method: "POST",
    path: listPath,
    body: { name: "demo reel" },
  });
  expectError(
    res,
    409,
    "PROJECT_NAME_TAKEN",
    "An active project has that name",
  );
  expectRolledBack(fake);
  expectNoAwsCalls();
});

test("PJ-48 Create by a caller who is not owner returns 403 with no project statement", async () => {
  const fake = db.current!.respond((c) => isRecheck(c), [MEMBER_ROW]);
  const res = await act({
    method: "POST",
    path: listPath,
    body: { name: "Teaser" },
  });
  expectError(res, 403, "FORBIDDEN", "Access denied");
  expect(fake.calls.some(isProject)).toBe(false);
  expect(fake.calls.some(is("commit"))).toBe(false);
  expectNoAwsCalls();
});

test("PJ-49 Create when the insert throws returns 500 without leaking and rolls back", async () => {
  const fake = db.current!.respond(
    (c) => isInsert(c),
    new Error("boom-secret"),
  );
  const res = await act({
    method: "POST",
    path: listPath,
    body: { name: "Teaser" },
  });
  expectError(res, 500, "INTERNAL_ERROR", "Internal server error");
  expect(String(res.raw.body)).not.toContain("boom-secret");
  expectRolledBack(fake);
  expectNoAwsCalls();
});

// ======================= Rename =======================

test("PJ-50 Rename happy path returns the renamed project in write order", async () => {
  const fake = db.current!.respond(
    (c) => isUpdate(c),
    [{ ...P1row, name: "Showreel" }],
  );
  const res = await act({
    method: "PATCH",
    path: onePath(P1),
    body: { name: "Showreel" },
  });
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ ...P1row, name: "Showreel" });
  expectWriteOrder(fake, [isUpdate]);
  const [update] = fake.calls.filter(isUpdate);
  expect(update.values).toEqual(expect.arrayContaining(["Showreel", P1, ORG]));
  expectNoAwsCalls();
});

test("PJ-51 Rename an archived project to any name keeps it ARCHIVED", async () => {
  db.current!.respond((c) => isUpdate(c), [{ ...P2row, name: "Demo Reel" }]);
  const res = await act({
    method: "PATCH",
    path: onePath(P2),
    body: { name: "Demo Reel" },
  });
  expect(res.status).toBe(200);
  expect(res.body.status).toBe("ARCHIVED");
  expect(res.body.name).toBe("Demo Reel");
  expectNoAwsCalls();
});

test("PJ-57 Rename: every bad input is refused with 400 before any transaction", async () => {
  const cases: [string, string, unknown][] = [
    ["PJ-53 name over limit", onePath(P1), { name: "a".repeat(201) }],
    ["PJ-54 spaces only", onePath(P1), { name: "   " }],
    [
      "PJ-55 extra field",
      onePath(P1),
      { name: "Showreel", status: "ARCHIVED" },
    ],
    ["PJ-56 id not a UUID", onePath("not-a-uuid"), { name: "Showreel" }],
  ];
  const outcomes = [];
  for (const [label, path, body] of cases) {
    const fake = (db.current = basePool().respond(
      (c) => isUpdate(c),
      [{ ...P1row, name: "Showreel" }],
    ));
    const res = await act({ method: "PATCH", path, body });
    outcomes.push({
      label,
      status: res.status,
      code: res.body?.error?.code,
      message: res.body?.error?.message,
      begin: fake.calls.some(is("begin")),
      orgLock: fake.calls.some(isOrgLock),
      project: fake.calls.some(isProject),
    });
  }
  expect(outcomes).toEqual(
    cases.map(([label]) => ({
      label,
      status: 400,
      code: "INVALID_REQUEST",
      message: "Invalid request",
      begin: false,
      orgLock: false,
      project: false,
    })),
  );
  expectNoAwsCalls();
});

test("PJ-58 Rename when no row changes returns 404", async () => {
  const res = await act({
    method: "PATCH",
    path: onePath(P1),
    body: { name: "Showreel" },
  });
  expectError(res, 404, "NOT_FOUND");
  expectNoAwsCalls();
});

test("PJ-59 Rename of a project of another org returns 404 and is scoped to ORG", async () => {
  const fake = db.current!.respond(
    (c) => isUpdate(c) && sent(c, OTHER_ORG),
    [{ ...P1row, name: "Showreel" }],
  );
  const res = await act({
    method: "PATCH",
    path: onePath(P1),
    body: { name: "Showreel" },
  });
  expectError(res, 404, "NOT_FOUND");
  const [update] = fake.calls.filter(isUpdate);
  expect(sent(update, ORG)).toBe(true);
  expect(sent(update, OTHER_ORG)).toBe(false);
  expectNoAwsCalls();
});

test("PJ-60 Rename of a project in the bin returns 404 and the update names only ACTIVE and ARCHIVED", async () => {
  const fake = db.current!;
  const res = await act({
    method: "PATCH",
    path: onePath(P1),
    body: { name: "Showreel" },
  });
  expectError(res, 404, "NOT_FOUND");
  const [update] = fake.calls.filter(isUpdate);
  expect(sent(update, "ACTIVE")).toBe(true);
  expect(sent(update, "ARCHIVED")).toBe(true);
  expect(sent(update, "TRASHED")).toBe(false);
  expect(sent(update, "PURGE_PENDING")).toBe(false);
  expectNoAwsCalls();
});

test("PJ-61 Rename to a name taken by another active project returns 409 and rolls back", async () => {
  const fake = db.current!.respond((c) => isUpdate(c), nameTaken());
  const res = await act({
    method: "PATCH",
    path: onePath(P1),
    body: { name: "Demo Reel" },
  });
  expectError(
    res,
    409,
    "PROJECT_NAME_TAKEN",
    "An active project has that name",
  );
  expectRolledBack(fake);
  expectNoAwsCalls();
});

// ======================= Archive =======================

const archivePath = (id: string, action: "archive" | "unarchive") =>
  `/v1/orgs/${ORG}/projects/${id}/${action}`;
function stateFake(status: string | null) {
  return db
    .current!.respond(
      (c) => isLockedRead(c),
      status === null ? [] : [{ status }],
    )
    .respond((c) => isUpdate(c), { rows: [], rowCount: 1 });
}
const expectEmptyBody = (res: Awaited<ReturnType<typeof act>>) =>
  expect(res.raw.body === undefined || res.raw.body === "").toBe(true);

test("PJ-64 Archive from ACTIVE returns 204 and writes the locked read then the ARCHIVED update", async () => {
  const fake = stateFake("ACTIVE");
  const res = await act({ method: "POST", path: archivePath(P1, "archive") });
  expect(res.status).toBe(204);
  expectEmptyBody(res);
  expectWriteOrder(fake, [isLockedRead, isUpdate]);
  const [read] = fake.calls.filter(isLockedRead);
  expect(sent(read, P1)).toBe(true);
  expect(sent(read, ORG)).toBe(true);
  const [update] = fake.calls.filter(isUpdate);
  expect(sent(update, "ARCHIVED")).toBe(true);
  expect(fake.calls.some((c) => /\bassets\b/i.test(c.text))).toBe(false);
  expectNoAwsCalls();
});

test("PJ-65 Archive of a missing project returns 404 and no update", async () => {
  const fake = stateFake(null);
  const res = await act({ method: "POST", path: archivePath(P1, "archive") });
  expectError(res, 404, "NOT_FOUND");
  expect(fake.calls.some(isUpdate)).toBe(false);
  expectNoAwsCalls();
});

test("PJ-66 Archive of a project of another org returns 404, read scoped to ORG, no update", async () => {
  const fake = db
    .current!.respond(
      (c) => isLockedRead(c) && sent(c, OTHER_ORG),
      [{ status: "ACTIVE" }],
    )
    .respond((c) => isUpdate(c), { rows: [], rowCount: 1 });
  const res = await act({ method: "POST", path: archivePath(P1, "archive") });
  expectError(res, 404, "NOT_FOUND");
  const [read] = fake.calls.filter(isLockedRead);
  expect(sent(read, ORG)).toBe(true);
  expect(sent(read, OTHER_ORG)).toBe(false);
  expect(fake.calls.some(isUpdate)).toBe(false);
  expectNoAwsCalls();
});

test("PJ-67 Archive repeated on an archived project returns 409 INVALID_STATE and no update", async () => {
  const fake = stateFake("ARCHIVED");
  const res = await act({ method: "POST", path: archivePath(P1, "archive") });
  expectError(res, 409, "INVALID_STATE");
  expect(fake.calls.some(isUpdate)).toBe(false);
  expectNoAwsCalls();
});

test("PJ-68 Archive of a TRASHED project returns 409 INVALID_STATE and no update", async () => {
  const fake = stateFake("TRASHED");
  const res = await act({ method: "POST", path: archivePath(P1, "archive") });
  expectError(res, 409, "INVALID_STATE");
  expect(fake.calls.some(isUpdate)).toBe(false);
  expectNoAwsCalls();
});

test("PJ-69 Archive of a PURGE_PENDING project returns 409 INVALID_STATE and no update", async () => {
  const fake = stateFake("PURGE_PENDING");
  const res = await act({ method: "POST", path: archivePath(P1, "archive") });
  expectError(res, 409, "INVALID_STATE");
  expect(fake.calls.some(isUpdate)).toBe(false);
  expectNoAwsCalls();
});

test("PJ-72 Archive by a caller who is not owner returns 403, which wins over 404", async () => {
  const fake = stateFake(null).respond((c) => isRecheck(c), [MEMBER_ROW]);
  const res = await act({ method: "POST", path: archivePath(P1, "archive") });
  expectError(res, 403, "FORBIDDEN", "Access denied");
  expect(fake.calls.some(isProject)).toBe(false);
  expect(fake.calls.some(is("commit"))).toBe(false);
  expectNoAwsCalls();
});

// ======================= Unarchive =======================

test("PJ-74 Unarchive from ARCHIVED returns 204 and writes the locked read then the ACTIVE update", async () => {
  const fake = stateFake("ARCHIVED");
  const res = await act({ method: "POST", path: archivePath(P2, "unarchive") });
  expect(res.status).toBe(204);
  expectEmptyBody(res);
  expectWriteOrder(fake, [isLockedRead, isUpdate]);
  const [read] = fake.calls.filter(isLockedRead);
  expect(sent(read, P2)).toBe(true);
  expect(sent(read, ORG)).toBe(true);
  const [update] = fake.calls.filter(isUpdate);
  expect(sent(update, "ACTIVE")).toBe(true);
  expect(fake.calls.some((c) => /\bassets\b/i.test(c.text))).toBe(false);
  expectNoAwsCalls();
});

test("PJ-75 Unarchive of a missing project returns 404 and no update", async () => {
  const fake = stateFake(null);
  const res = await act({ method: "POST", path: archivePath(P2, "unarchive") });
  expectError(res, 404, "NOT_FOUND");
  expect(fake.calls.some(isUpdate)).toBe(false);
  expectNoAwsCalls();
});

test("PJ-76 Unarchive repeated on an active project returns 409 INVALID_STATE and no update", async () => {
  const fake = stateFake("ACTIVE");
  const res = await act({ method: "POST", path: archivePath(P2, "unarchive") });
  expectError(res, 409, "INVALID_STATE");
  expect(fake.calls.some(isUpdate)).toBe(false);
  expectNoAwsCalls();
});

test("PJ-77 Unarchive of a TRASHED project returns 409 INVALID_STATE and no update", async () => {
  const fake = stateFake("TRASHED");
  const res = await act({ method: "POST", path: archivePath(P2, "unarchive") });
  expectError(res, 409, "INVALID_STATE");
  expect(fake.calls.some(isUpdate)).toBe(false);
  expectNoAwsCalls();
});

test("PJ-78 Unarchive when the name is now taken returns 409 name taken and rolls back", async () => {
  const fake = stateFake("ARCHIVED").respond((c) => isUpdate(c), nameTaken());
  const res = await act({ method: "POST", path: archivePath(P2, "unarchive") });
  expectError(
    res,
    409,
    "PROJECT_NAME_TAKEN",
    "An active project has that name",
  );
  expectRolledBack(fake);
  expectNoAwsCalls();
});

test("PJ-81 Unarchive when the locked read throws returns 500 without leaking, no update, rolled back", async () => {
  const fake = stateFake("ARCHIVED").respond(
    (c) => isLockedRead(c),
    new Error("boom-secret"),
  );
  const res = await act({ method: "POST", path: archivePath(P2, "unarchive") });
  expectError(res, 500, "INTERNAL_ERROR", "Internal server error");
  expect(String(res.raw.body)).not.toContain("boom-secret");
  expect(fake.calls.some(isUpdate)).toBe(false);
  expectRolledBack(fake);
  expectNoAwsCalls();
});
