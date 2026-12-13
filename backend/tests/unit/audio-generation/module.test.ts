/* eslint-disable @typescript-eslint/no-explicit-any -- test fakes */
// services/audio-generation: the sfx and bgm request contract, the fixed-hold
// quote, the schema 3 billing snapshot, price parsing, the catalog entry, the
// admission digest and the registry (docs/plans/phase-8-sfx-music.md).
import { describe, expect, it } from "vitest";
import { ApiError } from "../../../src/common/api-error.js";
import { seedAudioModel } from "../../../src/integrations/openrouter/audio.js";
import { audioDigest } from "../../../src/services/audio-generation/admit.js";
import {
  audioAdmissionRequest,
  audioRequest,
  normalizeAudio,
  providerPrompt,
} from "../../../src/services/audio-generation/contract.js";
import {
  audioBilling,
  audioCatalogEntry,
  creditsForMs,
  quoteAudio,
  readAudioPrice,
  type AudioPrice,
} from "../../../src/services/audio-generation/estimate.js";
import {
  findServiceModule,
  serviceModules,
} from "../../../src/services/registry.js";

const ORG = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";
const RULE = "33333333-3333-4333-8333-333333333333";
const PROJECT = "44444444-4444-4444-8444-4444444444AA";

const row = (service: "sfx" | "bgm", change: Record<string, unknown> = {}) => ({
  id: RULE,
  provider: "openrouter",
  model: seedAudioModel,
  version: 1,
  credits_per_unit: "2200",
  provider_cost_micro_usd_per_unit: "160000",
  estimation_policy: {
    max_output_ms: service === "sfx" ? 30_000 : 45_000,
    provider_max_output_ms: 360_000,
  },
  ...change,
});
const db = (rows: object[]): any => ({
  query: async () => ({ rows, rowCount: rows.length }),
});
const price = (service: "sfx" | "bgm") => row(service) as AudioPrice;

describe("contract", () => {
  it("accepts a 3-1000 character prompt for its own service only", () => {
    const sfx = audioRequest("sfx");
    expect(sfx.parse({ service: "sfx", prompt: "Rain" })).toEqual({
      service: "sfx",
      prompt: "Rain",
    });
    expect(sfx.safeParse({ service: "bgm", prompt: "Rain" }).success).toBe(
      false,
    );
    expect(sfx.safeParse({ service: "sfx", prompt: "  ab \n" }).success).toBe(
      false,
    );
    expect(
      sfx.safeParse({ service: "sfx", prompt: "x".repeat(1000) }).success,
    ).toBe(true);
    expect(
      sfx.safeParse({ service: "sfx", prompt: "x".repeat(1001) }).success,
    ).toBe(false);
    expect(sfx.safeParse({ service: "sfx", prompt: "ab\x00c" }).success).toBe(
      false,
    );
    // Text prompts only: no references, durations or other fields.
    expect(
      sfx.safeParse({ service: "sfx", prompt: "Rain", duration: 5 }).success,
    ).toBe(false);
    expect(
      audioAdmissionRequest("bgm").safeParse({
        service: "bgm",
        prompt: "Calm piano",
      }).success,
    ).toBe(false);
  });

  it("normalizes the prompt and lower-cases the project", () => {
    expect(
      normalizeAudio({
        service: "sfx",
        project_id: PROJECT,
        prompt: "  Door\r\nslam  ",
      }),
    ).toEqual({
      project_id: PROJECT.toLowerCase(),
      input: { prompt: "Door\nslam" },
    });
  });

  it("adds the held length to the provider prompt", () => {
    expect(providerPrompt({ prompt: "Thunder" }, 30_000)).toBe(
      "Thunder\n\nLength: about 30 seconds at most, no longer.",
    );
  });
});

describe("pricing", () => {
  it("rounds credits up once, per minute", () => {
    expect(creditsForMs(30_000, "2200")).toBe(1100n);
    expect(creditsForMs(45_000, "2200")).toBe(1650n);
    expect(creditsForMs(12_345, "2200")).toBe(453n);
    expect(creditsForMs(1, "2200")).toBe(1n);
  });

  it("reserves the fixed hold (1100 SFX, 1650 Music) and authorizes the 6-minute maximum", () => {
    expect(quoteAudio(price("sfx"))).toEqual({
      estimated_credits: "1100",
      max_credits: "13200",
      reserve_credits: "1100",
      pricing_version: 1,
      credits_per_minute: "2200",
      max_output_ms: 30_000,
      provider_max_output_ms: 360_000,
    });
    const bgm = quoteAudio(price("bgm"));
    expect([bgm.reserve_credits, bgm.max_credits]).toEqual(["1650", "13200"]);
  });

  it("holds the held length's expected provider cost in the budget", () => {
    expect(audioBilling(price("sfx"))).toEqual({
      schema_version: 3,
      provider: "openrouter",
      model: seedAudioModel,
      items: 1,
      item_exposure_micro_usd: "80000",
      max_output_ms: 30_000,
      provider_max_output_ms: 360_000,
      rates: { provider_micro_usd_per_minute: "160000" },
    });
    const bgm = audioBilling(price("bgm"));
    expect([bgm.max_output_ms, bgm.item_exposure_micro_usd]).toEqual([
      45_000,
      "120000",
    ]);
  });

  it("reads exactly one well-formed enabled price, else 503", async () => {
    await expect(
      readAudioPrice(db([row("sfx")]) as any, "sfx"),
    ).resolves.toEqual({ ...row("sfx") });
    const refused = async (rows: object[]) => {
      try {
        await readAudioPrice(db(rows) as any, "sfx");
      } catch (error) {
        return error instanceof ApiError && error.code;
      }
      return "read";
    };
    expect(await refused([])).toBe("PRICING_UNAVAILABLE");
    expect(await refused([row("sfx"), row("sfx")])).toBe("PRICING_UNAVAILABLE");
    expect(await refused([row("sfx", { model: "other/model" })])).toBe(
      "PRICING_UNAVAILABLE",
    );
    expect(
      await refused([
        row("sfx", { estimation_policy: { max_output_ms: 500 } }),
      ]),
    ).toBe("PRICING_UNAVAILABLE");
    expect(
      await refused([
        row("sfx", { estimation_policy: { max_output_ms: 400_000 } }),
      ]),
    ).toBe("PRICING_UNAVAILABLE");
  });

  it("defaults the provider maximum to Seed Audio's 6 minutes", async () => {
    const read = await readAudioPrice(
      db([row("sfx", { estimation_policy: { max_output_ms: 30_000 } })]) as any,
      "sfx",
    );
    expect(read.estimation_policy.provider_max_output_ms).toBe(360_000);
  });
});

describe("catalog", () => {
  it("lists the model with its prompt limits and hold when priced", async () => {
    expect(await audioCatalogEntry(db([row("bgm")]), "bgm")).toEqual({
      service: "bgm",
      enabled: true,
      models: [
        {
          id: seedAudioModel,
          label: "Seed Audio 1.5",
          summary: "Music from a description",
          billing_unit: "minute",
          credits_per_unit: "2200",
          limits: { prompt: { min: 3, max: 1000 }, max_output_ms: 45_000 },
        },
      ],
    });
  });

  it("is disabled without exactly one valid price", async () => {
    expect(await audioCatalogEntry(db([]), "sfx")).toEqual({
      service: "sfx",
      enabled: false,
      models: [],
    });
    expect(
      (await audioCatalogEntry(db([row("sfx"), row("sfx")]), "sfx")).enabled,
    ).toBe(false);
  });
});

describe("admission digest and registry", () => {
  const keys = { current: 1, keys: new Map([[1, Buffer.alloc(32, 7)]]) };
  const identity = { org: ORG, user: USER, key: "k-1" };
  const request = {
    service: "sfx" as const,
    prompt: "Door slam",
    max_authorized_credits: "1100",
  };

  it("is stable under normalization and changes with any field", () => {
    const base = audioDigest(keys, 1, identity, request);
    expect(base).toMatch(/^[0-9a-f]{64}$/);
    expect(
      audioDigest(keys, 1, identity, { ...request, prompt: " Door slam\r\n" }),
    ).toBe(base);
    for (const change of [
      { prompt: "Door slams" },
      { service: "bgm" as const },
      { max_authorized_credits: "1200" },
      { project_id: PROJECT },
    ])
      expect(
        audioDigest(keys, 1, identity, { ...request, ...change }),
        JSON.stringify(change),
      ).not.toBe(base);
  });

  it("registers sfx and bgm next to voice design", () => {
    expect([...serviceModules.keys()]).toEqual(["voice_design", "sfx", "bgm"]);
    expect(findServiceModule({ service: "bgm" })?.service).toBe("bgm");
    expect(findServiceModule({ service: "tts" })).toBeUndefined();
    expect(serviceModules.get("sfx")?.schemaVersion).toBe(3);
  });
});
