import type { Pool } from "pg";
import type { SendGeneration } from "./dispatch.js";

export async function dispatchDialogueWake(
  pool: Pool,
  jobId: string,
  send: SendGeneration,
  cooldown: number,
) {
  const { ticket } = (
    await pool.query<{ ticket: string | null }>(
      "SELECT claim_dialogue_wake($1,$2)::text AS ticket",
      [jobId, cooldown],
    )
  ).rows[0];
  if (!ticket) return "skipped";
  try {
    await send(jobId);
  } catch {
    return "deferred";
  }
  await pool.query("SELECT record_dialogue_wake($1,$2)", [jobId, ticket]);
  return "sent";
}

export async function repairDialogueJobs(
  pool: Pool,
  send: SendGeneration | undefined,
  config: {
    batch: number;
    cooldown: number;
    reconciliationMinutes: number;
    outputOnly?: boolean;
  },
  deadline: number,
) {
  const candidates = `WITH candidates AS (
      SELECT j.*, CASE j.status
        WHEN 'RECONCILING' THEN j.resolution_deadline <= statement_timestamp()
        WHEN 'ACCEPTED' THEN j.dispatch_deadline <= statement_timestamp()
        WHEN 'PROCESSING' THEN EXISTS (SELECT 1 FROM dialogue_calls c
          WHERE c.attempt_id=j.current_attempt_id AND c.state='SUBMITTING')
          -- Matches recover_dialogue_execution: stored output gets one
          -- reconciliation window from the end of its last lease, capped at
          -- one window after the continuation deadline.
          OR coalesce(CASE WHEN a.phase='SUCCEEDED'
            OR (SELECT c.state FROM dialogue_calls c WHERE c.attempt_id=j.current_attempt_id
              AND c.state<>'READY' ORDER BY c.ordinal LIMIT 1)='METERED'
            THEN least(greatest(j.dialogue_continue_until,
                coalesce(j.lease_expires_at, j.dialogue_continue_until)),
              j.dialogue_continue_until + make_interval(mins => $2::integer))
              + make_interval(mins => $2::integer)
            ELSE j.dialogue_continue_until END <= statement_timestamp(), true)
      END AS recovery_due
      FROM jobs j LEFT JOIN job_attempts a ON a.id=j.current_attempt_id
      WHERE j.billing_details->>'schema_version'='2' AND j.billing_details->>'provider'='gemini'
        AND j.status IN ('ACCEPTED','PROCESSING','RECONCILING')
        AND (j.lease_expires_at IS NULL OR j.lease_expires_at <= statement_timestamp())
    )`;
  const { rows } = await pool.query<{ id: string }>(
    `${candidates} SELECT id FROM candidates WHERE recovery_due ORDER BY updated_at,id LIMIT $1`,
    [config.batch, config.reconciliationMinutes],
  );
  const result = { refunded: 0, reconciling: 0, sent: 0, deferred: 0 };
  let failures = 0;
  for (const { id } of rows) {
    if (Date.now() >= deadline) break;
    try {
      const { status } = (
        await pool.query<{ status: string }>(
          "SELECT recover_dialogue_execution($1,$2) AS status",
          [id, config.reconciliationMinutes],
        )
      ).rows[0];
      if (status === "refunded" || status === "reconciling") result[status]++;
    } catch {
      failures++;
      // Move a failed row behind other due work without changing its deadlines.
      await pool
        .query("SELECT defer_dialogue_recovery($1)", [id])
        .catch(() => undefined);
    }
  }
  if (send && Date.now() < deadline) {
    const wakes = await pool.query<{ id: string }>(
      `${candidates} SELECT id FROM candidates
       WHERE NOT recovery_due AND (dispatch_retry_after IS NULL OR dispatch_retry_after <= statement_timestamp())
         AND (status='PROCESSING' OR (status='ACCEPTED' AND EXISTS
           (SELECT 1 FROM provider_controls WHERE provider='gemini' AND enabled)))
         ${
           config.outputOnly
             ? `AND status='PROCESSING' AND (
           EXISTS (SELECT 1 FROM job_attempts a WHERE a.id=current_attempt_id AND a.phase='SUCCEEDED')
           OR EXISTS (SELECT 1 FROM dialogue_calls c WHERE c.attempt_id=current_attempt_id AND c.state='METERED'))`
             : ""
         }
       ORDER BY updated_at,id LIMIT $1`,
      [config.batch, config.reconciliationMinutes],
    );
    for (const { id } of wakes.rows) {
      if (Date.now() >= deadline) break;
      try {
        const dispatched = await dispatchDialogueWake(
          pool,
          id,
          send,
          config.cooldown,
        );
        if (dispatched !== "skipped") result[dispatched]++;
      } catch {
        failures++;
      }
    }
  }
  if (failures) throw new Error("Dialogue dispatch maintenance failed");
  return result;
}
