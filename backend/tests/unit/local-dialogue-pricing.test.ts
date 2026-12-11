import type { Pool } from "pg";
import { describe, expect, it } from "vitest";
import {
  checkLocalDialoguePolicy,
  geminiVoices,
  isCurrentPolicy,
  localDialogueCeiling,
  localDialoguePolicy,
  localPlatformBudget,
  maxJobExposure,
  seedLocalDialogue,
} from "../../scripts/local-dialogue-pricing.js";
import { dialogueRequest } from "../../src/modules/jobs/dialogue.js";
import {
  dialoguePricing,
  estimateDialogue,
} from "../../src/modules/pricing/dialogue-estimate.js";
import { geminiModel } from "../../src/modules/pricing/estimate.js";
import { createFakePool } from "./helpers/fake-pool.js";

const NOW = Date.parse("2026-12-11T00:00:00Z");
const DAY = 86_400_000;
const RULE = "40000000-0000-4000-8000-000000000009";
const priceOf = (policy: ReturnType<typeof localDialoguePolicy>) =>
  dialoguePricing.parse({
    version: 1,
    voices: policy.voices,
    gemini: policy.gemini,
    limits: policy.limits,
  });

describe("localDialoguePolicy", () => {
  it("offers Gemini's 30 prebuilt voices with official casing", () => {
    const { voices } = localDialoguePolicy(NOW);
    expect(voices).toHaveLength(30);
    expect(new Set(voices).size).toBe(30);
    expect(voices).toEqual(expect.arrayContaining(["Kore", "Puck", "Zephyr"]));
    for (const voice of voices) expect(voice).toMatch(/^[A-Z][a-z]+$/);
    expect(voices).toEqual([...geminiVoices]);
  });

  it("is a valid schema 2 price that the API accepts", () => {
    const policy = localDialoguePolicy(NOW);
    expect(policy.schema_version).toBe(2);
    expect(policy.gemini.valid_until).toBe(
      new Date(NOW + 365 * DAY).toISOString(),
    );
    expect(checkLocalDialoguePolicy(policy, NOW)).toBe(policy);
    expect(priceOf(policy).limits).toEqual({
      maxTurns: 12,
      maxCalls: 12,
      continuationMinutes: 60,
    });
  });

  it("bounds one job's exposure well below the ceiling and budget", () => {
    const exposure = maxJobExposure(localDialoguePolicy(NOW));
    // 2 x (12 calls x 8192 input tokens x $1/M + 14041 output tokens x $18/M + rounding).
    expect(exposure).toBe(702_108n);
    expect(exposure).toBeLessThanOrEqual(localDialogueCeiling);
    expect(exposure).toBeLessThanOrEqual(localPlatformBudget);
  });

  it("holds the bound for a worst-case twelve-turn dialogue", () => {
    const policy = localDialoguePolicy(NOW);
    const price = priceOf(policy);
    const speakers = ["a", "b", "c", "d", "e", "f"];
    const request = dialogueRequest.parse({
      schema_version: 2,
      service: "tts",
      model: geminiModel,
      input: {
        speakers: speakers.map((id, index) => ({
          id,
          voice_id: geminiVoices[index],
        })),
        turns: Array.from({ length: 12 }, (_, index) => ({
          speaker: speakers[index % 6],
          text: "Line " + index,
        })),
      },
    });
    // 12 turns of 81 tokens: 972 in total and 162 per speaker. Two speakers
    // per call make 6 calls, the most 12 turns can need.
    const { snapshot } = estimateDialogue(
      request,
      price,
      Array(12).fill(81),
      NOW,
    );
    expect(snapshot.calls).toHaveLength(6);
    const exposure = BigInt(snapshot.estimated_provider_micro_usd);
    expect(exposure).toBeLessThanOrEqual(maxJobExposure(policy));
  });

  it("rejects an expired rate card", () => {
    const policy = localDialoguePolicy(NOW - 400 * DAY);
    expect(() => checkLocalDialoguePolicy(policy, NOW)).toThrow("expired");
  });

  it("rejects rates that could take one job past the ceiling", () => {
    const policy = localDialoguePolicy(NOW);
    policy.gemini.output_micro_usd_per_million = "200000000";
    expect(() => checkLocalDialoguePolicy(policy, NOW)).toThrow(
      "spend ceiling",
    );
  });

  it("rejects a rate card the API would refuse", () => {
    const policy = localDialoguePolicy(NOW);
    policy.gemini.max_output_tokens = 20_000;
    expect(() => checkLocalDialoguePolicy(policy, NOW)).toThrow();
  });
});

describe("isCurrentPolicy", () => {
  const wanted = localDialoguePolicy(NOW);

  it("matches a stored copy read back from JSON with an older expiry", () => {
    const stored = JSON.parse(
      JSON.stringify(localDialoguePolicy(NOW - 100 * DAY)),
    );
    expect(isCurrentPolicy(stored, wanted, NOW)).toBe(true);
  });

  it("renews a policy that expires within 30 days", () => {
    const stored = localDialoguePolicy(NOW - 340 * DAY);
    expect(isCurrentPolicy(stored, wanted, NOW)).toBe(false);
  });

  it.each([
    ["a missing policy", null],
    ["a schema 1 policy", { schema_version: 1 }],
    ["fewer voices", { ...wanted, voices: ["Kore"] }],
    [
      "different rates",
      {
        ...wanted,
        gemini: { ...wanted.gemini, output_micro_usd_per_million: "9000000" },
      },
    ],
    [
      "different limits",
      { ...wanted, limits: { ...wanted.limits, maxTurns: 10 } },
    ],
  ])("replaces %s", (_, stored) => {
    expect(isCurrentPolicy(stored, wanted, NOW)).toBe(false);
  });
});

describe("seedLocalDialogue", () => {
  function pool(latest: unknown[] = []) {
    const fake = createFakePool();
    fake.respond(/SELECT id FROM pricing_rules/, [{ id: RULE }]);
    fake.respond(/SELECT version, estimation_policy/, latest);
    fake.respond(/INSERT INTO pricing_rule_ledger/, [{ version: 3 }]);
    return fake;
  }
  const ledgerInserts = (fake: ReturnType<typeof pool>) =>
    fake.find(/INSERT INTO pricing_rule_ledger/);

  it("appends a schema 2 version and enables Gemini", async () => {
    const fake = pool();
    await expect(
      seedLocalDialogue(fake.pool as unknown as Pool, NOW),
    ).resolves.toEqual({ version: 3, created: true });
    const [insert] = ledgerInserts(fake);
    expect(insert.text).toMatch(/500,550,0/);
    expect(insert.values).toEqual([RULE, localDialoguePolicy(NOW)]);
    expect(
      fake.find(
        /INSERT INTO provider_controls\(provider,enabled\) VALUES \('gemini',true\)/,
      ),
    ).toHaveLength(1);
    expect(fake.find(/INSERT INTO platform_budgets/)[0].values).toEqual([
      "5000000",
    ]);
    expect(fake.find(/UPDATE pricing_rules SET enabled=true/)).toHaveLength(1);
  });

  it("leaves a matching current version alone", async () => {
    const fake = pool([
      {
        version: 2,
        estimation_policy: localDialoguePolicy(NOW - 10 * DAY),
        credits_per_unit: "500",
        output_ms_per_input_token: 550,
      },
    ]);
    await expect(
      seedLocalDialogue(fake.pool as unknown as Pool, NOW),
    ).resolves.toEqual({ version: 2, created: false });
    expect(ledgerInserts(fake)).toHaveLength(0);
  });

  it("appends a new version when the stored multipliers differ", async () => {
    const fake = pool([
      {
        version: 2,
        estimation_policy: localDialoguePolicy(NOW),
        credits_per_unit: "60",
        output_ms_per_input_token: 550,
      },
    ]);
    await seedLocalDialogue(fake.pool as unknown as Pool, NOW);
    expect(ledgerInserts(fake)).toHaveLength(1);
  });

  it("stops when the Gemini rule is missing", async () => {
    const fake = pool();
    fake.respond(/SELECT id FROM pricing_rules/, []);
    await expect(
      seedLocalDialogue(fake.pool as unknown as Pool, NOW),
    ).rejects.toThrow("pricing rule is missing");
    expect(ledgerInserts(fake)).toHaveLength(0);
  });
});
