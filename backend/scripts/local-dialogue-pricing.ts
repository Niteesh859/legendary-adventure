import { isDeepStrictEqual } from "node:util";
import type { Pool } from "pg";
import { transaction } from "../src/database/client.js";
import { dialogueDefaults } from "../src/modules/jobs/dialogue.js";
import {
  dialoguePricing,
  maxProviderInputTokens,
} from "../src/modules/pricing/dialogue-estimate.js";
import { geminiModel } from "../src/modules/pricing/estimate.js";
import { enableLocalGemini } from "./local-gemini-pricing.js";
import { disposablePool } from "./local-target.js";

/** Gemini's prebuilt TTS voices, with their official names and casing. */
export const geminiVoices = [
  "Zephyr",
  "Puck",
  "Charon",
  "Kore",
  "Fenrir",
  "Leda",
  "Orus",
  "Aoede",
  "Callirrhoe",
  "Autonoe",
  "Enceladus",
  "Iapetus",
  "Umbriel",
  "Algieba",
  "Despina",
  "Erinome",
  "Algenib",
  "Rasalgethi",
  "Laomedeia",
  "Achernar",
  "Alnilam",
  "Schedar",
  "Gacrux",
  "Pulcherrima",
  "Achird",
  "Zubenelgenubi",
  "Vindemiatrix",
  "Sadachbia",
  "Sadaltager",
  "Sulafat",
] as const;

/** Default LOCAL_DIALOGUE_MAX_MICRO_USD of the local Worker. */
export const localDialogueCeiling = 5_000_000n;
/** Monthly platform budget seeded by scripts/local-pricing.ts. */
export const localPlatformBudget = 5_000_000n;
// estimateDialogue rejects a job above 981 spoken tokens in total.
const maxSpokenTokens = 981;
const validityDays = 365;
const renewWithinDays = 30;

/**
 * The schema 2 estimation policy for the local Gemini dialogue rule. Rates are
 * at or above Gemini's published Flash TTS prices, so local accounting errs high.
 */
export function localDialoguePolicy(now = Date.now()) {
  return {
    schema_version: 2 as const,
    voices: [...geminiVoices],
    limits: { ...dialogueDefaults },
    gemini: {
      input_micro_usd_per_million: "1000000",
      output_micro_usd_per_million: "18000000",
      valid_until: new Date(now + validityDays * 86_400_000).toISOString(),
      max_output_tokens: 13926,
    },
  };
}
export type LocalDialoguePolicy = ReturnType<typeof localDialoguePolicy>;

/**
 * An upper bound for the provider exposure a single admitted job can hold:
 * every call is held at twice its modeled maximum, each call allows the full
 * input window, and the per-call output caps sum to at most the output cap of
 * the job's spoken-token limit plus one token of rounding per call.
 */
export function maxJobExposure(policy: LocalDialoguePolicy) {
  const calls = BigInt(policy.limits.maxCalls);
  const outputs = BigInt(
    Math.min(
      policy.limits.maxCalls * policy.gemini.max_output_tokens,
      Math.ceil((maxSpokenTokens * 550 * 26) / 1000) + policy.limits.maxCalls,
    ),
  );
  const modeled =
    calls *
      BigInt(maxProviderInputTokens) *
      BigInt(policy.gemini.input_micro_usd_per_million) +
    outputs * BigInt(policy.gemini.output_micro_usd_per_million);
  // Each call's cost is rounded up to a whole micro-USD.
  return 2n * ((modeled + 999_999n) / 1_000_000n + calls);
}

/** Rejects a policy that the API would refuse or that one job could overspend. */
export function checkLocalDialoguePolicy(
  policy: LocalDialoguePolicy,
  now = Date.now(),
) {
  dialoguePricing.parse({
    version: 1,
    voices: policy.voices,
    gemini: policy.gemini,
    limits: policy.limits,
  });
  if (policy.schema_version !== 2) throw new Error("Expected schema 2");
  if (Date.parse(policy.gemini.valid_until) <= now)
    throw new Error("The local dialogue rate card has expired");
  const exposure = maxJobExposure(policy);
  if (exposure > localDialogueCeiling || exposure > localPlatformBudget)
    throw new Error("One local dialogue job could exceed the spend ceiling");
  return policy;
}

/** True when the stored policy already matches and stays valid long enough. */
export function isCurrentPolicy(
  stored: unknown,
  wanted: LocalDialoguePolicy,
  now = Date.now(),
) {
  if (!stored || typeof stored !== "object") return false;
  const validUntil = (stored as { gemini?: { valid_until?: unknown } }).gemini
    ?.valid_until;
  if (typeof validUntil !== "string") return false;
  // Compare everything except the expiry, which only has to stay far enough out.
  const renewed = {
    ...wanted,
    gemini: { ...wanted.gemini, valid_until: validUntil },
  };
  return (
    isDeepStrictEqual(stored, renewed) &&
    Date.parse(validUntil) > now + renewWithinDays * 86_400_000
  );
}

/**
 * Enables the local Gemini rule and appends a schema 2 ledger version unless
 * the current one already matches. Safe to run repeatedly.
 */
export async function seedLocalDialogue(pool: Pool, now = Date.now()) {
  const policy = checkLocalDialoguePolicy(localDialoguePolicy(now), now);
  await enableLocalGemini(pool, policy.gemini.valid_until);
  return transaction(pool, async (db) => {
    await db.query(
      `INSERT INTO platform_budgets(month,limit_micro_usd)
       VALUES (date_trunc('month', now() AT TIME ZONE 'UTC')::date, $1)
       ON CONFLICT DO NOTHING`,
      [localPlatformBudget.toString()],
    );
    const rule = await db.query<{ id: string }>(
      `SELECT id FROM pricing_rules
       WHERE service='tts' AND provider='gemini' AND model=$1 AND billing_unit='PER_OUTPUT_MINUTE'
       FOR UPDATE`,
      [geminiModel],
    );
    if (!rule.rowCount)
      throw new Error("The local Gemini pricing rule is missing");
    const { id } = rule.rows[0];
    await db.query("UPDATE pricing_rules SET enabled=true WHERE id=$1", [id]);
    const latest = await db.query<{
      version: number;
      estimation_policy: unknown;
      credits_per_unit: string;
      output_ms_per_input_token: number;
    }>(
      `SELECT version, estimation_policy, credits_per_unit::text, output_ms_per_input_token
       FROM pricing_rule_ledger
       WHERE pricing_rule_id=$1 AND estimation_policy->>'schema_version'='2'
       ORDER BY version DESC LIMIT 1`,
      [id],
    );
    const current = latest.rows[0];
    if (
      current &&
      current.credits_per_unit === "500" &&
      current.output_ms_per_input_token === 550 &&
      isCurrentPolicy(current.estimation_policy, policy, now)
    )
      return { version: current.version, created: false };
    const inserted = await db.query<{ version: number }>(
      `INSERT INTO pricing_rule_ledger(pricing_rule_id,version,credits_per_unit,output_ms_per_input_token,
         provider_cost_micro_usd_per_unit,estimation_policy,reason)
       SELECT $1,coalesce(max(version),0)+1,500,550,0,$2,'Local Gemini dialogue fixture'
       FROM pricing_rule_ledger WHERE pricing_rule_id=$1 RETURNING version`,
      [id, policy],
    );
    return { version: inserted.rows[0].version, created: true };
  });
}

export async function configureLocalDialogue() {
  const pool = await disposablePool();
  try {
    return await seedLocalDialogue(pool);
  } finally {
    await pool.end();
  }
}
