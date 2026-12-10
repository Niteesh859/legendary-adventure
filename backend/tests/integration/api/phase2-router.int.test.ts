import type { Pool } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  admin,
  audit,
  clip,
  closeServers,
  jobRow,
  orgLock,
  ownerPool,
  project,
  runtimePool,
  serveApp,
  stillPending,
  tenant,
  within,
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

async function baseline() {
  const A = await tenant(OWNER);
  const P = await project(OWNER, A, { status: "ACTIVE" });
  const C = (await clip(OWNER, A, { project: P, title: "Fixture 1" })).id;
  const app = await serveApp(pool, A.sub);
  return { A, P, C, app };
}

const assetPath = (t: Tenant, id: string) =>
  "/v1/orgs/" + t.org + "/assets/" + id;
const V = { body: { title: "Take 2" } };

async function title(id: string) {
  return (await OWNER.query("select title from assets where id = $1", [id]))
    .rows[0].title;
}

/** Every column of the asset except title and updated_at. */
async function assetSnapshot(id: string) {
  const row = (await OWNER.query("select * from assets where id = $1", [id]))
    .rows[0];
  delete row.title;
  delete row.updated_at;
  return row;
}

const JOB_FIELDS = [
  "id",
  "project_id",
  "service",
  "status",
  "reserved_credits",
  "charged_credits",
  "safe_error_code",
  "created_at",
];

describe("phase2 router", () => {
  it("PH-01 a write waits for the org lock", async () => {
    const { A, C, app } = await baseline();
    const lock = await orgLock(OWNER, A.org);
    try {
      const call = app.call("PATCH", assetPath(A, C), V);
      const pendingAt300 = await stillPending(call);
      await lock.commit();
      const res = await call;

      expect(pendingAt300).toBe(true);
      expect(res.status).toBe(200);
      expect(res.body.title).toBe("Take 2");
    } finally {
      await lock.rollback();
    }
  });

  it("PH-02 a lock on one org does not block another", async () => {
    const { A, C, app } = await baseline();
    const B = await tenant(OWNER);
    await clip(OWNER, B, { project: null });
    const lock = await orgLock(OWNER, B.org);
    try {
      const res = await within(app.call("PATCH", assetPath(A, C), V), 2000);

      expect(res.status).toBe(200);
      expect(res.body.title).toBe("Take 2");
    } finally {
      await lock.commit();
    }
  });

  it("PH-03 a suspension made while the write waits is seen", async () => {
    const { A, C, app } = await baseline();
    const lock = await orgLock(OWNER, A.org);
    try {
      const call = app.call("PATCH", assetPath(A, C), V);
      await stillPending(call);
      await lock.client.query(
        "update organizations set is_active = false where id = $1",
        [A.org],
      );
      await lock.commit();
      const res = await call;

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("FORBIDDEN");
      expect(await title(C)).toBe("Fixture 1");
    } finally {
      await lock.rollback();
    }
  });

  it("PH-06 a job's detail shows eight safe fields and only to its org", async () => {
    const { A, P, app } = await baseline();
    const B = await tenant(OWNER);
    const J = await jobRow(OWNER, A, {
      project: P,
      status: "COMPLETED",
      charged: 3,
      reserved: 4,
    });
    const appB = await serveApp(pool, B.sub);

    const mine = await app.call("GET", "/v1/orgs/" + A.org + "/jobs/" + J);
    const theirs = await appB.call("GET", "/v1/orgs/" + B.org + "/jobs/" + J);

    expect(mine.status).toBe(200);
    expect(Object.keys(mine.body).sort()).toEqual([...JOB_FIELDS].sort());
    expect(mine.body.reserved_credits).toBe("4");
    expect(mine.body.charged_credits).toBe("3");
    expect(theirs.status).toBe(404);
    expect(theirs.body.error.code).toBe("NOT_FOUND");
  });

  it("PH-08 the title route changes only the title", async () => {
    const { A, P, C, app } = await baseline();
    const trashed = (
      await clip(OWNER, A, {
        project: P,
        deletion_status: "TRASHED",
        title: "Fixture 1",
      })
    ).id;
    const before = await assetSnapshot(C);

    const first = await app.call("PATCH", assetPath(A, C), {
      body: { title: "  Take 2  " },
    });
    const second = await app.call("PATCH", assetPath(A, trashed), V);

    expect(first.status).toBe(200);
    expect(first.body.title).toBe("Take 2");
    expect(await title(C)).toBe("Take 2");
    expect(await assetSnapshot(C)).toEqual(before);
    expect(second.status).toBe(404);
    expect(await title(trashed)).toBe("Fixture 1");
  });

  it("PH-11 an admin suspends a user, with its audit row, and the user is stopped", async () => {
    const M = await admin(OWNER);
    const U = await tenant(OWNER);
    const adminApp = await serveApp(pool, M.sub);
    const userApp = await serveApp(pool, U.sub);

    const res = await adminApp.call(
      "PATCH",
      "/v1/admin/accounts/users/" + U.user,
      { body: { active: false, reason: "abuse" } },
    );
    const me = await userApp.call("GET", "/v1/me");

    expect(res.status).toBe(204);
    const active = (
      await OWNER.query("select is_active from users where id = $1", [U.user])
    ).rows[0].is_active;
    expect(active).toBe(false);
    const rows = await audit(OWNER, U.user);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: "USER_SUSPEND",
      target_type: "user",
      reason: "abuse",
      actor_user_id: M.user,
    });
    expect(me.status).toBe(403);
  });

  it("PH-13 an admin cannot change their own row", async () => {
    const M = await admin(OWNER);
    const adminApp = await serveApp(pool, M.sub);

    const res = await adminApp.call(
      "PATCH",
      "/v1/admin/accounts/users/" + M.user,
      { body: { active: false, reason: "x" } },
    );

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("INVALID_STATE");
    const active = (
      await OWNER.query("select is_active from users where id = $1", [M.user])
    ).rows[0].is_active;
    expect(active).toBe(true);
    expect(await audit(OWNER, M.user)).toHaveLength(0);
  });

  it("PH-15 non-admins and switched-off admins are refused", async () => {
    const M = await admin(OWNER);
    const U = await tenant(OWNER);
    const userApp = await serveApp(pool, U.sub);
    const adminApp = await serveApp(pool, M.sub);
    const request = {
      body: { active: false, reason: "abuse" },
    };

    const fromUser = await userApp.call(
      "PATCH",
      "/v1/admin/accounts/users/" + U.user,
      request,
    );
    await OWNER.query(
      "update platform_admins set is_active = false where user_id = $1",
      [M.user],
    );
    const fromOffAdmin = await adminApp.call(
      "PATCH",
      "/v1/admin/accounts/users/" + U.user,
      request,
    );

    expect(fromUser.status).toBe(403);
    expect(fromUser.body.error.code).toBe("FORBIDDEN");
    expect(fromOffAdmin.status).toBe(403);
    expect(fromOffAdmin.body.error.code).toBe("FORBIDDEN");
    const active = (
      await OWNER.query("select is_active from users where id = $1", [U.user])
    ).rows[0].is_active;
    expect(active).toBe(true);
    expect(await audit(OWNER, U.user)).toHaveLength(0);
  });
});
