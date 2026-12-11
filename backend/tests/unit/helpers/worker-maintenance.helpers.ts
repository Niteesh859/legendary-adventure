import { expect, vi } from "vitest";
import type { FakePool, QueryCall } from "./fake-pool.js";

/**
 * Statement matchers and value checks for the local maintenance run
 * (Close overdue jobs, Resend waiting jobs, Startup). Matched case-insensitively.
 */
const SQL_FUNCTIONS =
  /expire_mock_admission|claim_mock_dispatch|record_mock_dispatch/i;
export const SEND_MARKER = "<<sender called>>";
export const isDialogueScan = (c: QueryCall) =>
  /FROM candidates\s+WHERE (?:NOT )?recovery_due/i.test(c.text);

export const isExpiryScan = (c: QueryCall) =>
  typeof c.text === "string" &&
  /\bselect\b/i.test(c.text) &&
  /\bjobs\b/i.test(c.text) &&
  !isDialogueScan(c) &&
  !/provider_controls/i.test(c.text) &&
  !SQL_FUNCTIONS.test(c.text);
export const isRepairScan = (c: QueryCall) =>
  typeof c.text === "string" &&
  /\bselect\b/i.test(c.text) &&
  !isDialogueScan(c) &&
  /provider_controls/i.test(c.text);
export const isExpire = (c: QueryCall) =>
  /expire_mock_admission/i.test(c.text ?? "");
export const isClaim = (c: QueryCall) =>
  /claim_mock_dispatch/i.test(c.text ?? "");
export const isRecord = (c: QueryCall) =>
  /record_mock_dispatch/i.test(c.text ?? "");
export const isMarker = (c: QueryCall) => c.text === SEND_MARKER;
/** The dialogue token-count prune that ends each maintenance run. */
export const isTokenPrune = (c: QueryCall) =>
  /delete from tts_token_counts/i.test(c.text ?? "");

/** Short name of a logged entry, for order assertions. */
export function kindOf(c: QueryCall) {
  if (isDialogueScan(c))
    return /WHERE NOT recovery_due/i.test(c.text)
      ? "dialogue-wake-scan"
      : "dialogue-recover-scan";
  if (isMarker(c)) return "send";
  if (isExpire(c)) return "expire";
  if (isClaim(c)) return "claim";
  if (isRecord(c)) return "record";
  if (isRepairScan(c)) return "repair-scan";
  if (isExpiryScan(c)) return "expiry-scan";
  if (isTokenPrune(c)) return "token-prune";
  return `other:${c.text}`;
}

/** The row limit a scan asks for, as a number: a $n parameter or a literal. */
export function limitValue(c: QueryCall): number | undefined {
  const param = /\blimit\s+\$(\d+)/i.exec(c.text);
  if (param) return Number(c.values?.[Number(param[1]) - 1]);
  const literal = /\blimit\s+(\d+)/i.exec(c.text);
  return literal ? Number(literal[1]) : undefined;
}

/**
 * Normalises a statement's values for comparison: numbers and numeric strings → number,
 * date-like values → epoch ms (so a ticket counts as the same instant).
 */
function norm(v: unknown): unknown {
  if (v instanceof Date) return v.getTime();
  if (typeof v === "number") return v;
  if (typeof v === "string") {
    if (/^\d+$/.test(v)) return Number(v);
    if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(v)) {
      const t = new Date(v).getTime();
      if (!Number.isNaN(t)) return t;
    }
  }
  return v;
}
/** Asserts that a statement was sent with the expected values (parameter or literal, number or string, same instant). */
export function expectValues(c: QueryCall | undefined, expected: unknown[]) {
  expect(c, "statement missing").toBeDefined();
  const actual = c!.values ?? [];
  if (actual.length === expected.length) {
    expect(actual.map(norm)).toEqual(expected.map(norm));
    return;
  }
  // Fall back to literals in the text for the values not passed as parameters.
  for (const value of expected) {
    const inValues = actual.map(norm).some((a) => a === norm(value));
    const literal =
      value instanceof Date
        ? c!.text.includes(value.toISOString())
        : c!.text.includes(String(value));
    expect(inValues || literal, `value ${String(value)} not sent`).toBe(true);
  }
}

/**
 * Fake local sender: records each job id and appends a marker to the pool log so order can be checked.
 * `behaviour(jobId)` may throw/reject to make that send fail.
 */
export function makeFakeSender(
  db: () => FakePool,
  behaviour: (jobId: string) => unknown = () => ({ MessageId: "m-0101" }),
) {
  const snapshots: { openTransactions: number; unreleasedClients: number }[] =
    [];
  const send = vi.fn(async (jobId: string) => {
    const fake = db();
    const texts = fake.calls.map((c) => (c.text ?? "").trim().toUpperCase());
    const begins = texts.filter((t) => t.startsWith("BEGIN")).length;
    // RW-30: "every BEGIN has a matching COMMIT" — only a COMMIT closes a BEGIN here (a ROLLBACK does not).
    const ends = texts.filter((t) => t.startsWith("COMMIT")).length;
    snapshots.push({
      openTransactions: begins - ends,
      unreleasedClients:
        fake.pool.connect.mock.calls.length -
        fake.client.release.mock.calls.length,
    });
    fake.calls.push({ text: SEND_MARKER, values: [jobId], via: "pool" });
    return await behaviour(jobId);
  });
  return { send, snapshots };
}

/** The job id a sender call was for (argument is the id or a message holding job_id). */
export function sentJobId(arg: unknown): unknown {
  if (typeof arg === "string") {
    try {
      const parsed = JSON.parse(arg);
      if (parsed && typeof parsed === "object" && "job_id" in parsed)
        return parsed.job_id;
    } catch {
      /* plain id */
    }
    return arg;
  }
  if (arg && typeof arg === "object" && "job_id" in arg)
    return (arg as { job_id: unknown }).job_id;
  return arg;
}
