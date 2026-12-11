import { z } from "zod";
import type { Pool } from "pg";
import { maxPgBigint } from "./contracts.js";

const settings = z
  .object({
    WORKER_LEASE_SECONDS: z.coerce
      .number()
      .int()
      .min(151)
      .max(900)
      .default(180),
    TTS_RECONCILIATION_MINUTES: z.coerce
      .number()
      .int()
      .min(1)
      .max(60)
      .default(15),
  })
  // Stored dialogue output is recovered in a window that begins when the last
  // lease ends, capped at one reconciliation window after the continuation
  // deadline. A lease taken just before that deadline must end inside the cap,
  // or a crashed call could be refunded before storage is ever checked.
  .refine(
    (value) =>
      value.WORKER_LEASE_SECONDS <= value.TTS_RECONCILIATION_MINUTES * 60,
  );
export function mockExecutionSettings(env: NodeJS.ProcessEnv) {
  const result = settings.safeParse(env);
  if (!result.success) throw new Error("Invalid mock execution configuration");
  return result.data;
}

const decimal = z.string().regex(/^(0|[1-9][0-9]{0,18})$/);
const usageShape = z.object({
  estimated_provider_micro_usd: decimal,
  estimated_input_units: decimal,
  estimated_output_ms: decimal,
});

const mockUsage = z.strictObject({
  input_units: z
    .string()
    .regex(/^[1-9][0-9]{0,4}$/)
    .refine((value) => Number(value) <= 16_384),
  output_ms: z
    .string()
    .regex(/^[1-9][0-9]{0,6}$/)
    .refine((value) => Number(value) <= 3_600_000),
});
const natural = z.string().regex(/^(0|[1-9][0-9]{0,6})$/);
export const generationUsage = z.union([
  mockUsage,
  z.strictObject({
    input_units: natural,
    output_ms: natural,
    output_tokens: natural,
  }),
]);
const mockOutcome = z.union([
  z.strictObject({
    kind: z.literal("confirmed"),
    actualMicroUsd: decimal.refine(
      (value) => /^\d{1,19}$/.test(value) && BigInt(value) <= maxPgBigint,
    ),
    usage: generationUsage,
    wav: z.instanceof(Buffer).optional(),
  }),
  z.strictObject({
    kind: z.enum(["unknown", "rejected", "credential_error", "throttled"]),
  }),
]);
export type MockOutcome = z.infer<typeof mockOutcome>;
export type MockProvider = (snapshot: unknown) => Promise<MockOutcome>;

export const mockProvider: MockProvider = async (snapshot) => {
  const usage = usageShape.parse(snapshot);
  return {
    kind: "confirmed",
    actualMicroUsd: usage.estimated_provider_micro_usd,
    usage: {
      input_units: usage.estimated_input_units,
      output_ms: usage.estimated_output_ms,
    },
  };
};

export async function processMockGeneration(
  pool: Pool,
  jobId: string,
  provider: MockProvider,
  config: ReturnType<typeof mockExecutionSettings>,
  publishOutput?: (
    jobId: string,
    attemptId: string,
    wav?: Buffer,
  ) => Promise<void>,
  reportIncident?: (jobId: string, reason: MockOutcome["kind"]) => void,
) {
  const claimed = (
    await pool.query<{ attempt_id: string; token: string }>(
      "SELECT * FROM claim_mock_execution($1,$2)",
      [jobId, config.WORKER_LEASE_SECONDS],
    )
  ).rows[0];
  if (!claimed) return "skipped";

  const identity = [jobId, claimed.attempt_id, claimed.token];
  const { snapshot } = (
    await pool.query<{ snapshot: unknown }>(
      "SELECT begin_mock_submission($1,$2,$3) AS snapshot",
      identity,
    )
  ).rows[0];
  if (!snapshot) return "submission_skipped";

  let result: MockOutcome;
  try {
    result = mockOutcome.parse(await provider(snapshot));
  } catch {
    result = { kind: "unknown" };
  }

  // Each statement is committed before the next step. A failed record write
  // leaves SUBMITTING and its exposure for lease recovery.
  const { disposition } = (
    await pool.query<{ disposition: string }>(
      "SELECT record_mock_outcome($1,$2,$3,$4,$5,$6,$7) AS disposition",
      [
        ...identity,
        result.kind,
        result.kind === "confirmed" ? result.actualMicroUsd : null,
        result.kind === "confirmed" ? result.usage : null,
        config.TTS_RECONCILIATION_MINUTES,
      ],
    )
  ).rows[0];
  if (disposition === "provider_paused") reportIncident?.(jobId, result.kind);
  if (
    publishOutput &&
    result.kind === "confirmed" &&
    disposition !== "stale" &&
    result.usage.output_ms !== "0"
  )
    await publishOutput(jobId, claimed.attempt_id, result.wav);
  return disposition;
}

export async function recoverMockExecutions(
  pool: Pool,
  minutes: number,
  batchSize: number,
  deadline = Infinity,
) {
  const candidates = await pool.query<{ id: string }>(
    `SELECT id FROM (
        (SELECT id, lease_expires_at AS overdue FROM jobs
         WHERE status='PROCESSING' AND lease_expires_at <= statement_timestamp()
           AND billing_details->>'provider' IN ('mock','gemini') AND billing_details->>'schema_version'='1'
         ORDER BY lease_expires_at,id LIMIT $1)
        UNION ALL
        (SELECT id, resolution_deadline AS overdue FROM jobs
         WHERE status='RECONCILING' AND resolution_deadline <= statement_timestamp()
           AND (lease_expires_at IS NULL OR lease_expires_at <= statement_timestamp())
           AND billing_details->>'provider' IN ('mock','gemini') AND billing_details->>'schema_version'='1'
         ORDER BY resolution_deadline,id LIMIT $1)
     ) due ORDER BY overdue,id LIMIT $1`,
    [batchSize],
  );
  const counts = { requeued: 0, reconciling: 0, refunded: 0, skipped: 0 };
  let failures = 0;
  for (const { id } of candidates.rows) {
    if (Date.now() >= deadline) break;
    try {
      const { disposition } = (
        await pool.query<{ disposition: keyof typeof counts }>(
          "SELECT recover_mock_execution($1,$2) AS disposition",
          [id, minutes],
        )
      ).rows[0];
      counts[disposition]++;
    } catch {
      failures++;
    }
  }
  if (failures)
    throw new Error("Mock execution maintenance database operation failed");
  return counts;
}
