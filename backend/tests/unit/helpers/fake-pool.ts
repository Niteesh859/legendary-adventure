/* eslint-disable @typescript-eslint/no-explicit-any -- test fakes and spec-shaped fixtures */
import { vi } from "vitest";

/**
 * A fake pg Pool. Nothing touches a real database.
 *
 * - Every query (from the pool or from a client got by connect()) is recorded
 *   in `calls`, in order, with `{ text, values, via }`.
 * - Answers come from `respond(matcher, answer)` rules, tried newest first.
 *   A matcher is a RegExp tested against the SQL text (case-insensitive is up
 *   to the caller) or a function. An answer is a result object, an array of
 *   rows, an Error (thrown), or a function returning any of those (may be async).
 * - Unmatched queries resolve to `{ rows: [], rowCount: 0 }`.
 */
export type QueryCall = {
  text: string;
  values: unknown[] | undefined;
  via: "pool" | "client";
};
export type QueryResult = { rows: any[]; rowCount: number };
export type Answer =
  | QueryResult
  | any[]
  | Error
  | ((call: QueryCall) => unknown | Promise<unknown>);
export type Matcher = RegExp | ((call: QueryCall) => boolean);

const toResult = (value: unknown): QueryResult => {
  if (Array.isArray(value)) return { rows: value, rowCount: value.length };
  if (value && typeof value === "object" && "rows" in value) {
    const r = value as { rows: any[]; rowCount?: number | null };
    return { rows: r.rows, rowCount: r.rowCount ?? r.rows.length };
  }
  return { rows: [], rowCount: 0 };
};

export function sqlError(
  message: string,
  extra: { code?: string; constraint?: string } = {},
) {
  return Object.assign(new Error(message), extra);
}

export function createFakePool() {
  const calls: QueryCall[] = [];
  const rules: { matcher: Matcher; answer: Answer; once: boolean }[] = [];

  const run = async (
    via: QueryCall["via"],
    textOrConfig: any,
    values?: any,
  ) => {
    const text =
      typeof textOrConfig === "string" ? textOrConfig : textOrConfig?.text;
    const params =
      values ??
      (typeof textOrConfig === "object" ? textOrConfig?.values : undefined);
    const call: QueryCall = { text, values: params, via };
    calls.push(call);
    for (let i = rules.length - 1; i >= 0; i--) {
      const rule = rules[i];
      const hit =
        rule.matcher instanceof RegExp
          ? rule.matcher.test(text)
          : rule.matcher(call);
      if (!hit) continue;
      if (rule.once) rules.splice(i, 1);
      let answer: unknown = rule.answer;
      if (typeof answer === "function") answer = await (answer as any)(call);
      if (answer instanceof Error) throw answer;
      return toResult(answer);
    }
    return { rows: [], rowCount: 0 };
  };

  const client = {
    query: vi.fn((text: any, values?: any) => run("client", text, values)),
    release: vi.fn(),
  };
  const pool = {
    query: vi.fn((text: any, values?: any) => run("pool", text, values)),
    connect: vi.fn(async () => client),
    end: vi.fn(async () => undefined),
    on: vi.fn(),
  };

  return {
    pool,
    client,
    calls,
    /** Add a rule; newest rules win. */
    respond(matcher: Matcher, answer: Answer) {
      rules.push({ matcher, answer, once: false });
      return this;
    },
    /** Add a rule that is used once and then dropped. */
    respondOnce(matcher: Matcher, answer: Answer) {
      rules.push({ matcher, answer, once: true });
      return this;
    },
    /** SQL texts of every recorded call. */
    texts() {
      return calls.map((c) => c.text);
    },
    /** Calls whose SQL matches the pattern. */
    find(pattern: RegExp) {
      return calls.filter((c) => pattern.test(c.text));
    },
    reset() {
      calls.length = 0;
      rules.length = 0;
      pool.query.mockClear();
      pool.connect.mockClear();
      client.query.mockClear();
      client.release.mockClear();
    },
  };
}
export type FakePool = ReturnType<typeof createFakePool>;
