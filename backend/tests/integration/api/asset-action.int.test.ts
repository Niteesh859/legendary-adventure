import type { Pool } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  assetRow,
  clip,
  closeServers,
  orgLock,
  ownerPool,
  project,
  projectRow,
  runtimePool,
  serveApp,
  stillPending,
  tenant,
  type Queryable,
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

async function baseline() {
  const A = await tenant(OWNER);
  const P = await project(OWNER, A, { status: "ACTIVE" });
  const C = (await clip(OWNER, A, { project: P, deletion_status: "ACTIVE" }))
    .id;
  const app = await serveApp(pool, A.sub);
  return { A, P, C, app };
}

const asset = (t: Tenant, id: string) => "/v1/orgs/" + t.org + "/assets/" + id;

/** P to TRASHED and C to TRASHED with trashed_by_project = P, in one transaction. */
async function trashWithProject(t: Tenant, P: string, C: string) {
  const client = await OWNER.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `update projects set status = 'TRASHED', prior_status = status,
         trashed_at = now(), purge_after = now() + interval '15 days'
       where id = $1 and org_id = $2`,
      [P, t.org],
    );
    await client.query(
      `update assets set deletion_status = 'TRASHED', deletion_requested_at = now(),
         purge_after = now() + interval '15 days', trashed_by_project = $2
       where id = $1`,
      [C, P],
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

const toPurgePending = (db: Queryable, P: string) =>
  db.query("update projects set status = 'PURGE_PENDING' where id = $1", [P]);

describe("assetAction", () => {
  it("AA-01 trash puts the clip in the bin for 15 days", async () => {
    const { A, P, C, app } = await baseline();

    const res = await app.call("DELETE", asset(A, C));

    expect(res.status).toBe(204);
    expect(res.text).toBe("");
    const row = await assetRow(OWNER, C);
    expect(row.deletion_status).toBe("TRASHED");
    expect(row.trash_seconds).toBe(FIFTEEN_DAYS);
    expect(row.trashed_by_project).toBeNull();
    expect(row.project_id).toBe(P);
  });

  it("AA-03 restore brings a clip back into its live project", async () => {
    const { A, P, C, app } = await baseline();
    expect((await app.call("DELETE", asset(A, C))).status).toBe(204);

    const res = await app.call("POST", asset(A, C) + "/restore");

    expect(res.status).toBe(204);
    expect(await assetRow(OWNER, C)).toMatchObject({
      deletion_status: "ACTIVE",
      deletion_requested_at: null,
      purge_after: null,
      trashed_by_project: null,
      project_id: P,
    });
  });

  it("AA-04 a clip trashed alone comes back unfiled when its project is in the bin", async () => {
    const { A, P, C, app } = await baseline();
    expect((await app.call("DELETE", asset(A, C))).status).toBe(204);
    expect(
      (await app.call("DELETE", "/v1/orgs/" + A.org + "/projects/" + P)).status,
    ).toBe(204);

    const res = await app.call("POST", asset(A, C) + "/restore");

    expect(res.status).toBe(204);
    const row = await assetRow(OWNER, C);
    expect(row.deletion_status).toBe("ACTIVE");
    expect(row.project_id).toBeNull();
    expect((await projectRow(OWNER, P)).status).toBe("TRASHED");
  });

  it("AA-05 a clip that went with its project cannot return while the project is purged", async () => {
    const { A, P, C, app } = await baseline();
    await trashWithProject(A, P, C);
    await toPurgePending(OWNER, P);

    const res = await app.call("POST", asset(A, C) + "/restore");

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("INVALID_STATE");
    expect(res.body.error.message).toBe(
      "Parent project purge prevents restoration",
    );
    expect((await assetRow(OWNER, C)).deletion_status).toBe("TRASHED");
  });

  it("AA-07 a purge request closes restoration and repeats harmlessly", async () => {
    const { A, C, app } = await baseline();
    expect((await app.call("DELETE", asset(A, C))).status).toBe(204);

    const purge1 = await app.call("POST", asset(A, C) + "/purge");
    const after1 = (await assetRow(OWNER, C)).deletion_status;
    const restore = await app.call("POST", asset(A, C) + "/restore");
    const after2 = (await assetRow(OWNER, C)).deletion_status;
    const purge2 = await app.call("POST", asset(A, C) + "/purge");
    const after3 = (await assetRow(OWNER, C)).deletion_status;

    expect(purge1.status).toBe(202);
    expect(restore.status).toBe(409);
    expect(restore.body.error.code).toBe("INVALID_STATE");
    expect(purge2.status).toBe(202);
    expect([after1, after2, after3]).toEqual([
      "PURGE_PENDING",
      "PURGE_PENDING",
      "PURGE_PENDING",
    ]);
  });

  it("AA-09 a designed voice is not a clip", async () => {
    const { A, P, app } = await baseline();
    const V2 = (await clip(OWNER, A, { project: P, media_type: "voice" })).id;
    const snapshot = async () =>
      (await OWNER.query("select * from assets where id = $1", [V2])).rows[0];
    const before = await snapshot();

    const results = [
      await app.call("DELETE", asset(A, V2)),
      await app.call("POST", asset(A, V2) + "/restore"),
      await app.call("POST", asset(A, V2) + "/purge"),
    ];

    for (const res of results) {
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe("NOT_FOUND");
    }
    expect(await snapshot()).toEqual(before);
  });

  it("AA-12 a restore that waits for a project purge sees it", async () => {
    const { A, P, C, app } = await baseline();
    await trashWithProject(A, P, C);
    const lock = await orgLock(OWNER, A.org);
    try {
      await toPurgePending(lock.client, P);

      const call = app.call("POST", asset(A, C) + "/restore");
      const pendingAt300 = await stillPending(call);
      await lock.commit();
      const res = await call;

      expect(pendingAt300).toBe(true);
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe("INVALID_STATE");
      expect(res.body.error.message).toBe(
        "Parent project purge prevents restoration",
      );
      expect((await assetRow(OWNER, C)).deletion_status).toBe("TRASHED");
    } finally {
      await lock.rollback();
    }
  });
});
