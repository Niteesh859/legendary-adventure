/* eslint-disable @typescript-eslint/no-explicit-any -- test fakes and spec-shaped fixtures */
/**
 * Function 12: Recycle bin (spec lines 1244-1380), Build cases only.
 *
 * Builds createApp + the phase2 router with a fake pg pool, a link-signer spy,
 * an admission loader that returns nothing and a dispatcher spy
 * (helpers/assets.helpers.ts), and drives it with API Gateway v2 events.
 *
 * Alternate forms the spec permits (expected values come from the spec only):
 * - Dates, RB-01, RB-03, RB-04 and RB-34: "if the code leaves now to the
 *   database (now() in the SQL), assert instead that the update sets the time
 *   from now() and purge_after to now() plus 15 days, and report it." Settled
 *   10 Dec 2026: RB-02 takes the same allowance.
 * - Status copies, RB-01, RB-02 and RB-17 (settled 10 Dec 2026): the SQL
 *   copies the locked row's own column (prior_status=status on trash,
 *   status=prior_status on restore), so the case asserts that copy; the fake
 *   row supplies the value the spec names.
 * - Clip placement, RB-45 and RB-47 only: "hold as written if the code decides
 *   itself; if the SQL decides, assert that the statement carries the rule".
 * - Lists: "if the SQL already makes the output names ..., the fake returns the
 *   out rows; if the code maps a raw row, it returns the raw rows ... and the
 *   code must produce the out rows." The fake picks the form per statement.
 */
import {
  afterEach,
  beforeEach,
  expect,
  test,
  vi,
  type MockInstance,
} from "vitest";
import { S3Client } from "@aws-sdk/client-s3";
import { SQSClient } from "@aws-sdk/client-sqs";
import { SSMClient } from "@aws-sdk/client-ssm";
import {
  createFakePool,
  sqlError,
  type FakePool,
  type QueryCall,
} from "../helpers/fake-pool.js";
import {
  ID,
  assigned,
  comparedTo,
  norm,
  phase2Caller,
  sent,
  makesOutputNames,
  selectedColumns,
  sentWord,
  statusFilterKeeps,
  setClause,
  whereClause,
  type SignerSpy,
} from "../helpers/assets.helpers.js";
import type { ApiResponse } from "../helpers/apigw.js";

// Reset spies and stubbed env before each test (the unit-test package ran
// with restoreMocks and unstubEnvs switched on).
beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

// ---- Baseline (V) ----
const { USER, ORG, OTHER_ORG, P1, P3, P4, A1, A2, J1, J2 } = ID;
const NOW = "2026-12-09T12:00:00.000Z";
const LATER = "2026-12-24T12:00:00.000Z";

const TP3out = {
  id: P3,
  name: "Spring Promo",
  status: "TRASHED",
  created_at: "2026-12-01T09:00:00.000000Z",
  trashed_at: "2026-12-08T09:00:00.000Z",
  purge_after: "2026-12-23T09:00:00.000Z",
};
const TP4out = {
  id: P4,
  name: "Winter Promo",
  status: "PURGE_PENDING",
  created_at: "2026-11-25T09:00:00.000000Z",
  trashed_at: "2026-12-02T09:00:00.000Z",
  purge_after: "2026-12-17T09:00:00.000Z",
};
const A2bin = {
  id: A2,
  job_id: J2,
  project_id: P1,
  title: "Fixture 2",
  media_type: "audio",
  bytes: "3360000",
  duration_ms: "70000",
  status: "TRASHED",
  created_at: "2026-12-06T10:00:15.000000Z",
  trashed_at: "2026-12-09T07:00:00.000Z",
  purge_after: "2026-12-24T07:00:00.000Z",
};
const A1bin = {
  id: A1,
  job_id: J1,
  project_id: P1,
  title: "Fixture 1",
  media_type: "audio",
  bytes: "4320000",
  duration_ms: "90000",
  status: "TRASHED",
  created_at: "2026-11-15T10:00:20.000000Z",
  trashed_at: "2026-12-09T12:00:00.000Z",
  purge_after: "2026-12-24T12:00:00.000Z",
};
/** Raw form of a bin clip row (spec Setup, Row form for the lists). */
type BinRow = Record<keyof typeof A1bin, string | null>;
function rawBin(out: BinRow) {
  return {
    id: out.id,
    org_id: ORG,
    job_id: out.job_id,
    project_id: out.project_id,
    title: out.title,
    media_type: out.media_type,
    bytes: out.bytes,
    details: { duration_ms: Number(out.duration_ms) },
    deletion_status: out.status,
    deletion_requested_at: out.trashed_at,
    purge_after: out.purge_after,
    trashed_by_project: null,
    created_at: out.created_at,
  };
}
const binRows = (outs: BinRow[]) => (c: QueryCall) =>
  makesOutputNames(c) ? outs : outs.map(rawBin);

const TA_ROW = {
  id: A1,
  media_type: "audio",
  deletion_status: "ACTIVE",
  trashed_by_project: null,
  project_id: P1,
};
const RA_ROW = {
  id: A2,
  media_type: "audio",
  deletion_status: "TRASHED",
  trashed_by_project: null,
  project_id: P1,
};

// ---- Statement recognition (case-insensitive, quotes ignored) ----
const t = (c: QueryCall) => norm(c.text);
const isSelect = (c: QueryCall) => /^select\b/.test(t(c));
const isProjectRead = (c: QueryCall) =>
  isSelect(c) && /\bprojects\b/.test(t(c)) && /for update/.test(t(c));
const isJobsCheck = (c: QueryCall) => isSelect(c) && /\bjobs\b/.test(t(c));
const isProjectUpdate = (c: QueryCall) => /^update projects\b/.test(t(c));
const isAssetRead = (c: QueryCall) =>
  isSelect(c) && /\bassets\b/.test(t(c)) && /for update/.test(t(c));
const isProjectStatusRead = (c: QueryCall) =>
  c.via === "client" &&
  isSelect(c) &&
  /\bprojects\b/.test(t(c)) &&
  !/for update/.test(t(c));
const isAssetUpdate = (c: QueryCall) => /^update assets\b/.test(t(c));
const isUpdate = (c: QueryCall) => /^update\b/.test(t(c));
const isDelete = (c: QueryCall) => /^delete\b/.test(t(c));
const isBegin = (c: QueryCall) => /^begin\b/.test(t(c));
const isListOf = (table: "projects" | "assets") => (c: QueryCall) =>
  c.via === "pool" &&
  isSelect(c) &&
  new RegExp(`\\bfrom ${table}\\b`).test(t(c));

function label(c: QueryCall): string {
  const s = t(c);
  if (/^begin\b/.test(s)) return "BEGIN";
  if (/^commit\b/.test(s)) return "COMMIT";
  if (/^rollback\b/.test(s)) return "ROLLBACK";
  if (/\bmemberships\b/.test(s)) return "membership";
  if (isSelect(c) && /\borganizations\b/.test(s) && /for update/.test(s))
    return "org lock";
  if (isProjectRead(c)) return "project read";
  if (isJobsCheck(c)) return "jobs check";
  if (isAssetRead(c)) return "asset read";
  if (isProjectStatusRead(c)) return "project status read";
  if (isProjectUpdate(c)) return "project update";
  if (isAssetUpdate(c)) return "asset update";
  return "other";
}

// ---- Per-test state ----
let fake: FakePool;
let signer: SignerSpy;
let dispatcher: ReturnType<typeof vi.fn>;
let awsSends: MockInstance<(...args: any[]) => any>[];
let call: ReturnType<typeof phase2Caller>;

beforeEach(() => {
  fake = createFakePool()
    .respond(/^\s*update\b/i, { rows: [], rowCount: 1 })
    .respond(/from users/i, [{ id: USER, org_id: ORG, is_active: true }])
    .respond(/from memberships/i, [{ role: "OWNER" }])
    .respond(/^\s*select\s+id\s+from\s+organizations[\s\S]*for update/i, [
      { id: ORG, kind: "PERSONAL", is_active: true },
    ]);
  signer = vi.fn(
    async (_key: string, ..._rest: unknown[]) => "https://signer.test/never",
  );
  dispatcher = vi.fn(async () => undefined);
  const refuse = async () => {
    throw new Error("AWS must not be called");
  };
  awsSends = [
    vi.spyOn(S3Client.prototype, "send").mockImplementation(refuse),
    vi.spyOn(SQSClient.prototype, "send").mockImplementation(refuse),
    vi.spyOn(SSMClient.prototype, "send").mockImplementation(refuse),
  ];
  call = phase2Caller({
    pool: fake.pool as any,
    signWav: signer,
    dispatch: dispatcher,
  });
  freeze(NOW);
});

afterEach(() => {
  vi.useRealTimers();
  // No SQS, S3 or SSM call, no signer and no dispatcher in any case.
  for (const spy of awsSends) expect(spy).not.toHaveBeenCalled();
  expect(signer).not.toHaveBeenCalled();
  expect(dispatcher).not.toHaveBeenCalled();
});

function freeze(iso: string) {
  vi.useRealTimers();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(iso));
}

function expectError(
  res: ApiResponse,
  status: number,
  code: string,
  message?: string,
) {
  expect(res.status).toBe(status);
  expect(res.body.error.code).toBe(code);
  if (message !== undefined) expect(res.body.error.message).toBe(message);
  expect(res.body.error.request_id).toBe(res.headers["x-request-id"]);
}

const expectEmpty = (res: ApiResponse) =>
  expect(res.body === "" || res.body === undefined).toBe(true);
const clientLabels = () =>
  fake.calls.filter((c) => c.via === "client").map(label);
const one = (pred: (c: QueryCall) => boolean) => {
  const found = fake.calls.filter(pred);
  expect(found).toHaveLength(1);
  return found[0];
};
const none = (pred: (c: QueryCall) => boolean) =>
  expect(fake.calls.filter(pred)).toHaveLength(0);
const lc = (v: unknown) =>
  v === null || v === undefined ? v : String(v).toLowerCase();

function expectWriteOrder(...statements: string[]) {
  expect(clientLabels()).toEqual([
    "BEGIN",
    "org lock",
    "membership",
    ...statements,
    "COMMIT",
  ]);
}
function expectRolledBack() {
  const labels = clientLabels();
  expect(labels).toContain("BEGIN");
  expect(labels).toContain("ROLLBACK");
  expect(labels).not.toContain("COMMIT");
}

/** The update sets a column to a value: as a parameter or a literal (case ignored). */
function expectSets(c: QueryCall, column: string, value: string | null) {
  const v = assigned(c, column);
  if (value === null)
    expect(
      v === null || lc(v) === "null",
      `${column} set to ${String(v)}`,
    ).toBe(true);
  else expect(lc(v), `${column}`).toBe(value.toLowerCase());
}
/** The update copies `column` from another column of the same row. */
function expectCopies(c: QueryCall, column: string, from: string) {
  expect(lc(assigned(c, column)), `${column}`).toBe(from);
}
function expectNotSet(c: QueryCall, column: string) {
  expect(setClause(c)).not.toMatch(new RegExp(`(?:^|,)\\s*${column}\\s*=`));
}

/**
 * The update sends a time column as `iso` (a Date for that instant or its ISO
 * string). Only for the cases the spec names (RB-01, RB-03, RB-04, RB-34) and
 * only when the SQL uses the database clock, `dbClockAllowed` accepts instead
 * "the time from now() and purge_after to now() plus 15 days".
 */
function expectTime(
  c: QueryCall,
  column: string,
  iso: string,
  days: 0 | 15,
  dbClockAllowed: boolean,
) {
  const v = assigned(c, column);
  if (
    dbClockAllowed &&
    typeof v === "string" &&
    /now\(\)|current_timestamp/.test(v)
  ) {
    const expr = v.replace(/\s+/g, "");
    if (days === 0) {
      expect(expr, column).toMatch(/^(now\(\)|current_timestamp)$/);
    } else {
      // literal interval '15 days', or an interval parameter of 15 days
      const m =
        /^(?:now\(\)|current_timestamp)\+(?:interval15days?|\$(\d+)(?:::interval)?)$/.exec(
          expr,
        );
      expect(m, `${column} = ${v}`).not.toBeNull();
      if (m?.[1])
        expect(
          String((c.values ?? [])[Number(m[1]) - 1]).replace(/\s+/g, ""),
        ).toMatch(/^15days?$/);
    }
  } else {
    expect(v, column).toBe(iso);
  }
}

const PROJECT_STATUSES = [
  "active",
  "archived",
  "trashed",
  "purge_pending",
  "deleted",
];

/**
 * What the clip-restore update does with project_id when the project is in
 * `status`: "kept" or "emptied".
 * - As written (the code decides): project_id not assigned, assigned itself or
 *   assigned P1 is kept; assigned null (parameter or literal) is emptied.
 * - SQL form (a CASE over the project's status; spec permits it for RB-45 and
 *   RB-47): read the rule the statement carries for that status.
 */
function projectIdFor(
  c: QueryCall,
  status: string,
): "kept" | "emptied" | "unknown" {
  const set = setClause(c);
  const m = /(?:^|,)\s*project_id\s*=\s*(case\b[\s\S]*?\bend\b|[^,]+)/.exec(
    set,
  );
  if (!m) return "kept";
  const expr = m[1].trim();
  const keepWord = (x: string) => /^(?:\w+\.)?project_id$/.test(x.trim());
  const nullWord = (x: string) => x.trim() === "null";
  if (!/^case\b/.test(expr)) {
    const v = assigned(c, "project_id");
    if (v === null || nullWord(String(v))) return "emptied";
    if (v === P1 || keepWord(String(v))) return "kept";
    return "unknown";
  }
  const when =
    /^case\b([\s\S]*?)\bthen\b([\s\S]*?)\belse\b([\s\S]*?)\bend$/.exec(expr);
  if (!when) return "unknown";
  const [, cond, thenPart, elsePart] = when;
  const listed = PROJECT_STATUSES.filter((s) =>
    new RegExp(`\\b${s}\\b`).test(cond),
  );
  const negated = /\bnot in\b|<>|!=/.test(cond);
  const matches = negated
    ? !listed.includes(status.toLowerCase())
    : listed.includes(status.toLowerCase());
  const branch = matches ? thenPart : elsePart;
  if (keepWord(branch)) return "kept";
  if (nullWord(branch)) return "emptied";
  return "unknown";
}

const TP = { method: "DELETE", path: `/v1/orgs/${ORG}/projects/${P1}` };
const RP = { method: "POST", path: `/v1/orgs/${ORG}/projects/${P1}/restore` };
const PP = { method: "POST", path: `/v1/orgs/${ORG}/projects/${P1}/purge` };
const TA = { method: "DELETE", path: `/v1/orgs/${ORG}/assets/${A1}` };
const RA = { method: "POST", path: `/v1/orgs/${ORG}/assets/${A2}/restore` };
const PA = { method: "POST", path: `/v1/orgs/${ORG}/assets/${A2}/purge` };

const projectRow = (status: string, prior_status: string | null) => (
  fake.respond(isProjectRead, [{ status, prior_status }]),
  undefined
);
const assetRow = (row: object) => (fake.respond(isAssetRead, [row]), undefined);

// ================= Trash project =================

test("RB-01 Trash project: from ACTIVE", async () => {
  projectRow("ACTIVE", null);
  fake.respond(isJobsCheck, []);

  const res = await call(TP);

  expect(res.status).toBe(204);
  expectEmpty(res);
  expectWriteOrder(
    "project read",
    "jobs check",
    "project update",
    "asset update",
  );
  const read = one(isProjectRead);
  expect(sent(read, P1) && sent(read, ORG)).toBe(true);
  const update = one(isProjectUpdate);
  expectSets(update, "status", "TRASHED");
  expectTime(update, "trashed_at", NOW, 0, true);
  expectTime(update, "purge_after", LATER, 15, true);
  // The locked row is ACTIVE, so prior_status=status stores ACTIVE.
  expectCopies(update, "prior_status", "status");
});

test("RB-02 Trash project: from ARCHIVED", async () => {
  projectRow("ARCHIVED", null);

  const res = await call(TP);

  expect(res.status).toBe(204);
  const update = one(isProjectUpdate);
  expectSets(update, "status", "TRASHED");
  expectTime(update, "trashed_at", NOW, 0, true);
  expectTime(update, "purge_after", LATER, 15, true);
  // The locked row is ARCHIVED, so prior_status=status stores ARCHIVED.
  expectCopies(update, "prior_status", "status");
});

test("RB-03 Trash project: its ACTIVE clips go with it", async () => {
  projectRow("ACTIVE", null);

  const res = await call(TP);

  expect(res.status).toBe(204);
  const update = one(isAssetUpdate);
  expectSets(update, "deletion_status", "TRASHED");
  expectTime(update, "deletion_requested_at", NOW, 0, true);
  expectTime(update, "purge_after", LATER, 15, true);
  expect(assigned(update, "trashed_by_project")).toBe(P1);
  expect(sent(update, ORG)).toBe(true);
  const where = whereClause(update);
  expect(lc(comparedTo(update, where, "deletion_status"))).toBe("active");
  expect(comparedTo(update, where, "project_id")).toBe(P1);
  expect(sentWord(update, "audio"), "limited to audio").toBe(false);
});

test("RB-04 Trash project: 15 days across a year end", async () => {
  freeze("2026-12-20T23:59:59.999Z");
  projectRow("ACTIVE", null);

  const res = await call(TP);

  expect(res.status).toBe(204);
  const project = one(isProjectUpdate);
  const assets = one(isAssetUpdate);
  expectTime(project, "trashed_at", "2026-12-20T23:59:59.999Z", 0, true);
  expectTime(project, "purge_after", "2027-01-04T23:59:59.999Z", 15, true);
  expectTime(
    assets,
    "deletion_requested_at",
    "2026-12-20T23:59:59.999Z",
    0,
    true,
  );
  expectTime(assets, "purge_after", "2027-01-04T23:59:59.999Z", 15, true);
});

test("RB-05 Trash project: already TRASHED is a quiet repeat", async () => {
  projectRow("TRASHED", "ACTIVE");
  // "the jobs check would return an unfinished job"
  fake.respond(isJobsCheck, [{ id: J1, status: "ACCEPTED", count: 1 }]);

  const res = await call(TP);

  expect(res.status).toBe(204);
  none(isJobsCheck);
  none(isUpdate);
});

test("RB-06 Trash project: from PURGE_PENDING gets 409 state", async () => {
  projectRow("PURGE_PENDING", "ACTIVE");

  const res = await call(TP);

  expectError(res, 409, "INVALID_STATE");
  none(isJobsCheck);
  none(isUpdate);
});

test("RB-07 Trash project: DELETED gets 404", async () => {
  projectRow("DELETED", null);

  const res = await call(TP);

  expectError(res, 404, "NOT_FOUND");
  none(isJobsCheck);
  none(isUpdate);
});

test("RB-09 Trash project: a project of another org gets 404", async () => {
  fake.respond(isProjectRead, (c) =>
    (c.values ?? []).includes(OTHER_ORG)
      ? [{ status: "ACTIVE", prior_status: null }]
      : [],
  );

  const res = await call(TP);

  expectError(res, 404, "NOT_FOUND");
  const read = one(isProjectRead);
  expect(sent(read, ORG)).toBe(true);
  expect(sent(read, OTHER_ORG)).toBe(false);
  none(isUpdate);
});

test("RB-10 Trash project: an unfinished job blocks it", async () => {
  projectRow("ACTIVE", null);
  // "the jobs check returns two rows (or a count of 2)"
  fake.respond(isJobsCheck, [
    { id: J1, status: "ACCEPTED", count: 2 },
    { id: J2, status: "PROCESSING", count: 2 },
  ]);

  const res = await call(TP);

  expectError(res, 409, "PROJECT_HAS_ACTIVE_JOBS");
  none(isUpdate);
  const jobs = one(isJobsCheck);
  expect(sent(jobs, P1) && sent(jobs, ORG)).toBe(true);
  for (const status of ["ACCEPTED", "PROCESSING", "RECONCILING"])
    expect(sent(jobs, status)).toBe(true);
});

test("RB-13 Trash project: a failed clip update rolls back the project update", async () => {
  projectRow("ACTIVE", null);
  fake.respond(isAssetUpdate, new Error("boom-secret"));

  const res = await call(TP);

  expectError(res, 500, "INTERNAL_ERROR", "Internal server error");
  expect(JSON.stringify(res.raw.body)).not.toContain("boom-secret");
  expectRolledBack();
});

// ================= Restore project =================

test("RB-16 Restore project: from TRASHED back to ACTIVE", async () => {
  projectRow("TRASHED", "ACTIVE");

  const res = await call(RP);

  expect(res.status).toBe(204);
  expectEmpty(res);
  expectWriteOrder("project read", "project update", "asset update");
  const read = one(isProjectRead);
  expect(sent(read, P1) && sent(read, ORG)).toBe(true);
  const update = one(isProjectUpdate);
  // Spec: "sets status ACTIVE (sent, or set from prior_status in the SQL)".
  expect(["active", "prior_status"]).toContain(lc(assigned(update, "status")));
  expectSets(update, "prior_status", null);
  expectSets(update, "trashed_at", null);
  expectSets(update, "purge_after", null);
});

test("RB-17 Restore project: from TRASHED back to ARCHIVED", async () => {
  projectRow("TRASHED", "ARCHIVED");

  const res = await call(RP);

  expect(res.status).toBe(204);
  const update = one(isProjectUpdate);
  // The locked row's prior_status is ARCHIVED, so status=prior_status restores ARCHIVED.
  expectCopies(update, "status", "prior_status");
  expectSets(update, "prior_status", null);
  expectSets(update, "trashed_at", null);
  expectSets(update, "purge_after", null);
});

test("RB-18 Restore project: only the clips trashed with it come back", async () => {
  projectRow("TRASHED", "ACTIVE");

  const res = await call(RP);

  expect(res.status).toBe(204);
  const update = one(isAssetUpdate);
  const where = whereClause(update);
  expect(comparedTo(update, where, "trashed_by_project")).toBe(P1);
  expect(comparedTo(update, where, "org_id")).toBe(ORG);
  expect(where).not.toMatch(/\bproject_id\b/);
  expectSets(update, "deletion_status", "ACTIVE");
  expectSets(update, "deletion_requested_at", null);
  expectSets(update, "purge_after", null);
  expectSets(update, "trashed_by_project", null);
});

test("RB-19 Restore project: its name was taken while it was in the bin", async () => {
  projectRow("TRASHED", "ACTIVE");
  fake.respond(
    isProjectUpdate,
    sqlError("duplicate key value violates unique constraint", {
      code: "23505",
      constraint: "projects_active_name_uq",
    }),
  );

  const res = await call(RP);

  expectError(
    res,
    409,
    "PROJECT_NAME_TAKEN",
    "An active project has that name",
  );
  expectRolledBack();
  none(isAssetUpdate);
});

test("RB-20 Restore project: from ACTIVE gets 409 state", async () => {
  projectRow("ACTIVE", null);

  const res = await call(RP);

  expectError(res, 409, "INVALID_STATE");
  none(isUpdate);
});

test("RB-22 Restore project: from PURGE_PENDING gets 409 state", async () => {
  projectRow("PURGE_PENDING", "ACTIVE");

  const res = await call(RP);

  expectError(res, 409, "INVALID_STATE");
  none(isUpdate);
});

// ================= Purge project =================

test("RB-26 Purge project: from TRASHED", async () => {
  projectRow("TRASHED", "ACTIVE");

  const res = await call(PP);

  expect(res.status).toBe(202);
  expectEmpty(res);
  expectWriteOrder("project read", "project update", "asset update");
  const read = one(isProjectRead);
  expect(sent(read, P1) && sent(read, ORG)).toBe(true);
  expectSets(one(isProjectUpdate), "status", "PURGE_PENDING");
  const assets = one(isAssetUpdate);
  expectSets(assets, "deletion_status", "PURGE_PENDING");
  const where = whereClause(assets);
  expect(comparedTo(assets, where, "trashed_by_project")).toBe(P1);
  expect(comparedTo(assets, where, "org_id")).toBe(ORG);
});

const UNTOUCHED = [
  "trashed_at",
  "purge_after",
  "prior_status",
  "deletion_requested_at",
  "project_id",
  "s3_key",
  "mime_type",
  "bytes",
  "checksum_sha256",
];

test("RB-27 Purge project: rows, files and dates stay", async () => {
  projectRow("TRASHED", "ACTIVE");

  const res = await call(PP);

  expect(res.status).toBe(202);
  none(isDelete);
  const updates = fake.calls.filter(isUpdate);
  expect(updates.length).toBeGreaterThan(0);
  for (const update of updates)
    for (const column of UNTOUCHED) expectNotSet(update, column);
  // signer and S3 client: asserted in afterEach
});

test("RB-28 Purge project: from PURGE_PENDING is accepted again", async () => {
  projectRow("PURGE_PENDING", "ACTIVE");

  const res = await call(PP);

  expect(res.status).toBe(202);
  expectEmpty(res);
  none(isDelete);
  for (const update of fake.calls.filter(isUpdate)) {
    const columns = setClause(update)
      .split(",")
      .map((part) => part.split("=")[0].trim());
    for (const column of columns) {
      expect(["status", "deletion_status"]).toContain(column);
      expectSets(update, column, "PURGE_PENDING");
    }
  }
});

test("RB-29 Purge project: from ACTIVE gets 409 state", async () => {
  projectRow("ACTIVE", null);

  const res = await call(PP);

  expectError(res, 409, "INVALID_STATE");
  none(isUpdate);
});

// ================= Clips =================

test("RB-34 Trash clip: from ACTIVE (worked example)", async () => {
  assetRow(TA_ROW);

  const res = await call(TA);

  expect(res.status).toBe(204);
  expectEmpty(res);
  expectWriteOrder("asset read", "asset update");
  const read = one(isAssetRead);
  expect(sent(read, A1) && sent(read, ORG)).toBe(true);
  const update = one(isAssetUpdate);
  expectSets(update, "deletion_status", "TRASHED");
  expectTime(update, "deletion_requested_at", NOW, 0, true);
  expectTime(update, "purge_after", LATER, 15, true);
  expectNotSet(update, "trashed_by_project");
  expectNotSet(update, "project_id");
});

test("RB-37 Trash clip: already TRASHED is a quiet repeat", async () => {
  assetRow({ ...TA_ROW, deletion_status: "TRASHED" });

  const res = await call(TA);

  expect(res.status).toBe(204);
  none(isAssetUpdate);
});

test("RB-38 Trash clip: from PURGE_PENDING gets 409 state", async () => {
  assetRow({ ...TA_ROW, deletion_status: "PURGE_PENDING" });

  const res = await call(TA);

  expectError(res, 409, "INVALID_STATE");
  none(isAssetUpdate);
});

test("RB-39 Trash clip: DELETED gets 404", async () => {
  assetRow({ ...TA_ROW, deletion_status: "DELETED" });

  const res = await call(TA);

  expectError(res, 404, "NOT_FOUND");
  none(isAssetUpdate);
});

test("RB-44 Restore clip: from TRASHED, its project ACTIVE", async () => {
  assetRow(RA_ROW);
  fake.respond(isProjectStatusRead, [{ status: "ACTIVE" }]);

  const res = await call(RA);

  expect(res.status).toBe(204);
  expectEmpty(res);
  expect(clientLabels().filter((l) => l !== "project status read")).toEqual([
    "BEGIN",
    "org lock",
    "membership",
    "asset read",
    "asset update",
    "COMMIT",
  ]);
  const read = one(isAssetRead);
  expect(sent(read, A2) && sent(read, ORG)).toBe(true);
  const update = one(isAssetUpdate);
  expectSets(update, "deletion_status", "ACTIVE");
  expectSets(update, "deletion_requested_at", null);
  expectSets(update, "purge_after", null);
  expectSets(update, "trashed_by_project", null);
  // "project_id is not emptied"
  expect(projectIdFor(update, "ACTIVE")).toBe("kept");
});

test("RB-45 Restore clip: its project is still in the bin, so it comes back in no project", async () => {
  assetRow({ ...RA_ROW, trashed_by_project: P1 });
  // Answer as Postgres would: the TRASHED project row comes back only if the
  // statement's status filter keeps it.
  fake.respond(isProjectStatusRead, (c: QueryCall) =>
    statusFilterKeeps(c, "TRASHED") ? [{ status: "TRASHED" }] : [],
  );

  const res = await call(RA);

  expect(res.status).toBe(204);
  const update = one(isAssetUpdate);
  // "the asset update sets project_id to null" (or, SQL form, carries that rule for a TRASHED project)
  expect(projectIdFor(update, "TRASHED")).toBe("emptied");
  expectSets(update, "deletion_status", "ACTIVE");
  expectSets(update, "deletion_requested_at", null);
  expectSets(update, "purge_after", null);
  expectSets(update, "trashed_by_project", null);
});

test("RB-47 Restore clip: its project is ARCHIVED, so project_id stays", async () => {
  assetRow(RA_ROW);
  fake.respond(isProjectStatusRead, [{ status: "ARCHIVED" }]);

  const res = await call(RA);

  expect(res.status).toBe(204);
  // "project_id is not emptied" (or, SQL form, the statement keeps it for an ARCHIVED project)
  expect(projectIdFor(one(isAssetUpdate), "ARCHIVED")).toBe("kept");
});

test("RB-49 Restore clip: from ACTIVE gets 409 state", async () => {
  assetRow({ ...RA_ROW, deletion_status: "ACTIVE" });

  const res = await call(RA);

  expectError(res, 409, "INVALID_STATE");
  none(isAssetUpdate);
});

test("RB-50 Restore clip: from PURGE_PENDING gets 409 state", async () => {
  assetRow({ ...RA_ROW, deletion_status: "PURGE_PENDING" });

  const res = await call(RA);

  expectError(res, 409, "INVALID_STATE");
  none(isAssetUpdate);
});

test("RB-53 Purge clip: from TRASHED records the purge request only", async () => {
  assetRow(RA_ROW);

  const res = await call(PA);

  expect(res.status).toBe(202);
  expectEmpty(res);
  expectWriteOrder("asset read", "asset update");
  const read = one(isAssetRead);
  expect(sent(read, A2) && sent(read, ORG)).toBe(true);
  const update = one(isAssetUpdate);
  expectSets(update, "deletion_status", "PURGE_PENDING");
  for (const column of [...UNTOUCHED, "trashed_by_project"])
    expectNotSet(update, column);
  // "The update sets no date": no time column, no clock in the SET, no Date sent.
  const set = setClause(update);
  expect(set).not.toMatch(/(?:^|,)\s*\w+_at\s*=/);
  expect(set).not.toMatch(/now\(\)|current_timestamp|interval/);
  expect((update.values ?? []).some((v) => v instanceof Date)).toBe(false);
  none(isDelete);
  // link signer not called: asserted in afterEach
});

test("RB-54 Purge clip: already PURGE_PENDING is a quiet repeat", async () => {
  assetRow({ ...RA_ROW, deletion_status: "PURGE_PENDING" });

  const res = await call(PA);

  expect(res.status).toBe(202);
  none(isAssetUpdate);
});

test("RB-55 Purge clip: from ACTIVE gets 409 state", async () => {
  assetRow({ ...RA_ROW, deletion_status: "ACTIVE" });

  const res = await call(PA);

  expectError(res, 409, "INVALID_STATE");
  none(isAssetUpdate);
});

// ================= Lists =================

test("RB-60 Bin list of projects: lists trashed projects without prior_status", async () => {
  // Like Postgres, prior_status comes back only if the SELECT names it.
  fake.respond(isListOf("projects"), (c: QueryCall) => {
    const extra = selectedColumns(c).includes("prior_status")
      ? { prior_status: "ACTIVE" }
      : {};
    return [
      { ...TP3out, ...extra },
      { ...TP4out, ...extra },
    ];
  });

  const res = await call({ path: `/v1/orgs/${ORG}/recycle-bin/projects` });

  expect(res.status).toBe(200);
  expect(sent(one(isListOf("projects")), ORG)).toBe(true);
  expect(fake.calls.some(isBegin)).toBe(false);
  for (const item of res.body.items) {
    expect(item).not.toHaveProperty("prior_status");
    expect(Object.keys(item).sort()).toEqual(Object.keys(TP3out).sort());
  }
  expect(res.body).toEqual({ items: [TP3out, TP4out], next_cursor: null });
});

test("RB-65 Bin list of clips: worked example", async () => {
  fake.respond(isListOf("assets"), binRows([A2bin, A1bin]));

  const res = await call({ path: `/v1/orgs/${ORG}/recycle-bin/assets` });

  expect(res.status).toBe(200);
  expect(res.body).toEqual({ items: [A2bin, A1bin], next_cursor: null });
  // "trashed_at comes from deletion_requested_at and status from deletion_status":
  // shown by the output in the raw form; in the out form, by the statement's aliases.
  const listCall = one(isListOf("assets"));
  if (makesOutputNames(listCall)) {
    const list = t(listCall);
    expect(list).toMatch(/deletion_requested_at\b[^,]*\bas trashed_at\b/);
    expect(list).toMatch(/deletion_status\b[^,]*\bas status\b/);
  }
  for (const item of res.body.items) {
    expect(Object.keys(item).sort()).toEqual(Object.keys(A2bin).sort());
    for (const hidden of [
      "s3_key",
      "attempt_id",
      "mime_type",
      "details",
      "trashed_by_project",
    ])
      expect(item).not.toHaveProperty(hidden);
  }
});

test("RB-67 Bin list of clips: filter by project", async () => {
  fake.respond(isListOf("assets"), binRows([A2bin]));

  const res = await call({
    path: `/v1/orgs/${ORG}/recycle-bin/assets`,
    query: { project_id: P1 },
  });

  expect(res.status).toBe(200);
  expect(res.body).toEqual({ items: [A2bin], next_cursor: null });
  const list = one(isListOf("assets"));
  expect(sent(list, P1) && sent(list, ORG)).toBe(true);
});
