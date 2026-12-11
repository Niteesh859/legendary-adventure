import { createHmac } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import type { Pool } from "pg";
import { z } from "zod";
import { ApiError } from "../../common/api-error.js";
import type { SpokenTokenCounter } from "../../integrations/gemini/count-tokens.js";
import type { DigestKeys } from "../jobs/replay.js";
import type { DialogueRequest } from "../jobs/dialogue.js";

export const tokenCountSettings = z.strictObject({
  requestsPerMinute: z.number().int().min(1).max(1000).default(48),
  concurrency: z.number().int().min(1).max(4).default(4),
  timeoutMs: z.number().int().min(1).max(12_000).default(12_000),
  ttlSeconds: z.number().int().min(1).max(600).default(600),
  // Operator decision (2026-12-11): retry a failed count three times, with
  // doubling delays, inside the same request and its timeout.
  retries: z.number().int().min(0).max(5).default(3),
  retryDelayMs: z.number().int().min(0).max(2_000).default(200),
  counterRevision: z.string().min(1).max(100),
});
export type TokenCountSettings = z.infer<typeof tokenCountSettings>;

const unavailable = () =>
  new ApiError(503, "TOKEN_COUNT_UNAVAILABLE", "Could not estimate speech");

export async function countDialogueTurns(
  pool: Pick<Pool, "query">,
  org: string,
  request: DialogueRequest,
  keys: DigestKeys,
  count: SpokenTokenCounter,
  settings: TokenCountSettings,
  // An upper-bound estimate (never below the real count) used once the
  // counter has failed after its retries (BILLING_PROTOCOL.md section 6).
  // Its results are never written to the cache.
  fallback?: (text: string) => number,
  // Called when any turn's count came from the fallback.
  onApproximate?: () => void,
) {
  const key = keys.keys.get(keys.current);
  if (!key || key.length < 32) throw unavailable();
  const digests = request.input.turns.map(({ text }) =>
    createHmac("sha256", key)
      .update(
        JSON.stringify([
          "film-assets.tts-token-count.v1",
          org,
          keys.current,
          request.model,
          settings.counterRevision,
          text,
        ]),
      )
      .digest("hex"),
  );
  const unique = new Map(
    digests.map((digest, index) => [digest, request.input.turns[index].text]),
  );
  const cached = await pool.query<{ digest: string; tokens: number }>(
    "SELECT digest, tokens FROM tts_token_counts WHERE org_id=$1 AND digest=ANY($2::text[]) AND expires_at > statement_timestamp()",
    [org, [...unique.keys()]],
  );
  const counts = new Map(
    cached.rows.map(({ digest, tokens }) => [digest, tokens]),
  );
  const missing = [...unique].filter(([digest]) => !counts.has(digest));
  if (!missing.length) return digests.map((digest) => counts.get(digest)!);
  if (missing.length > settings.requestsPerMinute)
    throw new ApiError(
      429,
      "RATE_LIMITED",
      "Too many speech estimates. Try again shortly.",
    );

  // Claim quota for each outbound request before contacting the counter.
  const claim = async (requests: number) =>
    !!(
      await pool.query(
        `INSERT INTO tts_token_rate_limits (org_id, window_start, requests)
     VALUES ($1, date_trunc('minute', statement_timestamp()), $2)
     ON CONFLICT (org_id) DO UPDATE SET
       requests = CASE WHEN tts_token_rate_limits.window_start < EXCLUDED.window_start
         THEN EXCLUDED.requests ELSE tts_token_rate_limits.requests + EXCLUDED.requests END,
       window_start = greatest(tts_token_rate_limits.window_start, EXCLUDED.window_start)
     WHERE tts_token_rate_limits.window_start < EXCLUDED.window_start
        OR tts_token_rate_limits.requests + EXCLUDED.requests <= $3
     RETURNING org_id`,
        [org, requests, settings.requestsPerMinute],
      )
    ).rowCount;
  if (!(await claim(missing.length)))
    throw new ApiError(
      429,
      "RATE_LIMITED",
      "Too many speech estimates. Try again shortly.",
    );

  const abort = new AbortController();
  const signal = AbortSignal.any([
    abort.signal,
    AbortSignal.timeout(settings.timeoutMs),
  ]);
  let next = 0;
  let retried = 0;
  const counted = new Set<string>();
  // One turn's count, retried after a failure. Each retry is another outbound
  // request, so it claims quota first; without quota the count fails.
  const countWithRetries = async (text: string) => {
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted();
      try {
        const tokens = await count(text, signal);
        signal.throwIfAborted();
        if (!Number.isSafeInteger(tokens) || tokens < 1 || tokens > 8192)
          throw unavailable();
        return tokens;
      } catch (error) {
        if (signal.aborted || attempt >= settings.retries) throw error;
      }
      await sleep(settings.retryDelayMs * 2 ** attempt, undefined, { signal });
      if (!(await claim(1))) throw unavailable();
      retried++;
    }
  };
  let onAbort: () => void = () => {};
  const deadline = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(unavailable());
    signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    const workers = Promise.all(
      Array.from(
        { length: Math.min(settings.concurrency, missing.length) },
        async () => {
          while (next < missing.length) {
            signal.throwIfAborted();
            const [digest, text] = missing[next++];
            const tokens = await countWithRetries(text);
            counts.set(digest, tokens);
            counted.add(digest);
          }
        },
      ),
    );
    await Promise.race([workers, deadline]);
  } catch {
    abort.abort();
    if (!fallback) throw unavailable();
    for (const [digest, text] of missing)
      if (!counted.has(digest)) counts.set(digest, fallback(text));
    onApproximate?.();
    console.log(
      JSON.stringify({
        event: "token_count_approximated",
        turns: missing.length - counted.size,
        retries: retried,
      }),
    );
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
  const fresh = missing.filter(([digest]) => counted.has(digest));
  if (fresh.length)
    await pool.query(
      `INSERT INTO tts_token_counts (org_id, digest, tokens, expires_at)
     SELECT $1, m.digest, m.tokens, statement_timestamp() + make_interval(secs => $4)
     FROM unnest($2::text[], $3::integer[]) AS m(digest, tokens) ORDER BY m.digest
     ON CONFLICT (org_id, digest) DO UPDATE SET tokens=EXCLUDED.tokens, expires_at=EXCLUDED.expires_at
     WHERE tts_token_counts.expires_at <= statement_timestamp()`,
      [
        org,
        fresh.map(([digest]) => digest),
        fresh.map(([digest]) => counts.get(digest)),
        settings.ttlSeconds,
      ],
    );
  // Keep active tenants' expired rows from piling up between maintenance runs.
  await pruneExpiredDialogueCounts(pool, Date.now() + 1_000, org);
  return digests.map((digest) => counts.get(digest)!);
}

export async function pruneExpiredDialogueCounts(
  pool: Pick<Pool, "query">,
  deadline = Date.now() + 5_000,
  org?: string,
) {
  const batchSize = 500;
  let total = 0;
  while (Date.now() < deadline) {
    const { rowCount } = await pool.query(
      `WITH expired AS (
         SELECT org_id, digest FROM tts_token_counts
         WHERE expires_at <= statement_timestamp() ${org ? "AND org_id=$2" : ""}
         ORDER BY expires_at LIMIT $1 FOR UPDATE SKIP LOCKED
       )
       DELETE FROM tts_token_counts c USING expired e
       WHERE c.org_id=e.org_id AND c.digest=e.digest`,
      org ? [batchSize, org] : [batchSize],
    );
    total += rowCount ?? 0;
    if (rowCount !== batchSize) break;
  }
  return total;
}
