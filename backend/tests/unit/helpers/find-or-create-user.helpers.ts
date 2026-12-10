/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars -- test fakes and spec-shaped fixtures */
/**
 * Helpers for find-or-create-user.test.ts and check-org-access.test.ts.
 *
 * - appCaller(): builds createApp with the phase2 router and injected test
 *   helpers (claims reader, database opener, link signer), wrapped by
 *   serverless-express so requests go in as API Gateway v2 events.
 * - classify()/kinds(): name each logged statement the way the spec does
 *   (case-insensitive, quotes ignored, transaction state tracked).
 * - insertColumns()/sent(): read the values an insert sends, whether as a
 *   parameter or as a literal in the text.
 */
import { configure as serverlessExpress } from "@codegenie/serverless-express";
import { createApp } from "../../../src/app.js";
import type { Phase2Dependencies } from "../../../src/phase2/api.js";
import {
  apiEvent,
  lambdaContext,
  parseResponse,
  BASE_CLAIMS,
  type EventOptions,
} from "./apigw.js";
import type { QueryCall } from "./fake-pool.js";

export const ISSUER = "http://127.0.0.1:5001";

export function appCaller(deps: Partial<Phase2Dependencies> = {}) {
  const app = createApp(() => {}, {
    currentClaims: () => BASE_CLAIMS,
    issuer: ISSUER,
    clientId: "film-local",
    scope: "film-assets/access",
    ...deps,
  });
  const proxy = serverlessExpress({ app, respondWithErrors: false });
  return async (options: EventOptions) =>
    parseResponse(await (proxy as any)(apiEvent(options), lambdaContext));
}

/** Lower-case SQL text with quotes removed and whitespace collapsed. */
export const norm = (text: string) =>
  String(text).replace(/["'`]/g, "").replace(/\s+/g, " ").trim().toLowerCase();

export type Kind =
  | "BEGIN"
  | "COMMIT"
  | "ROLLBACK"
  | "lookup"
  | "membership"
  | "lock"
  | "reread"
  | `insert:${string}`
  | "credit_accounts"
  | "platform_admins"
  | "other";

/** Name each statement of the log, tracking whether it ran inside a transaction. */
export function kinds(calls: QueryCall[]): Kind[] {
  let inTx = false;
  return calls.map((call): Kind => {
    const t = norm(call.text);
    if (/^begin\b/.test(t)) {
      inTx = true;
      return "BEGIN";
    }
    if (/^commit\b/.test(t)) {
      inTx = false;
      return "COMMIT";
    }
    if (/^rollback\b/.test(t)) {
      inTx = false;
      return "ROLLBACK";
    }
    const insert = /^insert into ([a-z_]+)/.exec(t);
    if (insert) return `insert:${insert[1]}` as Kind;
    if (/^select/.test(t)) {
      if (/\bplatform_admins\b/.test(t)) return "platform_admins";
      // Spec: "Org lock: inside a transaction, names organizations and contains for update."
      if (
        inTx &&
        /\borganizations\b/.test(t) &&
        /for update/.test(t) &&
        !/\bmemberships\b/.test(t)
      )
        return "lock";
      if (/\bmemberships\b/.test(t)) {
        if (inTx) return "reread";
        return "membership";
      }
      if (/\busers\b/.test(t)) return "lookup";
      if (/\bcredit_accounts\b/.test(t)) return "credit_accounts";
    }
    return "other";
  });
}

export const isLookup = (call: QueryCall) => {
  const t = norm(call.text);
  return (
    /^select/.test(t) &&
    /\busers\b/.test(t) &&
    !/\bmemberships\b/.test(t) &&
    !/\bplatform_admins\b/.test(t)
  );
};
export const isInsertInto = (table: string) => (call: QueryCall) =>
  new RegExp(`^insert into ${table}\\b`).test(norm(call.text));
export const isStatement = (word: string) => (call: QueryCall) =>
  new RegExp(`^${word}\\b`).test(norm(call.text));

/** True when the value is among the parameters or written as a literal in the text. */
export function sent(call: QueryCall, value: unknown) {
  if ((call.values ?? []).some((v) => v === value)) return true;
  return typeof value === "string" && call.text.includes(value);
}

/**
 * Map the column list of an "INSERT INTO t (a,b) VALUES (...)" to the values
 * it sends: $n becomes the n-th parameter, 'x' becomes x, other literals stay text.
 */
export function insertColumns(call: QueryCall): Record<string, unknown> {
  const m =
    /insert\s+into\s+"?[a-z_]+"?\s*\(([^)]*)\)\s*values\s*\((.*)\)/is.exec(
      call.text,
    );
  if (!m) return {};
  const cols = m[1]
    .split(",")
    .map((c) => c.trim().replace(/"/g, "").toLowerCase());
  const vals = splitTopLevel(m[2]);
  const out: Record<string, unknown> = {};
  cols.forEach((col, i) => {
    const raw = (vals[i] ?? "").trim();
    const param = /^\$(\d+)/.exec(raw);
    if (param) out[col] = call.values?.[Number(param[1]) - 1];
    else if (/^'.*'$/s.test(raw)) out[col] = raw.slice(1, -1);
    else if (/^null$/i.test(raw)) out[col] = null;
    else if (/^-?\d+$/.test(raw)) out[col] = Number(raw);
    else out[col] = raw;
  });
  return out;
}

function splitTopLevel(list: string) {
  const parts: string[] = [];
  let depth = 0;
  let quoted = false;
  let current = "";
  for (const ch of list) {
    if (ch === "'") quoted = !quoted;
    if (!quoted && ch === "(") depth++;
    if (!quoted && ch === ")") depth--;
    if (!quoted && depth === 0 && ch === ",") {
      parts.push(current);
      current = "";
    } else current += ch;
  }
  parts.push(current);
  return parts;
}

/** Remove request_id from an error body so two refusals can be compared. */
export function withoutRequestId(body: any) {
  const { request_id: _drop, ...error } = body?.error ?? {};
  return { ...body, error };
}
