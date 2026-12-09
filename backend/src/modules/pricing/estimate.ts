import { z } from "zod";
import { ApiError } from "../../common/api-error.js";
import {
  maxPgBigint,
  positiveDecimal,
  voiceId,
  type EstimateRequest,
} from "../jobs/contracts.js";

const nonnegativeDecimal = z.union([z.literal("0"), positiveDecimal]);
export const mockPricingPolicy = z.strictObject({
  schema_version: z.literal(1),
  voices: z.array(voiceId).min(1).max(100),
  max_input_bytes: z.number().int().min(1).max(16_384),
  max_output_ms: z.number().int().min(1).max(3_600_000),
  input_credits_per_thousand: nonnegativeDecimal,
  input_micro_usd_per_thousand: nonnegativeDecimal,
  fixed_fee_credits: nonnegativeDecimal,
  fixed_fee_micro_usd: nonnegativeDecimal,
  reservation_buffer_bps: z.number().int().min(0).max(10_000),
});
const priceSchema = z.object({
  id: z.uuid(),
  model: z.string(),
  version: z.number().int().positive(),
  credits_per_unit: positiveDecimal,
  output_ms_per_input_token: z.number().int().positive(),
  provider_cost_micro_usd_per_unit: nonnegativeDecimal,
  estimation_policy: mockPricingPolicy,
});
export type Price = z.infer<typeof priceSchema>;
export function checkedPrice(row: unknown): Price {
  const price = priceSchema.safeParse(row);
  if (!price.success)
    throw new ApiError(503, "PRICING_UNAVAILABLE", "Pricing is unavailable");
  return price.data;
}

const ceil = (value: bigint, divisor: bigint) =>
  (value + divisor - 1n) / divisor;

export function estimateCredits(input: EstimateRequest["input"], price: Price) {
  const policy = price.estimation_policy;
  if (!policy.voices.includes(input.voice_id))
    throw new ApiError(
      400,
      "VOICE_UNAVAILABLE",
      "Voice is unavailable for this model",
    );

  // The mock meter budgets one synthetic input token per UTF-8 byte.
  const inputUnits = BigInt(
    Buffer.byteLength(input.text) + Buffer.byteLength(input.style ?? ""),
  );
  const outputMs = inputUnits * BigInt(price.output_ms_per_input_token);
  if (
    inputUnits > BigInt(policy.max_input_bytes) ||
    outputMs > BigInt(policy.max_output_ms)
  )
    throw new ApiError(400, "MODEL_INPUT_LIMIT", "Input exceeds model limits");

  const expected =
    ceil(inputUnits * BigInt(policy.input_credits_per_thousand), 1_000n) +
    ceil(outputMs * BigInt(price.credits_per_unit), 60_000n) +
    BigInt(policy.fixed_fee_credits);
  const maximum = ceil(
    expected * BigInt(10_000 + policy.reservation_buffer_bps),
    10_000n,
  );
  const providerEstimate =
    ceil(inputUnits * BigInt(policy.input_micro_usd_per_thousand), 1_000n) +
    ceil(outputMs * BigInt(price.provider_cost_micro_usd_per_unit), 60_000n) +
    BigInt(policy.fixed_fee_micro_usd);
  if (maximum > maxPgBigint || providerEstimate > maxPgBigint)
    throw new ApiError(503, "PRICING_UNAVAILABLE", "Pricing is unavailable");

  const quote = {
    estimated_credits: expected.toString(),
    max_credits: maximum.toString(),
    pricing_version: price.version,
  };
  return {
    quote,
    snapshot: {
      ...quote,
      schema_version: 1,
      provider: "mock",
      model: price.model,
      billing_unit: "PER_OUTPUT_MINUTE",
      credits_per_unit: price.credits_per_unit,
      output_ms_per_input_token: price.output_ms_per_input_token,
      provider_cost_micro_usd_per_unit: price.provider_cost_micro_usd_per_unit,
      estimation_policy: policy,
      estimated_input_units: inputUnits.toString(),
      estimated_output_ms: outputMs.toString(),
      estimated_provider_micro_usd: providerEstimate.toString(),
    },
  };
}
