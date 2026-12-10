import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  admin,
  closeServers,
  orgLock,
  ownerPool,
  runtimePool,
  serveApp,
  setWallet,
  stillPending,
  tenant,
  wallet,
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
  const M = await admin(OWNER);
  const A = await tenant(OWNER);
  const KEY = "it-" + randomUUID();
  const app = await serveApp(pool, M.sub);
  const V = (body: Record<string, unknown> = {}) =>
    app.call("POST", "/v1/admin/orgs/" + A.org + "/credits/grants", {
      headers: { "Idempotency-Key": KEY },
      body: { credits: "50", reason: "Welcome credits", ...body },
    });
  return { M, A, KEY, V };
}

/** The org's GRANT ledger rows and the CREDIT_GRANT audit rows that point at them. */
async function grants(t: Tenant) {
  const ledger = (
    await OWNER.query(
      `select id::text, operation_key, actor_user_id, available_delta::text
         from credit_ledger where org_id = $1 and kind = 'GRANT' order by id`,
      [t.org],
    )
  ).rows;
  const audits = (
    await OWNER.query(
      `select target_id, correlation_id, reason from admin_audit
        where action = 'CREDIT_GRANT' and target_id = any($1::text[]) order by id`,
      [ledger.map((l) => l.id)],
    )
  ).rows;
  return { ledger, audits };
}

describe("manualCreditGrant", () => {
  it("MG-01 a grant credits the org with its ledger and audit rows", async () => {
    const { M, A, KEY, V } = await baseline();

    const res = await V();

    expect(res.status).toBe(200);
    const G = res.body.grant_id;
    expect(res.body).toEqual({ grant_id: G, credits: "50" });
    expect(G).toMatch(/^\d+$/);
    expect(await wallet(OWNER, A.org)).toBe("50 / 0");
    const { ledger, audits } = await grants(A);
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({
      id: G,
      operation_key: `manual-grant:${A.org}:${M.user}:${KEY}`,
      actor_user_id: M.user,
    });
    expect(audits).toHaveLength(1);
    expect(audits[0].target_id).toBe(G);
    expect(audits[0].correlation_id).toBe(res.headers.get("x-request-id"));
  });

  it("MG-02 a replay returns the first result and writes nothing", async () => {
    const { A, V } = await baseline();

    const first = await V();
    const second = await V();

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(second.body.grant_id).toBe(first.body.grant_id);
    expect(await wallet(OWNER, A.org)).toBe("50 / 0");
    const { ledger, audits } = await grants(A);
    expect(ledger).toHaveLength(1);
    expect(audits).toHaveLength(1);
  });

  it("MG-03 the same key with another amount is a conflict", async () => {
    const { A, V } = await baseline();
    expect((await V()).status).toBe(200);

    const res = await V({ credits: "60" });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("IDEMPOTENCY_CONFLICT");
    expect(await wallet(OWNER, A.org)).toBe("50 / 0");
    expect((await grants(A)).ledger).toHaveLength(1);
  });

  it("MG-05 simultaneous identical grants credit once", async () => {
    const { A, V } = await baseline();

    const results = await Promise.all(Array.from({ length: 8 }, () => V()));

    expect(results.map((r) => r.status)).toEqual(Array(8).fill(200));
    expect(new Set(results.map((r) => r.body.grant_id)).size).toBe(1);
    expect(await wallet(OWNER, A.org)).toBe("50 / 0");
    const { ledger, audits } = await grants(A);
    expect(ledger).toHaveLength(1);
    expect(audits).toHaveLength(1);
  });

  it("MG-06 a suspended org receives nothing", async () => {
    const { A, V } = await baseline();
    await OWNER.query(
      "update organizations set is_active = false where id = $1",
      [A.org],
    );

    const res = await V();

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("ORGANIZATION_INACTIVE");
    expect(await wallet(OWNER, A.org)).toBe("0 / 0");
    const { ledger } = await grants(A);
    expect(ledger).toHaveLength(0);
    const audits = await OWNER.query(
      "select count(*)::int as n from admin_audit where action = 'CREDIT_GRANT' and details->>'org_id' = $1",
      [A.org],
    );
    expect(audits.rows[0].n).toBe(0);
  });

  it("MG-08 a grant that would overflow is refused", async () => {
    const { A, V } = await baseline();
    await setWallet(OWNER, A.org, "9223372036854775800", 0n);

    const res = await V({ credits: "8" });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("CREDIT_LIMIT");
    expect(await wallet(OWNER, A.org)).toBe("9223372036854775800 / 0");
    expect((await grants(A)).ledger).toHaveLength(0);
    const audits = await OWNER.query(
      "select count(*)::int as n from admin_audit where action = 'CREDIT_GRANT' and details->>'org_id' = $1",
      [A.org],
    );
    expect(audits.rows[0].n).toBe(0);
  });

  it("MG-10 an admin switched off while the grant waits is refused", async () => {
    const { M, A, V } = await baseline();
    const lock = await orgLock(OWNER, A.org);
    try {
      const call = V();
      await stillPending(call);
      await lock.client.query(
        "update platform_admins set is_active = false where user_id = $1",
        [M.user],
      );
      await lock.commit();
      const res = await call;

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("FORBIDDEN");
      expect(await wallet(OWNER, A.org)).toBe("0 / 0");
      expect((await grants(A)).ledger).toHaveLength(0);
    } finally {
      await lock.rollback();
    }
  });
});
