import { randomBytes } from "node:crypto";
import http from "node:http";
import https from "node:https";
import type { Pool } from "pg";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { AdmissionConfig } from "../../../src/modules/jobs/admission.js";
import {
  MOCK_POLICY,
  closeServers,
  envelope,
  estimateRequestV,
  isolatedRule,
  mockRule,
  ownerPool,
  runtimePool,
  serveApp,
  tenant,
  writes,
  type Tenant,
} from "../helpers/api-fixtures.js";

let OWNER: Pool;
let pool: Pool;
let MOCK_V: number;
let GEMINI_RULE: string;

const GEMINI_MODEL = "gemini-3.8-flash-tts";
const KEY1 = randomBytes(32);
const CONFIG: AdmissionConfig = {
  settings: {
    JOB_DISPATCH_DEADLINE_MINUTES: 30,
    MAX_RECONCILING_JOBS_PER_ORG: 2,
  },
  digests: { current: 1, keys: new Map([[1, KEY1]]) },
};

const yearAhead = () =>
  new Date(Date.now() + 365 * 24 * 3600 * 1000).toISOString();

/** The estimation_policy of scripts/local-gemini-pricing.ts. */
const geminiPolicy = (validUntil: string) => ({
  schema_version: 1,
  voices: ["Kore"],
  max_input_bytes: 256,
  max_output_ms: 12000,
  input_credits_per_thousand: "3",
  input_micro_usd_per_thousand: "0",
  fixed_fee_credits: "0",
  fixed_fee_micro_usd: "0",
  reservation_buffer_bps: 2500,
  gemini: {
    input_micro_usd_per_million: "500000",
    output_micro_usd_per_million: "9000000",
    valid_until: validUntil,
    max_output_tokens: 250,
  },
});

beforeAll(async () => {
  OWNER = await ownerPool();
  pool = runtimePool();
  MOCK_V = (await mockRule(OWNER)).version;
  const existing = await OWNER.query<{ id: string }>(
    "select id from pricing_rules where service = 'tts' and model = $1",
    [GEMINI_MODEL],
  );
  if (existing.rows[0]) GEMINI_RULE = existing.rows[0].id;
  else {
    // Created as scripts/local-gemini-pricing.ts does (rule and version 1 only;
    // provider_controls is not touched because estimates do not read it).
    GEMINI_RULE = (
      await OWNER.query<{ id: string }>(
        `insert into pricing_rules (service, provider, model, billing_unit, enabled)
         values ('tts', 'gemini', $1, 'PER_OUTPUT_MINUTE', true)
         on conflict do nothing returning id`,
        [GEMINI_MODEL],
      )
    ).rows[0].id;
    await OWNER.query(
      `insert into pricing_rule_ledger (pricing_rule_id, version, credits_per_unit,
         output_ms_per_input_token, provider_cost_micro_usd_per_unit, estimation_policy, reason)
       values ($1, 1, 60, 20, 0, $2, 'Local Gemini verification fixture')`,
      [GEMINI_RULE, JSON.stringify(geminiPolicy(yearAhead()))],
    );
  }
});
afterEach(async () => {
  await closeServers();
});
afterAll(async () => {
  await pool?.end();
  await OWNER?.end();
});

const estimatePath = (t: Tenant) => "/v1/orgs/" + t.org + "/estimates";

async function serveV(
  t: Tenant,
  admission = async () => CONFIG as AdmissionConfig | undefined,
) {
  return serveApp(pool, t.sub, { admission });
}

/** Counts outbound HTTP: node http/https requests and fetches to anything but the local app. */
function netGuard() {
  const httpsSpy = vi.spyOn(https, "request");
  const httpSpy = vi.spyOn(http, "request");
  const realFetch = globalThis.fetch;
  const outbound: string[] = [];
  globalThis.fetch = ((
    input: Parameters<typeof fetch>[0],
    init?: RequestInit,
  ) => {
    const url = String(input instanceof Request ? input.url : input);
    if (!url.startsWith("http://127.0.0.1:")) outbound.push(url);
    return realFetch(input, init);
  }) as typeof fetch;
  return {
    calls: () =>
      httpsSpy.mock.calls.length + httpSpy.mock.calls.length + outbound.length,
    restore: () => {
      globalThis.fetch = realFetch;
      httpsSpy.mockRestore();
      httpSpy.mockRestore();
    },
  };
}

/** Appends a version to the shared Gemini rule; returns its number and the one effective before. */
async function appendGeminiVersion(policy: unknown) {
  const effective = (
    await OWNER.query(
      `select * from pricing_rule_ledger where pricing_rule_id = $1 and created_at <= now()
        order by version desc limit 1`,
      [GEMINI_RULE],
    )
  ).rows[0];
  const version = (
    await OWNER.query<{ v: number }>(
      `insert into pricing_rule_ledger (pricing_rule_id, version, credits_per_unit,
         output_ms_per_input_token, provider_cost_micro_usd_per_unit, estimation_policy, reason)
       select $1, coalesce(max(version), 0) + 1, 60, 20, 0, $2, 'Integration test version'
         from pricing_rule_ledger where pricing_rule_id = $1
       returning version as v`,
      [GEMINI_RULE, JSON.stringify(policy)],
    )
  ).rows[0].v;
  return { version, effective };
}

/** Appends a copy of the version that was effective before, restoring the effective values. */
async function restoreGemini(effective: Record<string, unknown> | undefined) {
  if (!effective) return;
  await OWNER.query(
    `insert into pricing_rule_ledger (pricing_rule_id, version, credits_per_unit,
       output_ms_per_input_token, provider_cost_micro_usd_per_unit, estimation_policy, reason, created_by)
     select $1, max(version) + 1, $2, $3, $4, $5, $6, $7
       from pricing_rule_ledger where pricing_rule_id = $1`,
    [
      GEMINI_RULE,
      effective.credits_per_unit,
      effective.output_ms_per_input_token,
      effective.provider_cost_micro_usd_per_unit,
      JSON.stringify(effective.estimation_policy),
      effective.reason,
      effective.created_by,
    ],
  );
}

const geminiRequest = () => {
  const v = estimateRequestV();
  return { ...v, model: GEMINI_MODEL, input: { ...v.input, voice_id: "Kore" } };
};

describe("checkedPrice and estimateCredits", () => {
  it("EP-01 the mock price of one line", async () => {
    const A = await tenant(OWNER);
    const before = await writes(OWNER, A.org);
    const app = await serveV(A);

    const res = await app.call("POST", estimatePath(A), {
      body: estimateRequestV(),
    });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      estimated_credits: "3",
      max_credits: "4",
      pricing_version: MOCK_V,
    });
    expect(await writes(OWNER, A.org)).toEqual(before);
  });

  it("EP-05 a Gemini-provider rule with another model cannot be priced", async () => {
    const A = await tenant(OWNER);
    const policy = geminiPolicy(yearAhead());
    const rule = await isolatedRule(OWNER, {
      provider: "gemini",
      versions: [{ policy }],
    });
    const app = await serveV(A);
    const v = geminiRequest();

    const res = await app.call("POST", estimatePath(A), {
      body: { ...v, model: rule.model },
    });

    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe("PRICING_UNAVAILABLE");
  });

  it("EP-06 input over the byte limit is refused", async () => {
    const A = await tenant(OWNER);
    const rule = await isolatedRule(OWNER, {
      versions: [{ policy: { ...MOCK_POLICY, max_input_bytes: 82 } }],
    });
    const app = await serveV(A);

    const res = await app.call("POST", estimatePath(A), {
      body: { ...estimateRequestV(), model: rule.model },
    });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("MODEL_INPUT_LIMIT");
  });

  it("EP-08 the 120-second WAV cap applies whatever the policy says", async () => {
    const A = await tenant(OWNER);
    const rule = await isolatedRule(OWNER, {
      versions: [
        {
          output_ms_per_input_token: 20,
          policy: {
            ...MOCK_POLICY,
            max_input_bytes: 8000,
            max_output_ms: 200000,
          },
        },
      ],
    });
    const app = await serveV(A);
    const body = (bytes: number) => ({
      service: "tts",
      model: rule.model,
      input: { text: "a".repeat(bytes), voice_id: "mock-narrator" },
    });

    const over = await app.call("POST", estimatePath(A), { body: body(6001) });
    const at = await app.call("POST", estimatePath(A), { body: body(6000) });

    expect(over.status).toBe(400);
    expect(over.body.error.code).toBe("MODEL_INPUT_LIMIT");
    expect(at.status).toBe(200);
  });

  it("EP-11 without the keyring there is no estimate", async () => {
    const A = await tenant(OWNER);
    const before = await writes(OWNER, A.org);
    const app = await serveV(A, async () => undefined);

    const res = await app.call("POST", estimatePath(A), {
      body: estimateRequestV(),
    });

    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe("UNAVAILABLE");
    expect(res.body.error.message).toBe("Estimation is unavailable");
    expect(await writes(OWNER, A.org)).toEqual(before);
  });
});

describe.sequential(
  "checkedPrice and estimateCredits (serial, Gemini rule)",
  () => {
    it("EP-02 the Gemini price of the same line (serial)", async () => {
      const A = await tenant(OWNER);
      const before = await writes(OWNER, A.org);
      const { version: GV, effective } = await appendGeminiVersion(
        geminiPolicy(yearAhead()),
      );
      const app = await serveV(A);
      const guard = netGuard();
      try {
        const res = await app.call("POST", estimatePath(A), {
          body: geminiRequest(),
        });
        const outbound = guard.calls();

        expect(res.status).toBe(200);
        expect(res.body).toEqual({
          estimated_credits: "3",
          max_credits: "4",
          pricing_version: GV,
        });
        expect(await writes(OWNER, A.org)).toEqual(before);
        expect(outbound).toBe(0);
      } finally {
        guard.restore();
        await restoreGemini(effective);
      }
    });

    it("EP-03 an expired rate card cannot be priced (serial)", async () => {
      const A = await tenant(OWNER);
      const { effective } = await appendGeminiVersion(
        geminiPolicy(new Date(Date.now() - 60_000).toISOString()),
      );
      const app = await serveV(A);
      try {
        const res = await app.call("POST", estimatePath(A), {
          body: geminiRequest(),
        });

        expect(res.status).toBe(503);
        expect(res.body.error.code).toBe("PRICING_UNAVAILABLE");
        envelope(res);
      } finally {
        await restoreGemini(effective);
      }
    });
  },
);
