import {
  tokenCountSettings,
  type TokenCountSettings,
} from "../../modules/pricing/token-counts.js";
import {
  geminiCountRevision,
  geminiCountTokens,
  type SpokenTokenCounter,
} from "./count-tokens.js";

/**
 * Cache revision for approximate counts. It differs from the real counter's
 * revision, so an approximation can never be read back as a real count.
 */
export const approximateCountRevision = "local-utf8-upper-bound-v1";

/** Tokens added to every approximation for framing the counter may include. */
export const approximationMargin = 8;

/**
 * A local, network-free upper bound for Gemini's countTokens on one turn.
 *
 * The real counter receives the normalized turn text (NFC, LF line endings,
 * trimmed) as one user text part. Gemini's SentencePiece tokenizer emits
 * pieces that each cover at least one character, and its byte fallback
 * covers unknown characters one UTF-8 byte at a time, so the token count
 * of a text never exceeds its UTF-8 byte length. The largest of the raw, NFC
 * and NFKC byte lengths is used in case the text reaches the tokenizer in
 * another normalization form (NFKC can expand one character into many), and
 * a fixed margin covers beginning-of-text, dummy-prefix and role framing
 * tokens. Typical English text is about four bytes per token, so this
 * over-counts several times.
 */
export function approximateSpokenTokens(text: string) {
  const bytes = Math.max(
    Buffer.byteLength(text),
    Buffer.byteLength(text.normalize("NFC")),
    Buffer.byteLength(text.normalize("NFKC")),
  );
  return bytes + approximationMargin;
}

export const approximateCounter: SpokenTokenCounter = async (text) =>
  approximateSpokenTokens(text);

export type LocalDialogueCounting = {
  count: SpokenTokenCounter;
  settings: TokenCountSettings;
  fallback?: (text: string) => number;
  source: "gemini" | "approximate";
};

/**
 * Token counting for the local API. With a counter key it uses Gemini's
 * countTokens (a free, non-inference call), retried three times. When it
 * still fails or times out, estimates and admission fall back to the
 * upper-bound approximation without caching it.
 * Without a key every count is approximate and cached under its own revision.
 * The deployed API must use a dedicated counter credential instead.
 */
export function localDialogueCounting(
  env: NodeJS.ProcessEnv,
  send: typeof fetch = fetch,
): LocalDialogueCounting {
  const key = env.GEMINI_COUNT_API_KEY || env.GEMINI_API_KEY;
  if (!key)
    return {
      count: approximateCounter,
      settings: tokenCountSettings.parse({
        counterRevision: approximateCountRevision,
      }),
      source: "approximate",
    };
  return {
    count: geminiCountTokens(key, send),
    // A short timeout keeps the local estimate responsive when Google is unreachable.
    settings: tokenCountSettings.parse({
      timeoutMs: 5_000,
      counterRevision: geminiCountRevision,
    }),
    fallback: approximateSpokenTokens,
    source: "gemini",
  };
}

/**
 * The API's dialogue option. Dialogue estimates and admission are wired for
 * the local stack only; the deployed API keeps answering 503 until it has its
 * own counter credential and executor.
 */
export function localDialogue(
  env: NodeJS.ProcessEnv,
  send: typeof fetch = fetch,
) {
  if (env.LOCAL_PHASE2 !== "true" || env.AWS_LAMBDA_FUNCTION_NAME)
    return undefined;
  const { count, settings, fallback, source } = localDialogueCounting(
    env,
    send,
  );
  return {
    count,
    settings,
    fallback,
    approximate: source === "approximate",
    executionReady: true,
  };
}
