import { transaction } from "../src/database/client.js";
import { mockPricingPolicy } from "../src/modules/pricing/estimate.js";
import { disposablePool } from "./local-target.js";

const policy = mockPricingPolicy.parse({
  schema_version: 1,
  voices: ["mock-narrator"],
  max_input_bytes: 4_096,
  max_output_ms: 120_000,
  input_credits_per_thousand: "3",
  input_micro_usd_per_thousand: "7",
  fixed_fee_credits: "0",
  fixed_fee_micro_usd: "2",
  reservation_buffer_bps: 2_500,
});
const pool = await disposablePool();
try {
  await transaction(pool, async (db) => {
    await db.query(
      "INSERT INTO provider_controls(provider,enabled) VALUES ('mock',true) ON CONFLICT DO NOTHING",
    );
    await db.query(
      `INSERT INTO platform_budgets(month,limit_micro_usd)
       VALUES (date_trunc('month', now() AT TIME ZONE 'UTC')::date, 5000000)
       ON CONFLICT DO NOTHING`,
    );
    const inserted = await db.query<{ id: string }>(
      `INSERT INTO pricing_rules(service,provider,model,billing_unit,enabled)
       VALUES ('tts','mock','mock-tts-v1','PER_OUTPUT_MINUTE',true) ON CONFLICT DO NOTHING RETURNING id`,
    );
    if (inserted.rowCount)
      await db.query(
        `INSERT INTO pricing_rule_ledger(pricing_rule_id,version,credits_per_unit,output_ms_per_input_token,
           provider_cost_micro_usd_per_unit,estimation_policy,reason)
         VALUES ($1,1,60,20,300,$2,'Local mock fixture')`,
        [inserted.rows[0].id, policy],
      );
  });
} finally {
  await pool.end();
}
