import { transaction } from "../src/database/client.js";
import {
  geminiModel,
  mockPricingPolicy,
  geminiRateCard,
} from "../src/modules/pricing/estimate.js";
import { disposablePool } from "./local-target.js";
import type { Pool } from "pg";

export async function enableLocalGemini(
  pool: Pool,
  validUntil = "2027-01-01T00:00:00Z",
) {
  const policy = {
    ...mockPricingPolicy.parse({
      schema_version: 1,
      voices: ["Kore"],
      max_input_bytes: 256,
      max_output_ms: 12_000,
      input_credits_per_thousand: "3",
      input_micro_usd_per_thousand: "0",
      fixed_fee_credits: "0",
      fixed_fee_micro_usd: "0",
      reservation_buffer_bps: 2_500,
    }),
    gemini: geminiRateCard.parse({
      input_micro_usd_per_million: "500000",
      output_micro_usd_per_million: "9000000",
      valid_until: validUntil,
      max_output_tokens: 250,
    }),
  };
  if (Date.parse(policy.gemini.valid_until) <= Date.now())
    throw new Error("The local Gemini rate card has expired");
  await transaction(pool, async (db) => {
    const installed = await db.query(
      `INSERT INTO pricing_rules(service,provider,model,billing_unit,enabled)
       VALUES ('tts','gemini',$1,'PER_OUTPUT_MINUTE',true)
       ON CONFLICT DO NOTHING RETURNING id`,
      [geminiModel],
    );
    if (installed.rowCount)
      await db.query(
        `INSERT INTO pricing_rule_ledger(pricing_rule_id,version,credits_per_unit,
          output_ms_per_input_token,provider_cost_micro_usd_per_unit,estimation_policy,reason)
          VALUES ($1,1,60,20,0,$2,'Local Gemini verification fixture')`,
        [installed.rows[0].id, policy],
      );
    await db.query(
      `INSERT INTO provider_controls(provider,enabled) VALUES ('gemini',true)
       ON CONFLICT (provider) DO UPDATE SET enabled=true
       WHERE provider_controls.paused_reason IS NULL`,
    );
  });
}

export async function disableLocalGemini(pool: Pool) {
  await pool.query(
    "UPDATE provider_controls SET enabled=false WHERE provider='gemini'",
  );
}

export async function configureLocalGemini(enabled: boolean) {
  const pool = await disposablePool();
  try {
    await (enabled ? enableLocalGemini : disableLocalGemini)(pool);
  } finally {
    await pool.end();
  }
}
