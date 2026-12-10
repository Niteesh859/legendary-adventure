/* eslint-disable @typescript-eslint/no-explicit-any -- test fakes and spec-shaped fixtures */
/**
 * Spec Function 12 (Recycle bin), cases new or changed at commit f780e6b:
 * the clip restore and the state of the project the clip belongs to.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { S3Client } from "@aws-sdk/client-s3";
import { SQSClient } from "@aws-sdk/client-sqs";
import { SSMClient } from "@aws-sdk/client-ssm";
import {
  createFakePool,
  type FakePool,
  type QueryCall,
} from "../helpers/fake-pool.js";
import {
  ID,
  assigned,
  norm,
  phase2Caller,
  setClause,
} from "../helpers/assets.helpers.js";

beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const NOW = "2026-12-09T12:00:00.000Z";
const RESTORE_A2 = `/v1/orgs/${ID.ORG}/assets/${ID.A2}/restore`;
const PURGE_BLOCK = "Parent project purge prevents restoration";

// ---- Statement recognition (case-insensitive, quotes ignored) ----
const isSelect = (c: QueryCall) => /^select\b/.test(norm(c.text));
const is = {
  begin: (c: QueryCall) => /^begin\b/.test(norm(c.text)),
  commit: (c: QueryCall) => /^commit\b/.test(norm(c.text)),
  rollback: (c: QueryCall) => /^rollback\b/.test(norm(c.text)),
  users: (c: QueryCall) => isSelect(c) && /\bfrom users\b/.test(norm(c.text)),
  membership: (c: QueryCall) => /\bmemberships\b/.test(norm(c.text)),
  orgLock: (c: QueryCall) =>
    /\borganizations\b/.test(norm(c.text)) &&
    /for update/.test(norm(c.text)) &&
    !/\bmemberships\b/.test(norm(c.text)),
  assetLock: (c: QueryCall) =>
    isSelect(c) &&
    /\bassets\b/.test(norm(c.text)) &&
    /for update/.test(norm(c.text)),
  projectRead: (c: QueryCall) =>
    isSelect(c) && /\bprojects\b/.test(norm(c.text)),
  assetUpdate: (c: QueryCall) => /^update assets\b/.test(norm(c.text)),
  projectUpdate: (c: QueryCall) => /^update projects\b/.test(norm(c.text)),
};

/** The statement is about project `id`: sent as a parameter or written as a literal. */
const asksFor = (c: QueryCall, id: string) =>
  (c.values ?? []).includes(id) || norm(c.text).includes(id);

/**
 * Whether a row with `status` survives the statement's WHERE status filter.
 * Recognises `status in (...)`, `status not in (...)`, `status = x` and
 * `status <> x` / `status != x`. A statement with no status filter keeps the
 * row (the code then compares the status itself).
 */
function statusFilterKeeps(c: QueryCall, status: string) {
  const t = norm(c.text);
  const at = t.indexOf(" where ");
  const where = at < 0 ? "" : t.slice(at);
  const s = status.toLowerCase();
  const list = (body: string) => body.split(",").map((v) => v.trim());
  let m = /\bstatus not in \(([^)]*)\)/.exec(where);
  if (m) return !list(m[1]).includes(s);
  m = /\bstatus in \(([^)]*)\)/.exec(where);
  if (m) return list(m[1]).includes(s);
  m = /\bstatus ?(?:<>|!=) ?(\w+)/.exec(where);
  if (m) return m[1] !== s;
  m = /\bstatus ?= ?(\w+)/.exec(where);
  if (m) return m[1] === s;
  return true;
}

/** V-RA: the asset locked read row and the project status read answer. */
function restorePool(o: {
  trashedByProject: string | null;
  projectStatus: string;
}): FakePool {
  const fake = createFakePool();
  const assetRow = {
    id: ID.A2,
    media_type: "audio",
    deletion_status: "TRASHED",
    trashed_by_project: o.trashedByProject,
    project_id: ID.P1,
  };
  fake
    .respond(is.users, [{ id: ID.USER, org_id: ID.ORG, is_active: true }])
    .respond(is.orgLock, [{ id: ID.ORG, kind: "PERSONAL", is_active: true }])
    .respond(is.membership, [{ role: "OWNER", is_active: true }])
    // Project status read: a select naming projects after the asset locked read.
    // Answered the way Postgres would answer it for the one project row of the
    // case (id P1, org ORG, status o.projectStatus): no row unless the statement
    // asks for P1, and no row when its status filter excludes the case's status.
    .respond(
      (c) => is.projectRead(c) && fake.calls.some(is.assetLock),
      (c: QueryCall) =>
        asksFor(c, ID.P1) && statusFilterKeeps(c, o.projectStatus)
          ? [{ status: o.projectStatus }]
          : [],
    )
    .respond(is.assetLock, [assetRow])
    .respond(is.assetUpdate, { rows: [], rowCount: 1 })
    .respond(is.projectUpdate, { rows: [], rowCount: 1 });
  return fake;
}

function route(fake: FakePool) {
  const signWav = vi.fn(async (_key: string) => "https://signed.example/never");
  const dispatch = vi.fn(async () => undefined);
  const call = phase2Caller({
    database: async () => fake.pool as any,
    admission: async () => undefined,
    signWav,
    dispatch,
  });
  return { call, signWav, dispatch };
}

const rolledBack = (fake: FakePool) =>
  fake.calls.some(is.begin) &&
  fake.calls.some(is.rollback) &&
  !fake.calls.some(is.commit);

/** "Sets X to null": null is sent for X, or the SQL writes X = null. */
const setsNull = (call: QueryCall, column: string) => {
  const value = assigned(call, column);
  return (
    value === null || (typeof value === "string" && value.trim() === "null")
  );
};

/**
 * project_id placement. The case holds when null is sent or written for
 * project_id; when the SQL itself decides with
 * `CASE WHEN EXISTS (... status IN (<list>)) THEN project_id ELSE NULL END`
 * (or the reverse form), the rule it carries is evaluated for the project
 * status of the case.
 */
function projectIdAfterRestore(call: QueryCall, projectStatus: string) {
  if (setsNull(call, "project_id"))
    return { emptied: true, form: "null written or sent" };
  const set = setClause(call);
  const m =
    /project_id\s*=\s*case when exists \((.*?)\) then (\w+) else (\w+) end/.exec(
      set,
    );
  if (!m) return { emptied: false, form: `unrecognised: ${set}` };
  const list = /status in \(([^)]*)\)/.exec(m[1])?.[1];
  if (!list) return { emptied: false, form: `no status list: ${m[1]}` };
  const statuses = list.split(",").map((s) => s.trim().toUpperCase());
  const inList = statuses.includes(projectStatus);
  const chosen = inList ? m[2] : m[3];
  return {
    emptied: chosen === "null",
    form: `SQL decides: CASE WHEN EXISTS (status IN (${statuses.join(",")})) THEN ${m[2]} ELSE ${m[3]}`,
  };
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
});

describe("Recycle bin: clip restore (f780e6b)", () => {
  it("RB-46 a clip trashed on its own comes back in no project when its project is PURGE_PENDING", async () => {
    const fake = restorePool({
      trashedByProject: null,
      projectStatus: "PURGE_PENDING",
    });
    const { call, signWav } = route(fake);

    const res = await call({ method: "POST", path: RESTORE_A2 });

    expect(res.status).toBe(204);
    expect(res.body === undefined || res.body === "").toBe(true);
    const updates = fake.calls.filter(is.assetUpdate);
    expect(updates).toHaveLength(1);
    const update = updates[0];
    expect(String(assigned(update, "deletion_status")).toUpperCase()).toBe(
      "ACTIVE",
    );
    for (const column of [
      "deletion_requested_at",
      "purge_after",
      "trashed_by_project",
    ])
      expect(setsNull(update, column), column).toBe(true);
    const placement = projectIdAfterRestore(update, "PURGE_PENDING");
    expect(placement.emptied, placement.form).toBe(true);
    expect(signWav).not.toHaveBeenCalled();
    expect(awsSends.every((s) => s.mock.calls.length === 0)).toBe(true);
  });

  for (const [id, status] of [
    ["RB-73", "PURGE_PENDING"],
    ["RB-74", "DELETED"],
  ] as const) {
    it(`${id} refuses to restore a clip trashed with its project when that project is ${status}`, async () => {
      const fake = restorePool({
        trashedByProject: ID.P1,
        projectStatus: status,
      });
      const { call, signWav } = route(fake);

      const res = await call({ method: "POST", path: RESTORE_A2 });

      expect(res.status).toBe(409);
      expect(res.body).toEqual({
        error: {
          code: "INVALID_STATE",
          message: PURGE_BLOCK,
          request_id: res.headers["x-request-id"],
        },
      });
      expect(fake.calls.some(is.assetUpdate)).toBe(false);
      expect(fake.calls.some(is.projectUpdate)).toBe(false);
      expect(rolledBack(fake)).toBe(true);
      expect(signWav).not.toHaveBeenCalled();
      expect(awsSends.every((s) => s.mock.calls.length === 0)).toBe(true);
    });
  }
});
