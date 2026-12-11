import { expect, it, vi } from "vitest";
import { geminiCountTokens } from "../../src/integrations/gemini/count-tokens.js";

it("uses only the exact Gemini TTS tokenizer endpoint and sends only spoken text", async () => {
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValue(Response.json({ totalTokens: 7 }));
  const count = geminiCountTokens("fixture-key", send);
  const signal = AbortSignal.timeout(1_000);
  expect(await count("La marée est haute.", signal)).toBe(7);
  expect(send).toHaveBeenCalledExactlyOnceWith(
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash-tts:countTokens",
    expect.objectContaining({
      method: "POST",
      redirect: "error",
      signal,
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: "La marée est haute." }] }],
      }),
    }),
  );
});

it("rejects provider throttling and malformed counts without retrying", async () => {
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({ error: "private provider text" }, { status: 429 }),
    )
    .mockResolvedValueOnce(Response.json({ totalTokens: 0 }));
  const count = geminiCountTokens("fixture", send);
  await expect(count("text", AbortSignal.timeout(1_000))).rejects.toThrow(
    "Gemini token count unavailable",
  );
  expect(send).toHaveBeenCalledTimes(1);
  await expect(count("text", AbortSignal.timeout(1_000))).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(2);
});
