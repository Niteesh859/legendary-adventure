import { randomBytes } from "node:crypto";
import type { Pool } from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { approximateSpokenTokens } from "../../src/integrations/gemini/local-count.js";
import type { DialogueRequest } from "../../src/modules/jobs/dialogue.js";
import {
  countDialogueTurns,
  tokenCountSettings,
} from "../../src/modules/pricing/token-counts.js";
import { createFakePool } from "./helpers/fake-pool.js";

const ORG = "20000000-0000-4000-8000-000000000002";
const keys = { current: 1, keys: new Map([[1, randomBytes(32)]]) };
const texts = ["Good evening.", "Bonsoir à tous.", "Shall we begin?"];
const request = {
  schema_version: 2,
  service: "tts",
  model: "gemini-3.8-flash-tts",
  input: {
    speakers: [
      { id: "a", voice_id: "Kore" },
      { id: "b", voice_id: "Puck" },
    ],
    turns: texts.map((text, index) => ({
      speaker: index % 2 ? "b" : "a",
      text,
    })),
  },
} as DialogueRequest;
const settings = (overrides: Record<string, unknown> = {}) =>
  tokenCountSettings.parse({
    counterRevision: "test-v1",
    retryDelayMs: 0,
    ...overrides,
  });

function pool() {
  const fake = createFakePool();
  fake.respond(/tts_token_rate_limits/, [{ org_id: ORG }]);
  return fake;
}
const inserts = (fake: ReturnType<typeof pool>) =>
  fake.find(/INSERT INTO tts_token_counts/);

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("countDialogueTurns with a local fallback", () => {
  it("still caches every real count when the counter succeeds", async () => {
    const fake = pool();
    const count = vi.fn(async (text: string) => text.length);
    const fallback = vi.fn(approximateSpokenTokens);
    const counts = await countDialogueTurns(
      fake.pool as unknown as Pool,
      ORG,
      request,
      keys,
      count,
      settings(),
      fallback,
    );
    expect(counts).toEqual(texts.map((text) => text.length));
    expect(fallback).not.toHaveBeenCalled();
    const [insert] = inserts(fake);
    expect(insert.values?.[2]).toEqual(texts.map((text) => text.length));
  });

  it("approximates every turn and caches nothing when the counter fails", async () => {
    const fake = pool();
    const count = vi.fn(async () => {
      throw new Error("Gemini token count unavailable");
    });
    const counts = await countDialogueTurns(
      fake.pool as unknown as Pool,
      ORG,
      request,
      keys,
      count,
      settings(),
      approximateSpokenTokens,
    );
    expect(counts).toEqual(texts.map(approximateSpokenTokens));
    expect(inserts(fake)).toHaveLength(0);
    expect(console.log).toHaveBeenCalledWith(
      // The first turn to use up its retries stops the others, so the
      // retry total depends on timing.
      expect.stringMatching(
        /^\{"event":"token_count_approximated","turns":3,"retries":\d+\}$/,
      ),
    );
  });

  it("approximates when the counter returns an invalid count", async () => {
    const fake = pool();
    const counts = await countDialogueTurns(
      fake.pool as unknown as Pool,
      ORG,
      request,
      keys,
      async () => 0,
      settings(),
      approximateSpokenTokens,
    );
    expect(counts).toEqual(texts.map(approximateSpokenTokens));
    expect(inserts(fake)).toHaveLength(0);
  });

  it("caches only the real counts gathered before a failure", async () => {
    const fake = pool();
    const count = vi
      .fn()
      .mockResolvedValueOnce(4)
      .mockRejectedValueOnce(new Error("unavailable"));
    const counts = await countDialogueTurns(
      fake.pool as unknown as Pool,
      ORG,
      request,
      keys,
      count,
      settings({ concurrency: 1 }),
      approximateSpokenTokens,
    );
    expect(counts).toEqual([
      4,
      approximateSpokenTokens(texts[1]),
      approximateSpokenTokens(texts[2]),
    ]);
    const [insert] = inserts(fake);
    expect(insert.values?.[1]).toHaveLength(1);
    expect(insert.values?.[2]).toEqual([4]);
  });

  it("approximates when the counter times out", async () => {
    const fake = pool();
    const hang = vi.fn(
      (_text: string, signal: AbortSignal) =>
        new Promise<number>((_resolve, reject) =>
          signal.addEventListener("abort", () => reject(signal.reason)),
        ),
    );
    const counts = await countDialogueTurns(
      fake.pool as unknown as Pool,
      ORG,
      request,
      keys,
      hang,
      settings({ timeoutMs: 20 }),
      approximateSpokenTokens,
    );
    expect(counts).toEqual(texts.map(approximateSpokenTokens));
    expect(inserts(fake)).toHaveLength(0);
  });

  it("keeps the 503 without a fallback", async () => {
    const fake = pool();
    await expect(
      countDialogueTurns(
        fake.pool as unknown as Pool,
        ORG,
        request,
        keys,
        async () => {
          throw new Error("unavailable");
        },
        settings(),
      ),
    ).rejects.toMatchObject({ status: 503, code: "TOKEN_COUNT_UNAVAILABLE" });
    expect(inserts(fake)).toHaveLength(0);
  });

  it("does not bypass the rate limit", async () => {
    const fake = createFakePool();
    const fallback = vi.fn(approximateSpokenTokens);
    await expect(
      countDialogueTurns(
        fake.pool as unknown as Pool,
        ORG,
        request,
        keys,
        async () => 1,
        settings(),
        fallback,
      ),
    ).rejects.toMatchObject({ status: 429 });
    expect(fallback).not.toHaveBeenCalled();
  });

  it("keeps cached counts and approximates only the missing turns", async () => {
    const fake = pool();
    let cachedDigest = "";
    fake.respond(/SELECT digest, tokens FROM tts_token_counts/, (call) => {
      cachedDigest = (call.values?.[1] as string[])[0];
      return [{ digest: cachedDigest, tokens: 2 }];
    });
    const counts = await countDialogueTurns(
      fake.pool as unknown as Pool,
      ORG,
      request,
      keys,
      async () => {
        throw new Error("unavailable");
      },
      settings(),
      approximateSpokenTokens,
    );
    expect(counts).toEqual([
      2,
      approximateSpokenTokens(texts[1]),
      approximateSpokenTokens(texts[2]),
    ]);
    expect(inserts(fake)).toHaveLength(0);
  });
});

describe("countDialogueTurns approximation signal", () => {
  it("reports when any turn fell back to the approximation", async () => {
    const onApproximate = vi.fn();
    await countDialogueTurns(
      pool().pool as unknown as Pool,
      ORG,
      request,
      keys,
      vi
        .fn()
        .mockResolvedValueOnce(4)
        .mockRejectedValueOnce(new Error("unavailable")),
      settings({ concurrency: 1 }),
      approximateSpokenTokens,
      onApproximate,
    );
    expect(onApproximate).toHaveBeenCalledTimes(1);
  });

  it("stays silent when every count is real", async () => {
    const onApproximate = vi.fn();
    await countDialogueTurns(
      pool().pool as unknown as Pool,
      ORG,
      request,
      keys,
      async (text: string) => text.length,
      settings(),
      approximateSpokenTokens,
      onApproximate,
    );
    expect(onApproximate).not.toHaveBeenCalled();
  });
});

describe("countDialogueTurns retries", () => {
  const quotaClaims = (fake: ReturnType<typeof pool>) =>
    fake.find(/tts_token_rate_limits/).map((call) => call.values?.[1]);

  it("defaults to three retries with doubling delays from 200 ms", () => {
    const parsed = tokenCountSettings.parse({ counterRevision: "x" });
    expect(parsed.retries).toBe(3);
    expect(parsed.retryDelayMs).toBe(200);
  });

  it("uses and caches a count that succeeds on a retry", async () => {
    const fake = pool();
    const count = vi
      .fn()
      .mockRejectedValueOnce(new Error("blip"))
      .mockRejectedValueOnce(new Error("blip"))
      .mockResolvedValue(7);
    const fallback = vi.fn(approximateSpokenTokens);
    const counts = await countDialogueTurns(
      fake.pool as unknown as Pool,
      ORG,
      request,
      keys,
      count,
      settings({ concurrency: 1 }),
      fallback,
    );
    expect(counts).toEqual([7, 7, 7]);
    expect(count).toHaveBeenCalledTimes(5);
    expect(fallback).not.toHaveBeenCalled();
    // The first claim covers the three turns; each retry claims one more.
    expect(quotaClaims(fake)).toEqual([3, 1, 1]);
    expect(inserts(fake)[0].values?.[2]).toEqual([7, 7, 7]);
  });

  it("tries each turn four times before the fallback", async () => {
    const fake = pool();
    const count = vi.fn(async () => {
      throw new Error("unavailable");
    });
    await countDialogueTurns(
      fake.pool as unknown as Pool,
      ORG,
      request,
      keys,
      count,
      settings({ concurrency: 1 }),
      approximateSpokenTokens,
    );
    // The first turn exhausts its retries; the rest fall back untried.
    expect(count).toHaveBeenCalledTimes(4);
    expect(quotaClaims(fake)).toEqual([3, 1, 1, 1]);
  });

  it("stops retrying and falls back when a retry has no quota", async () => {
    const fake = createFakePool();
    let claims = 0;
    fake.respond(/tts_token_rate_limits/, () =>
      ++claims === 1 ? [{ org_id: ORG }] : [],
    );
    const count = vi.fn(async () => {
      throw new Error("unavailable");
    });
    const counts = await countDialogueTurns(
      fake.pool as unknown as Pool,
      ORG,
      request,
      keys,
      count,
      settings({ concurrency: 1 }),
      approximateSpokenTokens,
    );
    expect(counts).toEqual(texts.map(approximateSpokenTokens));
    expect(count).toHaveBeenCalledTimes(1);
  });

  it("doubles the wait between attempts", async () => {
    const fake = pool();
    const at: number[] = [];
    const count = vi.fn(async () => {
      at.push(performance.now());
      throw new Error("unavailable");
    });
    const counts = await countDialogueTurns(
      fake.pool as unknown as Pool,
      ORG,
      request,
      keys,
      count,
      settings({ concurrency: 1, retryDelayMs: 20 }),
      approximateSpokenTokens,
    );
    expect(counts).toEqual(texts.map(approximateSpokenTokens));
    expect(at).toHaveLength(4);
    const gaps = at.slice(1).map((time, index) => time - at[index]);
    // 20, 40 and 80 ms, less a little timer slack.
    [20, 40, 80].forEach((wait, index) =>
      expect(gaps[index]).toBeGreaterThanOrEqual(wait - 2),
    );
  });

  it("does not retry past the request timeout", async () => {
    const fake = pool();
    const count = vi.fn(async () => {
      throw new Error("unavailable");
    });
    const started = Date.now();
    const counts = await countDialogueTurns(
      fake.pool as unknown as Pool,
      ORG,
      request,
      keys,
      count,
      settings({ timeoutMs: 50, retryDelayMs: 1_000 }),
      approximateSpokenTokens,
    );
    expect(Date.now() - started).toBeLessThan(900);
    expect(counts).toEqual(texts.map(approximateSpokenTokens));
  });
});
