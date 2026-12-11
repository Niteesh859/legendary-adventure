import { describe, expect, it, vi } from "vitest";
import { geminiCountRevision } from "../../src/integrations/gemini/count-tokens.js";
import {
  approximateCountRevision,
  approximateCounter,
  approximateSpokenTokens,
  approximationMargin,
  localDialogue,
  localDialogueCounting,
} from "../../src/integrations/gemini/local-count.js";

const noNetwork = () =>
  vi.fn<typeof fetch>(async () => {
    throw new Error("network must not be used");
  });

describe("approximateSpokenTokens", () => {
  it("counts every UTF-8 byte plus the framing margin", () => {
    expect(approximationMargin).toBe(8);
    expect(approximateSpokenTokens("Hello there.")).toBe(12 + 8);
    // é is two bytes, the CJK characters three, the emoji four.
    expect(approximateSpokenTokens("é")).toBe(2 + 8);
    expect(approximateSpokenTokens("你好")).toBe(6 + 8);
    expect(approximateSpokenTokens("🎙")).toBe(4 + 8);
  });

  it("uses the larger byte length when compatibility normalization expands text", () => {
    // U+FDFA is three bytes but expands to 18 Arabic letters (33 bytes) under NFKC.
    const ligature = "ﷺ";
    expect(Buffer.byteLength(ligature)).toBe(3);
    expect(Buffer.byteLength(ligature.normalize("NFKC"))).toBe(33);
    expect(approximateSpokenTokens(ligature)).toBe(33 + 8);
  });

  it("counts decomposed input at least at its composed length", () => {
    const decomposed = "é";
    expect(approximateSpokenTokens(decomposed)).toBe(
      Math.max(Buffer.byteLength(decomposed.normalize("NFC")), 3) + 8,
    );
  });

  it("never counts below the characters of the text, so it over-counts Gemini", () => {
    // Every tokenizer piece covers at least one character, so a character
    // count (plus framing) is already an upper bound; bytes are never fewer.
    for (const text of [
      "The tide is high.",
      "La marée est haute.",
      "ज्वार ऊंचा है।",
      "潮が満ちている。",
      "a\nb\tc   d",
    ])
      expect(approximateSpokenTokens(text)).toBeGreaterThanOrEqual(
        [...text].length + approximationMargin,
      );
  });

  it("over-counts a known real count for English", () => {
    // 98 bytes of English is about 20 to 25 real Gemini tokens.
    const text =
      "Welcome back to the show. Today we talk about tides, moons and the people who sail by them at night.";
    expect(approximateSpokenTokens(text)).toBeGreaterThan(4 * 25);
  });

  it("is exposed as an async counter that ignores the signal", async () => {
    await expect(approximateCounter("abc", AbortSignal.abort())).resolves.toBe(
      11,
    );
  });
});

describe("localDialogueCounting", () => {
  it("approximates under a distinct cache revision when no key is set", async () => {
    const send = noNetwork();
    const counting = localDialogueCounting({}, send);
    expect(counting.source).toBe("approximate");
    expect(counting.fallback).toBeUndefined();
    expect(counting.settings.counterRevision).toBe(approximateCountRevision);
    expect(counting.settings.counterRevision).not.toBe(geminiCountRevision);
    expect(await counting.count("hello", AbortSignal.timeout(1_000))).toBe(13);
    expect(send).not.toHaveBeenCalled();
  });

  it("treats empty keys as missing", () => {
    expect(
      localDialogueCounting(
        { GEMINI_COUNT_API_KEY: "", GEMINI_API_KEY: "" },
        noNetwork(),
      ).source,
    ).toBe("approximate");
  });

  it("prefers the dedicated counter key and keeps the real revision", async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ totalTokens: 5 }));
    const counting = localDialogueCounting(
      {
        GEMINI_COUNT_API_KEY: "counter-fixture",
        GEMINI_API_KEY: "tts-fixture",
      },
      send,
    );
    expect(counting.source).toBe("gemini");
    expect(counting.settings.counterRevision).toBe(geminiCountRevision);
    expect(counting.settings.timeoutMs).toBe(5_000);
    expect(counting.fallback).toBe(approximateSpokenTokens);
    expect(await counting.count("hello", AbortSignal.timeout(1_000))).toBe(5);
    const [, init] = send.mock.calls[0];
    expect((init?.headers as Record<string, string>)["x-goog-api-key"]).toBe(
      "counter-fixture",
    );
  });

  it("falls back to GEMINI_API_KEY locally", async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ totalTokens: 3 }));
    const counting = localDialogueCounting(
      { GEMINI_API_KEY: "tts-fixture" },
      send,
    );
    await counting.count("hi", AbortSignal.timeout(1_000));
    const [, init] = send.mock.calls[0];
    expect((init?.headers as Record<string, string>)["x-goog-api-key"]).toBe(
      "tts-fixture",
    );
  });
});

describe("localDialogue", () => {
  it("is ready on the local stack, with approximate counts in no-key mode", () => {
    const dialogue = localDialogue({ LOCAL_PHASE2: "true" }, noNetwork());
    expect(dialogue).toMatchObject({ executionReady: true });
    expect(dialogue?.settings.counterRevision).toBe(approximateCountRevision);
    expect(typeof dialogue?.count).toBe("function");
  });

  it("carries the fallback only with a real counter", () => {
    expect(
      localDialogue(
        { LOCAL_PHASE2: "true", GEMINI_COUNT_API_KEY: "fixture" },
        noNetwork(),
      )?.fallback,
    ).toBe(approximateSpokenTokens);
  });

  it("marks counts as approximate only when there is no counter key", () => {
    expect(
      localDialogue({ LOCAL_PHASE2: "true" }, noNetwork())?.approximate,
    ).toBe(true);
    expect(
      localDialogue(
        { LOCAL_PHASE2: "true", GEMINI_COUNT_API_KEY: "fixture" },
        noNetwork(),
      )?.approximate,
    ).toBe(false);
  });

  it.each([
    ["outside the local stack", {}],
    ["with a loose local flag", { LOCAL_PHASE2: "1" }],
    [
      "inside a Lambda",
      { LOCAL_PHASE2: "true", AWS_LAMBDA_FUNCTION_NAME: "film-api" },
    ],
    [
      "in the deployed dev preview",
      {
        AWS_LAMBDA_FUNCTION_NAME: "film-api",
        APP_ENV: "dev",
        SSM_PARAMETER_PREFIX: "/film-assets/dev",
        PHASE4_DEV_PREVIEW: "true",
        GEMINI_COUNT_API_KEY: "fixture",
      },
    ],
  ])("stays off %s", (_, env) => {
    expect(localDialogue(env, noNetwork())).toBeUndefined();
  });
});
