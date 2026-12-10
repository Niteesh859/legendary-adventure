/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars -- test fakes and spec-shaped fixtures */
/**
 * Spec Function 8 (Estimate), cases new or changed at commit f780e6b.
 * Route cases build the real app with the phase2 router; the pool is fake.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  checkedPrice,
  estimateCredits,
  geminiExpense,
} from "../../../src/modules/pricing/estimate.js";
import {
  createFakePool,
  type FakePool,
  type QueryCall,
} from "../helpers/fake-pool.js";
import { phase2Caller } from "../helpers/assets.helpers.js";
import { settingsFor } from "../helpers/submit-job.helpers.js";

beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

// ---- Baseline (V) ----
const USER = "10000000-0000-4000-8000-000000000002";
const ORG = "20000000-0000-4000-8000-000000000002";
const P1 = "30000000-0000-4000-8000-000000000001";
const RULE = "40000000-0000-4000-8000-000000000001";
const RULE_G = "40000000-0000-4000-8000-000000000002";
const NOW = "2026-12-09T12:00:00.000Z";
const TEXT =
  "Welcome to the Demo Reel. Every clip here was made from one line of text.";
const STYLE = "calm, warm";
const PATH = `/v1/orgs/${ORG}/estimates`;

/** P: the mock estimation policy, shape copied from backend/scripts/local-pricing.ts. */
const P = {
  schema_version: 1,
  voices: ["mock-narrator"],
  max_input_bytes: 4_096,
  max_output_ms: 120_000,
  input_credits_per_thousand: "3",
  input_micro_usd_per_thousand: "7",
  fixed_fee_credits: "0",
  fixed_fee_micro_usd: "2",
  reservation_buffer_bps: 2_500,
};
/** CARD: the Gemini rate card of the worked example. */
const CARD = {
  input_micro_usd_per_million: "500000",
  output_micro_usd_per_million: "9000000",
  valid_until: "2027-01-01T00:00:00Z",
  max_output_tokens: 250,
};
/** PG: shape copied from backend/scripts/local-gemini-pricing.ts. */
const PG = {
  schema_version: 1,
  voices: ["Kore"],
  max_input_bytes: 256,
  max_output_ms: 12_000,
  input_credits_per_thousand: "3",
  input_micro_usd_per_thousand: "0",
  fixed_fee_credits: "0",
  fixed_fee_micro_usd: "0",
  reservation_buffer_bps: 2_500,
  gemini: CARD,
};
/*
 * PRICE / PRICEG: the pricing statement selects one joined row (rule and
 * version), so the fake answers with the columns that statement names.
 * output_ms_per_input_token is an integer column, which pg returns as a number;
 * credits_per_unit and the provider rate are cast to text.
 */
const PRICE = {
  id: RULE,
  model: "mock-tts-v1",
  provider: "mock",
  version: 1,
  credits_per_unit: "60",
  output_ms_per_input_token: 20,
  provider_cost_micro_usd_per_unit: "300",
  estimation_policy: P,
};
const PRICEG = {
  id: RULE_G,
  model: "gemini-3.8-flash-tts",
  provider: "gemini",
  version: 1,
  credits_per_unit: "60",
  output_ms_per_input_token: 20,
  provider_cost_micro_usd_per_unit: "0",
  estimation_policy: PG,
};

const vBody = (
  input: Record<string, unknown> = {},
  change: Record<string, unknown> = {},
) => ({
  service: "tts",
  model: "mock-tts-v1",
  project_id: P1,
  input: { text: TEXT, voice_id: "mock-narrator", style: STYLE, ...input },
  ...change,
});
const vgBody = (
  input: Record<string, unknown> = {},
  change: Record<string, unknown> = {},
) =>
  vBody(
    { voice_id: "Kore", ...input },
    { model: "gemini-3.8-flash-tts", ...change },
  );
const without = <T extends Record<string, unknown>>(obj: T, key: string) => {
  const { [key]: _drop, ...rest } = obj;
  return rest;
};

// ---- Statement recognition (case-insensitive) ----
const is = {
  begin: (c: QueryCall) => /^\s*begin\b/i.test(c.text),
  commit: (c: QueryCall) => /^\s*commit\b/i.test(c.text),
  rollback: (c: QueryCall) => /^\s*rollback\b/i.test(c.text),
  users: (c: QueryCall) =>
    /^\s*select/i.test(c.text) && /\bfrom\s+users\b/i.test(c.text),
  membership: (c: QueryCall) => /\bmemberships\b/i.test(c.text),
  orgLock: (c: QueryCall) =>
    /\borganizations\b/i.test(c.text) &&
    /for\s+update/i.test(c.text) &&
    !/memberships/i.test(c.text),
  project: (c: QueryCall) => /\bprojects\b/i.test(c.text),
  pricing: (c: QueryCall) => /pricing_rules|pricing_rule_ledger/i.test(c.text),
  providerSwitch: (c: QueryCall) =>
    /lock_mock_provider|lock_generation_provider|provider_controls/i.test(
      c.text,
    ),
};
const sent = (c: QueryCall, value: string) =>
  (c.values ?? []).some((v) => String(v) === value) || c.text.includes(value);

type PoolOptions = { role?: string; pricing?: unknown[]; project?: unknown[] };
function estimatePool(o: PoolOptions = {}): FakePool {
  const role = o.role ?? "OWNER";
  const fake = createFakePool();
  fake
    .respond(is.users, [{ id: USER, org_id: ORG, is_active: true }])
    .respond(is.orgLock, [{ id: ORG, kind: "PERSONAL", is_active: true }])
    .respond(is.membership, [{ role, is_active: true }])
    .respond(
      is.project,
      o.project ?? [{ id: P1, org_id: ORG, status: "ACTIVE" }],
    )
    .respond(is.pricing, o.pricing ?? [PRICE])
    // ES-97: anything that reads the provider switch would see it off.
    .respond(is.providerSwitch, [
      {
        enabled: false,
        lock_mock_provider: false,
        lock_generation_provider: false,
      },
    ]);
  return fake;
}

const NO_SETTINGS = Symbol("no settings");
function route(fake: FakePool, settings: unknown = settingsFor()) {
  const admission = settings === NO_SETTINGS ? undefined : settings;
  const dispatch = vi.fn(async () => undefined);
  const signWav = vi.fn(async () => "https://signed.example/never");
  const call = phase2Caller({
    database: async () => fake.pool as any,
    admission: async () => admission as any,
    dispatch,
    signWav,
  });
  const post = (body: unknown) => call({ method: "POST", path: PATH, body });
  return { post, dispatch, signWav };
}

const noTransaction = (fake: FakePool) =>
  !fake.calls.some(is.begin) && fake.pool.connect.mock.calls.length === 0;
const allKeys = (value: unknown): string[] =>
  value && typeof value === "object"
    ? Object.entries(value).flatMap(([k, v]) => [k, ...allKeys(v)])
    : [];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
});
afterEach(() => {
  vi.useRealTimers();
});

describe("Estimate (f780e6b)", () => {
  it("ES-35 answers 503 UNAVAILABLE without admission settings and opens no transaction", async () => {
    const fake = estimatePool();
    const { post } = route(fake, NO_SETTINGS);

    const res = await post(vBody());

    expect(res.status).toBe(503);
    expect(res.body).toEqual({
      error: {
        code: "UNAVAILABLE",
        message: "Estimation is unavailable",
        request_id: res.headers["x-request-id"],
      },
    });
    expect(noTransaction(fake)).toBe(true);
    expect(fake.calls.filter((c) => is.project(c) || is.pricing(c))).toEqual(
      [],
    );
  });

  it("ES-37 answers 503 for missing settings before the owner check refuses a MEMBER", async () => {
    const fake = estimatePool({ role: "MEMBER" });
    const { post } = route(fake, NO_SETTINGS);

    const res = await post(vBody());

    expect(res.status).toBe(503);
    expect(res.body.error).toEqual({
      code: "UNAVAILABLE",
      message: "Estimation is unavailable",
      request_id: res.headers["x-request-id"],
    });
    expect(noTransaction(fake)).toBe(true);
  });

  it("ES-77 estimateCredits gives the Gemini worst-case provider cost whatever the text", () => {
    const price = checkedPrice(PRICEG);

    const results = [
      estimateCredits({ text: TEXT, voice_id: "Kore", style: STYLE }, price),
      estimateCredits({ text: "a", voice_id: "Kore" }, price),
    ];

    const [vg, one] = results;
    expect(BigInt(vg.snapshot.estimated_provider_micro_usd)).toBe(151552n);
    expect(BigInt(one.snapshot.estimated_provider_micro_usd)).toBe(151552n);
    expect(BigInt(vg.quote.estimated_credits)).toBe(3n);
    expect(BigInt(vg.quote.max_credits)).toBe(4n);
    expect(BigInt(one.quote.estimated_credits)).toBe(2n);
    expect(BigInt(one.quote.max_credits)).toBe(3n);
  });

  it("ES-86 prices the Gemini worked example at 3 and 4", async () => {
    const fake = estimatePool({ pricing: [PRICEG] });
    const { post } = route(fake);

    const res = await post(vgBody());

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      estimated_credits: "3",
      max_credits: "4",
      pricing_version: 1,
    });
    expect(Object.keys(res.body).sort()).toEqual([
      "estimated_credits",
      "max_credits",
      "pricing_version",
    ]);
    const pricing = fake.calls.filter(is.pricing);
    expect(pricing.length).toBeGreaterThan(0);
    expect(pricing.some((c) => sent(c, "gemini-3.8-flash-tts"))).toBe(true);
  });

  it("ES-87 refuses a Gemini rate card that ran out 1 ms before NOW, and accepts one valid for another hour", async () => {
    const expired = estimatePool({
      pricing: [
        {
          ...PRICEG,
          estimation_policy: {
            ...PG,
            gemini: { ...CARD, valid_until: "2026-12-09T11:59:59.999Z" },
          },
        },
      ],
    });
    const valid = estimatePool({
      pricing: [
        {
          ...PRICEG,
          estimation_policy: {
            ...PG,
            gemini: { ...CARD, valid_until: "2026-12-09T13:00:00.000Z" },
          },
        },
      ],
    });

    const refused = await route(expired).post(vgBody());
    const accepted = await route(valid).post(vgBody());

    expect(refused.status).toBe(503);
    expect(refused.body.error.code).toBe("PRICING_UNAVAILABLE");
    expect(accepted.status).toBe(200);
    expect(accepted.body).toEqual({
      estimated_credits: "3",
      max_credits: "4",
      pricing_version: 1,
    });
  });

  it("ES-89 refuses a Gemini policy without its rate card", async () => {
    const fake = estimatePool({
      pricing: [{ ...PRICEG, estimation_policy: without(PG, "gemini") }],
    });

    const res = await route(fake).post(vgBody());

    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe("PRICING_UNAVAILABLE");
  });

  it("ES-90 refuses a Gemini rule for another model name", async () => {
    const fake = estimatePool({
      pricing: [{ ...PRICEG, model: "gemini-2.5-flash-tts" }],
    });

    const res = await route(fake).post(
      vgBody({}, { model: "gemini-2.5-flash-tts" }),
    );

    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe("PRICING_UNAVAILABLE");
    expect(
      fake.calls
        .filter(is.pricing)
        .some((c) => sent(c, "gemini-2.5-flash-tts")),
    ).toBe(true);
  });

  it("ES-91 refuses a rate card whose max_output_tokens is 0 or 3001", async () => {
    const answers = [];
    for (const max_output_tokens of [0, 3001]) {
      const fake = estimatePool({
        pricing: [
          {
            ...PRICEG,
            estimation_policy: {
              ...PG,
              gemini: { ...CARD, max_output_tokens },
            },
          },
        ],
      });
      answers.push(await route(fake).post(vgBody()));
    }

    for (const res of answers) {
      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe("PRICING_UNAVAILABLE");
    }
  });

  it("ES-93 refuses a voice the policy lists but the code's Gemini list does not", async () => {
    const fake = estimatePool({
      pricing: [
        { ...PRICEG, estimation_policy: { ...PG, voices: ["Kore", "Puck"] } },
      ],
    });

    const res = await route(fake).post(vgBody({ voice_id: "Puck" }));

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VOICE_UNAVAILABLE");
  });

  it("ES-94 applies the 120,000 ms cap even when the policy allows 600,000 ms", async () => {
    const fake = estimatePool({
      pricing: [
        {
          ...PRICE,
          output_ms_per_input_token: 30,
          estimation_policy: { ...P, max_output_ms: 600_000 },
        },
      ],
    });

    const res = await route(fake).post(
      vBody({ text: "a".repeat(4001), style: undefined }),
    );

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("MODEL_INPUT_LIMIT");
  });

  it("ES-97 does not read the provider switch and does not send the provider cost", async () => {
    const fake = estimatePool({ pricing: [PRICEG] });
    const { post, dispatch } = route(fake);

    const res = await post(vgBody());

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      estimated_credits: "3",
      max_credits: "4",
      pricing_version: 1,
    });
    expect(fake.calls.filter(is.providerSwitch)).toEqual([]);
    expect(
      allKeys(res.body).filter((k) => /micro_usd|provider/i.test(k)),
    ).toEqual([]);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("ES-99 geminiExpense gives 151552 micro-USD for the worked example's worst case", () => {
    const cost = geminiExpense(CARD, 8192, 16384);

    expect(cost).toBe(151552n);
  });

  it("ES-100 geminiExpense rounds a fraction of a micro-USD up", () => {
    const cost = geminiExpense(
      {
        ...CARD,
        input_micro_usd_per_million: "1",
        output_micro_usd_per_million: "1",
      },
      8192,
      16384,
    );

    expect(cost).toBe(1n);
  });
});
