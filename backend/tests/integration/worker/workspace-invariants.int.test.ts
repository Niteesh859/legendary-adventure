import { describe, expect, it } from "vitest";
import { processMockGeneration } from "../../../src/modules/jobs/mock-execution.js";
import { checkWorkspaceInvariants } from "../../../src/modules/jobs/verified-purge.js";
import {
  admitMock,
  execSettings,
  makeOrg,
  owner,
  runtime,
  scripted,
  settlesWithin,
  usePools,
  wallet,
} from "./fixtures.js";

usePools();

type Counts = Awaited<ReturnType<typeof checkWorkspaceInvariants>>;
const fields = [
  "wallet_mismatches",
  "budget_mismatches",
  "unknown_attempts",
  "pending_assets",
  "pending_projects",
] as const;

/** A − B for every field. */
function diff(b: Counts, a: Counts) {
  return Object.fromEntries(
    fields.map((f) => [f, Number(a[f]) - Number(b[f])]),
  ) as Record<(typeof fields)[number], number>;
}

const check = () => checkWorkspaceInvariants(runtime);

async function ledgerCount(org: string) {
  return (
    await owner.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM credit_ledger WHERE org_id=$1",
      [org],
    )
  ).rows[0].n;
}

describe.sequential(
  "checkWorkspaceInvariants (serial: the counts cover the whole database)",
  () => {
    it("WI-01 consistent rows add no mismatch, and the check runs as the runtime role", async () => {
      const org = await makeOrg(10);
      const B = await check();
      await admitMock(org);

      const A = await check();

      const d = diff(B, A);
      expect(d.wallet_mismatches).toBe(0);
      expect(d.budget_mismatches).toBe(0);
    });

    it("WI-02 a wallet whose available differs from its ledger is counted, and is not repaired", async () => {
      const org = await makeOrg(10);
      const rows = await ledgerCount(org.orgId);
      const B = await check();
      try {
        await owner.query(
          "UPDATE credit_accounts SET available = available + 2 WHERE org_id=$1",
          [org.orgId],
        );

        const A = await check();

        expect(diff(B, A)).toEqual({
          wallet_mismatches: 1,
          budget_mismatches: 0,
          unknown_attempts: 0,
          pending_assets: 0,
          pending_projects: 0,
        });
        expect(await wallet(org.orgId)).toEqual({
          available: "12",
          reserved: "0",
        });
        expect(await ledgerCount(org.orgId)).toBe(rows);
      } finally {
        await owner.query(
          "UPDATE credit_accounts SET available = available - 2 WHERE org_id=$1",
          [org.orgId],
        );
      }
    });

    it("WI-03 a wallet whose reserved differs from its open holds is counted", async () => {
      const org = await makeOrg(10);
      const { jobId } = await admitMock(org);
      const B = await check();
      try {
        await owner.query(
          "UPDATE credit_reservations SET status='RELEASED' WHERE job_id=$1",
          [jobId],
        );

        const A = await check();

        expect(diff(B, A)).toEqual({
          wallet_mismatches: 1,
          budget_mismatches: 0,
          unknown_attempts: 0,
          pending_assets: 0,
          pending_projects: 0,
        });
      } finally {
        await owner.query(
          "UPDATE credit_reservations SET status='RESERVED' WHERE job_id=$1",
          [jobId],
        );
      }
    });

    it("WI-05 a month whose committed spend differs from its confirmed attempts is counted", async () => {
      await makeOrg(10);
      const B = await check();
      try {
        await owner.query(
          `INSERT INTO platform_budgets(month,limit_micro_usd,committed_micro_usd,reserved_micro_usd)
         VALUES ('1990-01-01',10,7,0)`,
        );

        const A = await check();

        expect(diff(B, A)).toEqual({
          wallet_mismatches: 0,
          budget_mismatches: 1,
          unknown_attempts: 0,
          pending_assets: 0,
          pending_projects: 0,
        });
      } finally {
        await owner.query(
          "DELETE FROM platform_budgets WHERE month='1990-01-01'",
        );
      }
    });

    it("WI-07 an UNKNOWN attempt is counted, and its kept exposure is not a mismatch", async () => {
      const org = await makeOrg(10);
      const { jobId } = await admitMock(org);
      const B = await check();
      await processMockGeneration(
        runtime,
        jobId,
        scripted({ kind: "unknown" }),
        execSettings(),
        async () => {},
        () => {},
      );

      const A = await check();

      const d = diff(B, A);
      expect(d.unknown_attempts).toBe(1);
      expect(d.budget_mismatches).toBe(0);
    });

    it("WI-09 the check takes no locks: it finishes while another session holds the wallet", async () => {
      const org = await makeOrg(10);
      const { jobId } = await admitMock(org);
      const client = await owner.connect();
      let finished = false;
      let call: Promise<unknown> = Promise.resolve();
      try {
        await client.query("BEGIN");
        await client.query(
          "SELECT org_id FROM credit_accounts WHERE org_id=$1 FOR UPDATE",
          [org.orgId],
        );
        await client.query(
          "SELECT job_id FROM credit_reservations WHERE job_id=$1 FOR UPDATE",
          [jobId],
        );

        call = check();
        finished = await settlesWithin(call, 2000);
      } finally {
        await client.query("ROLLBACK");
        client.release();
      }
      await call.catch(() => {});

      expect(finished).toBe(true);
    });
  },
);
