import type { Pool } from "pg";

export type DispatchTarget = { org_id: string; job_id: string };
export type SendGeneration = (jobId: string) => Promise<void>;

export async function dispatchAcceptedJob(
  pool: Pool,
  target: DispatchTarget,
  send: SendGeneration,
  cooldown: number,
) {
  const { org_id, job_id } = target;
  const { ticket } = (
    await pool.query<{ ticket: string | null }>(
      "SELECT claim_mock_dispatch($1,$2,$3)::text AS ticket",
      [org_id, job_id, cooldown],
    )
  ).rows[0];
  if (!ticket) return "skipped";
  try {
    await send(job_id);
  } catch {
    return "deferred";
  }
  // A newer cooldown or a changed job state makes this acknowledgment stale.
  await pool.query("SELECT record_mock_dispatch($1,$2,$3,$4)", [
    org_id,
    job_id,
    ticket,
    cooldown,
  ]);
  return "sent";
}

export async function repairAcceptedJobs(
  pool: Pool,
  send: SendGeneration | undefined,
  cooldown: number,
  batchSize: number,
  deadline = Infinity,
) {
  const select = `SELECT j.id AS job_id,j.org_id FROM jobs j
    WHERE j.status='ACCEPTED' AND j.current_attempt_id IS NULL AND j.execution_token IS NULL
      AND j.billing_details->>'provider' IN ('mock','gemini') AND j.billing_details->>'schema_version'='1'`;
  const expired = await pool.query<DispatchTarget>(
    `${select} AND j.dispatch_deadline <= statement_timestamp()
      ORDER BY j.dispatch_deadline,j.id LIMIT $1`,
    [batchSize],
  );
  const result = { expired: 0, sent: 0, deferred: 0, skipped: 0 };
  let failed = 0;
  for (const { org_id, job_id } of expired.rows) {
    if (Date.now() >= deadline) break;
    try {
      const { released } = (
        await pool.query<{ released: boolean }>(
          "SELECT expire_mock_admission($1,$2) AS released",
          [org_id, job_id],
        )
      ).rows[0];
      if (released) result.expired++;
    } catch {
      // Try the remaining independent jobs before making the invocation retryable.
      failed++;
    }
  }
  if (send && Date.now() < deadline) {
    const ready = await pool.query<DispatchTarget>(
      `${select} AND j.dispatch_deadline > statement_timestamp()
        AND (j.dispatch_retry_after IS NULL OR j.dispatch_retry_after <= statement_timestamp())
        AND EXISTS (SELECT 1 FROM provider_controls WHERE provider=(j.billing_details->>'provider') AND enabled)
        AND EXISTS (SELECT 1 FROM organizations o WHERE o.id=j.org_id AND o.is_active)
        AND (j.project_id IS NULL OR EXISTS (
          SELECT 1 FROM projects p WHERE p.org_id=j.org_id AND p.id=j.project_id AND p.status='ACTIVE'))
        AND EXISTS (SELECT 1 FROM credit_reservations c WHERE c.org_id=j.org_id AND c.job_id=j.id AND c.status='RESERVED')
        ORDER BY j.dispatch_deadline,j.id LIMIT $1`,
      [batchSize],
    );
    for (const target of ready.rows) {
      if (Date.now() >= deadline) break;
      try {
        result[await dispatchAcceptedJob(pool, target, send, cooldown)]++;
      } catch {
        failed++;
      }
    }
  }
  if (failed) throw new Error("Dispatch maintenance database operation failed");
  return result;
}
