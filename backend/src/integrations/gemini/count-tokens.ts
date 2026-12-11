import { z } from "zod";
import { geminiModel } from "../../modules/pricing/estimate.js";

export const geminiCountRevision = "2026-05-20";
const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${geminiModel}:countTokens`;
const responseSchema = z.object({
  totalTokens: z.number().int().min(1).max(8192),
});

export type SpokenTokenCounter = (
  text: string,
  signal: AbortSignal,
) => Promise<number>;

export function geminiCountTokens(
  apiKey: string,
  send = fetch,
): SpokenTokenCounter {
  return async (text, signal) => {
    const response = await send(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
        "Api-Revision": geminiCountRevision,
      },
      body: JSON.stringify({ contents: [{ role: "user", parts: [{ text }] }] }),
      redirect: "error",
      signal,
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error("Gemini token count unavailable");
    }
    return responseSchema.parse(await response.json()).totalTokens;
  };
}
