import type { Pool, PoolClient } from "pg";
import { describe, expect, it } from "vitest";
import { mockProvider } from "../../../src/modules/jobs/mock-execution.js";
import {
  admitMock,
  age,
  attempt,
  audits,
  budget,
  claimDirect,
  expectRefunded,
  job,
  ledger,
  makeOrg,
  owner,
  reservation,
  runtime,
  submitDirect,
  toReconciling,
  usePools,
  wallet,
  type Org,
} from "./fixtures.js";

usePools();

async function deadLetter(
  jobId: string | null,
  db: Pool | PoolClient = runtime,
) {
  const { rows } = await db.query<{ answer: string }>(
    "SELECT resolve_mock_dead_letter($1) AS answer",
    [jobId],
  );
  return rows[0].answer;
}

async function baseline() {
  const org = await makeOrg(10);
  const { jobId, hold } = await admitMock(org);
  return { org, jobId, hold };
}

/** "Refunded" for Function 20. */
function refunded(org: Org, jobId: string, hold: number) {
  return expectRefunded(org, jobId, hold, {
    internal: "DLQ_EXHAUSTED",
    reason: "DLQ_EXHAUSTED",
    cleared: true,
  });
}

describe("resolve_mock_dead_letter", () => {
  it("DQ-01 an open ACCEPTED job is failed and refunded once", async () => {
    const { org, jobId, hold } = await baseline();

    const answer = await deadLetter(jobId);

    expect(answer).toBe("REFUNDED");
    await refunded(org, jobId, hold);
    expect(await audits("JOB_DEAD_LETTER", jobId)).toMatchObject([
      {
        action: "JOB_DEAD_LETTER",
        target_type: "job",
        target_id: jobId,
        reason: "REFUNDED",
      },
    ]);
  });

  it("DQ-02 a repeated dead letter is TERMINAL and refunds nothing", async () => {
    const { org, jobId } = await baseline();
    await deadLetter(jobId);

    const answer = await deadLetter(jobId);

    expect(answer).toBe("TERMINAL");
    expect(
      (await ledger(jobId)).filter((r) => r.kind === "RELEASE"),
    ).toHaveLength(1);
    expect(await wallet(org.orgId)).toEqual({ available: "10", reserved: "0" });
    expect(
      (await audits("JOB_DEAD_LETTER", jobId)).map((a) => a.reason),
    ).toEqual(["REFUNDED", "TERMINAL"]);
  });

  it("DQ-03 two dead letters for the same job at once: one refund", async () => {
    const { org, jobId } = await baseline();
    const c1 = await runtime.connect();
    const c2 = await runtime.connect();
    let answers: string[];
    try {
      answers = await Promise.all([
        deadLetter(jobId, c1),
        deadLetter(jobId, c2),
      ]);
    } finally {
      c1.release();
      c2.release();
    }

    expect([...answers].sort()).toEqual(["REFUNDED", "TERMINAL"]);
    expect(
      (await ledger(jobId)).filter((r) => r.kind === "RELEASE"),
    ).toHaveLength(1);
    expect(await wallet(org.orgId)).toEqual({ available: "10", reserved: "0" });
    expect(await audits("JOB_DEAD_LETTER", jobId)).toHaveLength(2);
  });

  it("DQ-04 a job held by a live worker is left alone", async () => {
    const { org, jobId } = await baseline();
    const { token } = await claimDirect(jobId);
    const walletBefore = await wallet(org.orgId);
    const ledgerBefore = await ledger(jobId);

    const answer = await deadLetter(jobId);

    expect(answer).toBe("ACTIVE_LEASE");
    const j = await job(jobId);
    expect(j.status).toBe("PROCESSING");
    expect(j.execution_token).toBe(token);
    expect(await wallet(org.orgId)).toEqual(walletBefore);
    expect(await ledger(jobId)).toEqual(ledgerBefore);
    expect(
      (await audits("JOB_DEAD_LETTER", jobId)).map((a) => a.reason),
    ).toEqual(["ACTIVE_LEASE"]);
  });

  it("DQ-05 an expired PROCESSING job after submission keeps its exposure and is refunded", async () => {
    const { org, jobId, hold } = await baseline();
    const { attempt: a, token } = await claimDirect(jobId);
    await submitDirect(jobId, a, token);
    const exposure = (await attempt(a)).exposure_micro_usd;
    const b1 = await budget();
    await age(jobId, "lease_expires_at", "1 minute");

    const answer = await deadLetter(jobId);

    expect(answer).toBe("REFUNDED");
    expect(await attempt(a)).toMatchObject({
      phase: "UNKNOWN",
      cost_status: "UNKNOWN",
      failure_code: "PROVIDER_OUTCOME_UNKNOWN",
      exposure_micro_usd: exposure,
    });
    expect(await budget()).toEqual(b1);
    await refunded(org, jobId, hold);
  });

  it("DQ-07 a RECONCILING job under a live output lease is left alone", async () => {
    const { org, jobId } = await baseline();
    const { attemptId } = await toReconciling(jobId, mockProvider);
    await runtime.query("SELECT claim_mock_output($1,$2,$3)", [
      jobId,
      attemptId,
      180,
    ]);
    const jobBefore = await job(jobId);
    const walletBefore = await wallet(org.orgId);

    const answer = await deadLetter(jobId);

    expect(answer).toBe("ACTIVE_LEASE");
    expect(await job(jobId)).toEqual(jobBefore);
    expect(await wallet(org.orgId)).toEqual(walletBefore);
  });

  it("DQ-09 a malformed message is audited and nothing else happens", async () => {
    const mark = (
      await owner.query<{ audit: string; ledger: string }>(
        `SELECT (SELECT coalesce(max(id),0) FROM admin_audit)::text AS audit,
                (SELECT coalesce(max(id),0) FROM credit_ledger)::text AS ledger`,
      )
    ).rows[0];

    const answer = await deadLetter(null);

    expect(answer).toBe("MALFORMED");
    const added = await owner.query(
      `SELECT reason FROM admin_audit
       WHERE id > $1 AND action='JOB_DEAD_LETTER' AND coalesce(target_id,'')=''`,
      [mark.audit],
    );
    expect(added.rows).toEqual([{ reason: "MALFORMED" }]);
    const ledgerAdded = await owner.query(
      "SELECT id FROM credit_ledger WHERE id > $1 AND reason_code='DLQ_EXHAUSTED'",
      [mark.ledger],
    );
    expect(ledgerAdded.rows).toEqual([]);
  });

  it("DQ-13 a failure rolls back the refund and the audit row together", async () => {
    const { org, jobId, hold } = await baseline();
    let result: unknown;
    try {
      await owner.query(
        "UPDATE credit_accounts SET reserved=0 WHERE org_id=$1",
        [org.orgId],
      );

      result = await deadLetter(jobId).then(
        () => "resolved",
        (error: Error) => error,
      );
    } finally {
      await owner.query(
        "UPDATE credit_accounts SET reserved=$2 WHERE org_id=$1",
        [org.orgId, hold],
      );
    }

    expect(result).toBeInstanceOf(Error);
    expect((result as Error).message).toContain("invalid job wallet");
    expect((await job(jobId)).status).toBe("ACCEPTED");
    expect((await reservation(jobId)).status).toBe("RESERVED");
    expect((await ledger(jobId)).filter((r) => r.kind === "RELEASE")).toEqual(
      [],
    );
    expect(await audits("JOB_DEAD_LETTER", jobId)).toEqual([]);
  });
});
