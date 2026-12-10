import type { Pool } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  clip,
  closeServers,
  dbNow,
  jobRow,
  ownerPool,
  project,
  runtimePool,
  serveApp,
  tenant,
  type CallResult,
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

const HOUR = 3_600_000;
const ids = (res: CallResult) =>
  (res.body.items as { id: string }[]).map((item) => item.id);
const ago = (now: Date, ms: number) => new Date(now.getTime() - ms);

async function baseline() {
  const A = await tenant(OWNER);
  const now = await dbNow(OWNER);
  const p1 = await project(OWNER, A, { createdAt: ago(now, 3 * HOUR) });
  const p2 = await project(OWNER, A, { createdAt: ago(now, 2 * HOUR) });
  const p3 = await project(OWNER, A, { createdAt: ago(now, 1 * HOUR) });
  return { A, now, p1, p2, p3 };
}

const path = (t: Tenant, rest: string) => "/v1/orgs/" + t.org + rest;

describe("listing", () => {
  it("LS-01 the first page is newest first and points to the next", async () => {
    const { A, p2, p3 } = await baseline();
    const app = await serveApp(pool, A.sub);

    const res = await app.call("GET", path(A, "/projects?limit=2"));

    expect(res.status).toBe(200);
    expect(ids(res)).toEqual([p3, p2]);
    expect(res.body.next_cursor).toBe(p2);
  });

  it("LS-03 rows with the same created_at are ordered by id and each is seen once", async () => {
    const A = await tenant(OWNER);
    const shared = ago(await dbNow(OWNER), HOUR);
    const five: string[] = [];
    for (let i = 0; i < 5; i += 1)
      five.push(await project(OWNER, A, { createdAt: shared }));
    const app = await serveApp(pool, A.sub);

    const seen: string[] = [];
    let pages = 0;
    let cursor: string | null = null;
    do {
      const res: CallResult = await app.call(
        "GET",
        path(A, "/projects?limit=1" + (cursor ? "&cursor=" + cursor : "")),
      );
      expect(res.status).toBe(200);
      pages += 1;
      seen.push(...ids(res));
      cursor = res.body.next_cursor;
    } while (cursor !== null && pages < 10);

    expect(pages).toBe(5);
    expect(seen).toEqual([...five].sort().reverse());
    expect(new Set(seen).size).toBe(5);
  });

  it("LS-04 a list never shows another org's rows", async () => {
    const { A, now, p1, p2, p3 } = await baseline();
    const B = await tenant(OWNER);
    await project(OWNER, B, { createdAt: ago(now, 1.75 * HOUR) });
    await project(OWNER, B, { createdAt: ago(now, 1.5 * HOUR) });
    const app = await serveApp(pool, A.sub);

    const res = await app.call("GET", path(A, "/projects?limit=100"));

    expect(res.status).toBe(200);
    expect(ids(res)).toEqual([p3, p2, p1]);
  });

  it("LS-05 each project list shows only its statuses", async () => {
    const A = await tenant(OWNER);
    const now = await dbNow(OWNER);
    const active = await project(OWNER, A, {
      status: "ACTIVE",
      createdAt: ago(now, 5 * HOUR),
    });
    const archived = await project(OWNER, A, {
      status: "ARCHIVED",
      createdAt: ago(now, 4 * HOUR),
    });
    const trashed = await project(OWNER, A, {
      status: "TRASHED",
      createdAt: ago(now, 3 * HOUR),
    });
    const purging = await project(OWNER, A, {
      status: "PURGE_PENDING",
      createdAt: ago(now, 2 * HOUR),
    });
    const deleted = await project(OWNER, A, {
      status: "DELETED",
      createdAt: ago(now, 1 * HOUR),
    });
    const app = await serveApp(pool, A.sub);

    const live = await app.call("GET", path(A, "/projects?limit=100"));
    const bin = await app.call(
      "GET",
      path(A, "/recycle-bin/projects?limit=100"),
    );

    expect(live.status).toBe(200);
    expect(bin.status).toBe(200);
    expect(ids(live)).toEqual([archived, active]);
    expect(ids(bin)).toEqual([purging, trashed]);
    expect(ids(live)).not.toContain(deleted);
    expect(ids(bin)).not.toContain(deleted);
  });

  it("LS-06 the job list filters by project and by unfiled", async () => {
    const { A, now, p1, p2 } = await baseline();
    const at = (h: number) => ago(now, h * HOUR);
    const j1 = await jobRow(OWNER, A, { project: p1, createdAt: at(0.9) });
    const j2 = await jobRow(OWNER, A, { project: p1, createdAt: at(0.8) });
    await jobRow(OWNER, A, { project: p2, createdAt: at(0.7) });
    const u1 = await jobRow(OWNER, A, { project: null, createdAt: at(0.6) });
    const u2 = await jobRow(OWNER, A, { project: null, createdAt: at(0.5) });
    const app = await serveApp(pool, A.sub);

    const byProject = await app.call("GET", path(A, "/jobs?project_id=" + p1));
    const unfiled = await app.call("GET", path(A, "/jobs?project_id=unfiled"));

    expect(byProject.status).toBe(200);
    expect(unfiled.status).toBe(200);
    expect(ids(byProject)).toEqual([j2, j1]);
    expect(ids(unfiled)).toEqual([u2, u1]);
  });

  it("LS-08 the asset list shows only visible audio clips", async () => {
    const A = await tenant(OWNER);
    const now = await dbNow(OWNER);
    const at = (h: number) => ago(now, h * HOUR);
    const activeProject = await project(OWNER, A, { status: "ACTIVE" });
    const archivedProject = await project(OWNER, A, { status: "ARCHIVED" });
    const trashedProject = await project(OWNER, A, { status: "TRASHED" });
    const c1 = await clip(OWNER, A, {
      project: activeProject,
      createdAt: at(6),
    });
    const c2 = await clip(OWNER, A, {
      project: archivedProject,
      createdAt: at(5),
    });
    const c3 = await clip(OWNER, A, { project: null, createdAt: at(4) });
    await clip(OWNER, A, { project: trashedProject, createdAt: at(3) });
    await clip(OWNER, A, {
      project: null,
      deletion_status: "TRASHED",
      createdAt: at(2),
    });
    await clip(OWNER, A, {
      project: null,
      media_type: "voice",
      createdAt: at(1),
    });
    const app = await serveApp(pool, A.sub);

    const res = await app.call("GET", path(A, "/assets?limit=100"));

    expect(res.status).toBe(200);
    expect(ids(res).sort()).toEqual([c1.id, c2.id, c3.id].sort());
    for (const item of res.body.items) {
      expect(item.bytes).toBe("4320000");
      expect(item.duration_ms).toBe("90000");
    }
  });

  it("LS-12 a newer row does not shift the next page", async () => {
    const { A, p1, p2, p3 } = await baseline();
    const app = await serveApp(pool, A.sub);
    const first = await app.call("GET", path(A, "/projects?limit=2"));
    const p4 = await project(OWNER, A, { createdAt: await dbNow(OWNER) });

    const second = await app.call(
      "GET",
      path(A, "/projects?limit=2&cursor=" + first.body.next_cursor),
    );

    expect(ids(first)).toEqual([p3, p2]);
    expect(second.status).toBe(200);
    expect(ids(second)).toEqual([p1]);
    expect(ids(first)).not.toContain(p4);
    expect(ids(second)).not.toContain(p4);
  });
});
