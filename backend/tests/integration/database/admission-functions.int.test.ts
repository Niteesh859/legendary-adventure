import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { transaction } from "../../../src/database/client.js";
import {
  admin,
  audit,
  heldLock,
  jobRow,
  money,
  ownerPool,
  runtimePool,
  setWallet,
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
afterAll(async () => {
  await pool?.end();
  await OWNER?.end();
});

/** An ACCEPTED job with reserved = max authorized, priced on mock-tts-v1, no reservation. */
const acceptedJob = (t: Tenant, reserved: number) =>
  jobRow(OWNER, t, { status: "ACCEPTED", reserved });

async function baseline() {
  const A = await tenant(OWNER, { available: 10n });
  const J = await acceptedJob(A, 4);
  return { A, J };
}

/** V: select reserve_job_credits(J, A.org) on the runtime pool, in its own transaction. */
const reserve = (job: string, org: string) =>
  transaction(pool, async (c) => {
    const r = await c.query<{ ok: boolean | null }>(
      "select reserve_job_credits($1, $2) as ok",
      [job, org],
    );
    return r.rows[0].ok;
  });

/**
 * Resolves once at least `count` sessions are blocked behind `gatePid`, directly
 * or through another blocked session (a second row-lock waiter queues behind
 * the first). Postgres's own lock graph is the barrier; each check is a query,
 * not a fixed sleep.
 */
async function waitersBehind(gatePid: number, count: number, ms = 5_000) {
  const until = Date.now() + ms;
  for (;;) {
    if (Date.now() > until)
      throw new Error(`fewer than ${count} sessions queued within ${ms} ms`);
    const { rows } = await OWNER.query<{ n: number }>(
      `with recursive w(pid) as (
         select pid from pg_stat_activity where $1 = any(pg_blocking_pids(pid))
         union
         select a.pid from pg_stat_activity a join w on w.pid = any(pg_blocking_pids(a.pid))
       ) select count(*)::int as n from w`,
      [gatePid],
    );
    if (rows[0].n >= count) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
}

async function failure(promise: Promise<unknown>) {
  return promise.then(
    () => undefined,
    (e: unknown) => e as { code?: string },
  );
}

describe("SQL admission functions", () => {
  it("SF-02 the mock lock holds a share lock until commit", async () => {
    const runtime = await pool.connect();
    let first: { code?: string } | undefined;
    let second: unknown;
    try {
      await runtime.query("BEGIN");
      await runtime.query("select lock_mock_provider()");
      first = await failure(
        transaction(OWNER, (c) =>
          c.query(
            "select 1 from provider_controls where provider = 'mock' for update nowait",
          ),
        ),
      );
      await runtime.query("COMMIT");
      second = await transaction(OWNER, (c) =>
        c.query(
          "select 1 from provider_controls where provider = 'mock' for update nowait",
        ),
      );
    } finally {
      await runtime.query("ROLLBACK").catch(() => {});
      runtime.release();
    }

    expect(first?.code).toBe("55P03");
    expect((second as { rowCount: number }).rowCount).toBe(1);
  });

  it("SF-04 a hold moves credits and writes the reservation and ledger row", async () => {
    const { A, J } = await baseline();

    const ok = await reserve(J, A.org);

    expect(ok).toBe(true);
    const state = await money(OWNER, A.org, J);
    expect(state.wallet).toBe("6 / 4");
    expect(state.reservations).toEqual([
      {
        job_id: J,
        org_id: A.org,
        authorized_amount: "4",
        settled_amount: null,
        status: "RESERVED",
      },
    ]);
    expect(state.ledger).toHaveLength(1);
    expect(state.ledger[0]).toMatchObject({
      kind: "RESERVE",
      job_id: J,
      available_delta: "-4",
      reserved_delta: "4",
      operation_key: "reserve:" + J,
      actor_type: "USER",
      actor_user_id: A.user,
    });
  });

  it("SF-05 too little available returns false and changes nothing", async () => {
    const { A, J } = await baseline();
    await setWallet(OWNER, A.org, 3n, 0n);

    const ok = await reserve(J, A.org);

    expect(ok).toBe(false);
    const state = await money(OWNER, A.org, J);
    expect(state.wallet).toBe("3 / 0");
    expect(state.reservations).toHaveLength(0);
    expect(state.ledger).toHaveLength(0);
  });

  it("SF-06 a second hold for one job is refused and does not move credits twice", async () => {
    const { A, J } = await baseline();
    await reserve(J, A.org);

    const error = await failure(reserve(J, A.org));

    expect(error?.code).toBe("23505");
    const state = await money(OWNER, A.org, J);
    expect(state.wallet).toBe("6 / 4");
    expect(state.reservations).toHaveLength(1);
    expect(state.ledger.filter((l) => l.kind === "RESERVE")).toHaveLength(1);
  });

  it("SF-07 two simultaneous holds for one job take the credits once", async () => {
    const { A, J } = await baseline();
    // Barrier: an owner transaction holds the job row lock, so both runtime
    // holds start and queue on it. Once Postgres reports both sessions waiting
    // behind the gate (directly or behind each other), the gate is released and
    // the two holds contend for real; they cannot run one after the other.
    const gate = await heldLock(
      OWNER,
      "select 1 from jobs where id = $1 for update",
      [J],
    );
    let outcomes: PromiseSettledResult<boolean | null>[];
    try {
      const gatePid = (
        await gate.client.query<{ pid: number }>(
          "select pg_backend_pid() as pid",
        )
      ).rows[0].pid;
      const both = Promise.allSettled([reserve(J, A.org), reserve(J, A.org)]);
      await waitersBehind(gatePid, 2);
      await gate.rollback();

      outcomes = await both;
    } finally {
      await gate.rollback();
    }

    const fulfilledTrue = outcomes.filter(
      (o) => o.status === "fulfilled" && o.value === true,
    );
    expect(fulfilledTrue).toHaveLength(1);
    const other = outcomes.find(
      (o) => !(o.status === "fulfilled" && o.value === true),
    )!;
    expect(
      other.status === "rejected" ||
        (other.status === "fulfilled" && other.value === false),
    ).toBe(true);
    const state = await money(OWNER, A.org, J);
    expect(state.wallet).toBe("6 / 4");
    expect(state.reservations).toHaveLength(1);
    expect(state.ledger.filter((l) => l.kind === "RESERVE")).toHaveLength(1);
  });

  it("SF-09 a grant credits the wallet and writes the ledger and audit rows together", async () => {
    const { A } = await baseline();
    const M = await admin(OWNER);
    const KEY = "it-" + randomUUID();
    const REQ = randomUUID();

    const G = (
      await pool.query<{ id: string | null }>(
        "select record_manual_credit_grant($1, $2, $3, $4, $5, $6)::text as id",
        [A.org, M.user, 50, KEY, "Welcome credits", REQ],
      )
    ).rows[0].id;

    expect(G).toMatch(/^\d+$/);
    expect(await wallet(OWNER, A.org)).toBe("60 / 0");
    const ledger = (
      await OWNER.query(
        `select kind, available_delta::text, reserved_delta::text, job_id, actor_type,
                actor_user_id, reason_code, operation_key
           from credit_ledger where id = $1`,
        [G],
      )
    ).rows;
    expect(ledger).toEqual([
      {
        kind: "GRANT",
        available_delta: "50",
        reserved_delta: "0",
        job_id: null,
        actor_type: "ADMIN",
        actor_user_id: M.user,
        reason_code: "MANUAL_GRANT",
        // Point 1: the function builds manual-grant:<org>:<admin>:<key> itself,
        // so the spec's alternative form is asserted.
        operation_key: `manual-grant:${A.org}:${M.user}:${KEY}`,
      },
    ]);
    const rows = await audit(OWNER, String(G));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: "CREDIT_GRANT",
      target_type: "credit_grant",
      reason: "Welcome credits",
      correlation_id: REQ,
    });
    expect(rows[0].details).toMatchObject({ org_id: A.org, credits: "50" });
  });

  it("SF-10 a grant that would overflow returns null and writes nothing", async () => {
    const { A } = await baseline();
    const M = await admin(OWNER);
    const KEY = "it-" + randomUUID();
    const REQ = randomUUID();
    await setWallet(OWNER, A.org, "9223372036854775797", 5n);

    const G = (
      await pool.query<{ id: string | null }>(
        "select record_manual_credit_grant($1, $2, $3, $4, $5, $6)::text as id",
        [A.org, M.user, 6, KEY, "Welcome credits", REQ],
      )
    ).rows[0].id;

    expect(G).toBeNull();
    expect(await wallet(OWNER, A.org)).toBe("9223372036854775797 / 5");
    const ledger = await OWNER.query(
      "select count(*)::int as n from credit_ledger where operation_key = $1 or org_id = $2",
      [KEY, A.org],
    );
    expect(ledger.rows[0].n).toBe(0);
    const audits = await OWNER.query(
      "select count(*)::int as n from admin_audit where correlation_id = $1",
      [REQ],
    );
    expect(audits.rows[0].n).toBe(0);
  });

  it("SF-13 the runtime role cannot move money directly", async () => {
    const { A, J } = await baseline();
    const before = await money(OWNER, A.org);

    const errors = [
      await failure(
        pool.query(
          "update credit_accounts set available = available + 1 where org_id = $1",
          [A.org],
        ),
      ),
      await failure(
        pool.query(
          `insert into credit_ledger (org_id, job_id, kind, available_delta, reserved_delta,
             operation_key, actor_type, actor_user_id)
           values ($1, $2, 'RESERVE', -4, 4, $3, 'USER', $4)`,
          [A.org, J, "it-direct-" + randomUUID(), A.user],
        ),
      ),
      await failure(
        pool.query(
          `insert into credit_reservations (job_id, org_id, authorized_amount, status)
           values ($1, $2, 4, 'RESERVED')`,
          [J, A.org],
        ),
      ),
      await failure(
        pool.query("update jobs set status = 'FAILED' where id = $1", [J]),
      ),
    ];

    expect(errors.map((e) => e?.code)).toEqual([
      "42501",
      "42501",
      "42501",
      "42501",
    ]);
    expect(await money(OWNER, A.org)).toEqual(before);
  });
});
