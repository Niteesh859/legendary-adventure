import type { Pool } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  assetRow,
  clip,
  closeServers,
  jobRow,
  orgLock,
  ownerPool,
  project,
  projectRow,
  runtimePool,
  serveApp,
  stillPending,
  tenant,
  type Tenant,
} from "../helpers/api-fixtures.js";

let OWNER: Pool;
let pool: Pool;

beforeAll(async () => {
  OWNER = await ownerPool();
  pool = runtimePool();
});
afterEach(async () => {
  await closeServers();
});
afterAll(async () => {
  await pool?.end();
  await OWNER?.end();
});

const FIFTEEN_DAYS = 15 * 24 * 3600;

async function baseline(status: "ACTIVE" | "ARCHIVED" = "ACTIVE") {
  const A = await tenant(OWNER);
  const P = await project(OWNER, A, { name: "Demo Reel", status });
  const app = await serveApp(pool, A.sub);
  return { A, P, app };
}

const projects = (t: Tenant) => "/v1/orgs/" + t.org + "/projects";

async function trashSeconds(id: string) {
  return (
    await OWNER.query<{ s: number }>(
      "select extract(epoch from (purge_after - trashed_at))::float8 as s from projects where id = $1",
      [id],
    )
  ).rows[0].s;
}

describe("projectAction", () => {
  it("PA-01 create stores a trimmed name under the caller", async () => {
    const { A, app } = await baseline();

    const res = await app.call("POST", projects(A), {
      body: { name: "  Teaser  " },
    });

    expect(res.status).toBe(201);
    expect(Object.keys(res.body).sort()).toEqual(
      [
        "id",
        "name",
        "status",
        "created_at",
        "trashed_at",
        "purge_after",
      ].sort(),
    );
    expect(res.body).toMatchObject({
      name: "Teaser",
      status: "ACTIVE",
      trashed_at: null,
      purge_after: null,
    });
    expect(typeof res.body.created_at).toBe("string");
    const row = await projectRow(OWNER, res.body.id);
    expect(row.created_by).toBe(A.user);
  });

  it("PA-02 an active name is taken whatever its case", async () => {
    const { A, app } = await baseline();

    const res = await app.call("POST", projects(A), {
      body: { name: "demo reel" },
    });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("PROJECT_NAME_TAKEN");
    expect(res.body.error.message).toBe("An active project has that name");
    const n = await OWNER.query(
      "select count(*)::int as n from projects where org_id = $1",
      [A.org],
    );
    expect(n.rows[0].n).toBe(1);
  });

  it("PA-03 two simultaneous creates of one name make one project", async () => {
    const { A, app } = await baseline();

    const results = await Promise.all([
      app.call("POST", projects(A), { body: { name: "Teaser" } }),
      app.call("POST", projects(A), { body: { name: "Teaser" } }),
    ]);

    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    const conflict = results.find((r) => r.status === 409)!;
    expect(conflict.body.error.code).toBe("PROJECT_NAME_TAKEN");
    const n = await OWNER.query(
      "select count(*)::int as n from projects where org_id = $1 and name = 'Teaser'",
      [A.org],
    );
    expect(n.rows[0].n).toBe(1);
  });

  it("PA-08 trash moves the project and its active clips together", async () => {
    const { A, P, app } = await baseline();
    const Q = await project(OWNER, A, { name: "Other" });
    const c1 = await clip(OWNER, A, { project: P });
    const c2 = await clip(OWNER, A, {
      project: P,
      deletion_status: "TRASHED",
    });
    const c3 = await clip(OWNER, A, { project: Q });
    const c2Before = await assetRow(OWNER, c2.id);
    const c3Before = await assetRow(OWNER, c3.id);

    const res = await app.call("DELETE", projects(A) + "/" + P);

    expect(res.status).toBe(204);
    const p = await projectRow(OWNER, P);
    expect(p.status).toBe("TRASHED");
    expect(p.prior_status).toBe("ACTIVE");
    expect(await trashSeconds(P)).toBe(FIFTEEN_DAYS);
    const a1 = await assetRow(OWNER, c1.id);
    expect(a1.deletion_status).toBe("TRASHED");
    expect(a1.trashed_by_project).toBe(P);
    expect(a1.trash_seconds).toBe(FIFTEEN_DAYS);
    const a2 = await assetRow(OWNER, c2.id);
    expect(a2.trashed_by_project).toBeNull();
    expect(a2.deletion_requested_at).toEqual(c2Before.deletion_requested_at);
    expect(a2.purge_after).toEqual(c2Before.purge_after);
    expect(await assetRow(OWNER, c3.id)).toEqual(c3Before);
  });

  it("PA-09 a project with an unresolved job cannot be trashed", async () => {
    const { A, P, app } = await baseline();
    await jobRow(OWNER, A, { project: P, status: "RECONCILING" });
    const c1 = await clip(OWNER, A, { project: P });

    const res = await app.call("DELETE", projects(A) + "/" + P);

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("PROJECT_HAS_ACTIVE_JOBS");
    expect((await projectRow(OWNER, P)).status).toBe("ACTIVE");
    expect((await assetRow(OWNER, c1.id)).deletion_status).toBe("ACTIVE");
  });

  it("PA-10 trash waits for the org lock and sees a job committed meanwhile", async () => {
    const { A, P, app } = await baseline();
    const lock = await orgLock(OWNER, A.org);
    try {
      await jobRow(lock.client, A, { project: P, status: "ACCEPTED" });

      const call = app.call("DELETE", projects(A) + "/" + P);
      const pendingAt300 = await stillPending(call);
      await lock.commit();
      const res = await call;

      expect(pendingAt300).toBe(true);
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe("PROJECT_HAS_ACTIVE_JOBS");
      expect((await projectRow(OWNER, P)).status).toBe("ACTIVE");
    } finally {
      await lock.rollback();
    }
  });

  it("PA-12 restore returns the prior status and only the clips that went with it", async () => {
    const { A, P, app } = await baseline("ARCHIVED");
    const c1 = await clip(OWNER, A, { project: P });
    const c2 = await clip(OWNER, A, {
      project: P,
      deletion_status: "TRASHED",
    });
    const trashed = await app.call("DELETE", projects(A) + "/" + P);
    expect(trashed.status).toBe(204);

    const res = await app.call("POST", projects(A) + "/" + P + "/restore");

    expect(res.status).toBe(204);
    const p = await projectRow(OWNER, P);
    expect(p).toMatchObject({
      status: "ARCHIVED",
      prior_status: null,
      trashed_at: null,
      purge_after: null,
    });
    const a1 = await assetRow(OWNER, c1.id);
    expect(a1).toMatchObject({
      deletion_status: "ACTIVE",
      deletion_requested_at: null,
      purge_after: null,
      trashed_by_project: null,
      project_id: P,
    });
    expect((await assetRow(OWNER, c2.id)).deletion_status).toBe("TRASHED");
  });

  it("PA-13 a restore blocked by a taken name rolls back the clips too", async () => {
    const { A, P, app } = await baseline();
    const c1 = await clip(OWNER, A, { project: P });
    const trashed = await app.call("DELETE", projects(A) + "/" + P);
    expect(trashed.status).toBe(204);
    await project(OWNER, A, { name: "Demo Reel" });

    const res = await app.call("POST", projects(A) + "/" + P + "/restore");

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("PROJECT_NAME_TAKEN");
    expect((await projectRow(OWNER, P)).status).toBe("TRASHED");
    const a1 = await assetRow(OWNER, c1.id);
    expect(a1.deletion_status).toBe("TRASHED");
    expect(a1.trashed_by_project).toBe(P);
  });

  it("PA-14 a purge request closes restoration for the project and its group", async () => {
    const { A, P, app } = await baseline();
    const c2 = await clip(OWNER, A, {
      project: P,
      deletion_status: "TRASHED",
    });
    const c1 = await clip(OWNER, A, { project: P });
    const trashed = await app.call("DELETE", projects(A) + "/" + P);
    expect(trashed.status).toBe(204);

    const purge = await app.call("POST", projects(A) + "/" + P + "/purge");
    const restore = await app.call("POST", projects(A) + "/" + P + "/restore");

    expect(purge.status).toBe(202);
    expect((await projectRow(OWNER, P)).status).toBe("PURGE_PENDING");
    expect((await assetRow(OWNER, c1.id)).deletion_status).toBe(
      "PURGE_PENDING",
    );
    expect((await assetRow(OWNER, c2.id)).deletion_status).toBe("TRASHED");
    expect(restore.status).toBe(409);
    expect(restore.body.error.code).toBe("INVALID_STATE");
  });
});
