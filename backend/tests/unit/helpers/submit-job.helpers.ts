/* eslint-disable @typescript-eslint/no-explicit-any -- test fakes and spec-shaped fixtures */
/**
 * Fixtures for api/submit-job.test.ts (spec Function 9, Submit job).
 *
 * Route cases build the real app with createApp(log, deps): the claims reader
 * returns the claims of V of Read the caller, the database opener returns the
 * fake pool, the admission loader returns S, and the dispatcher is a spy.
 */
import { vi } from "vitest";
import { configure as serverlessExpress } from "@codegenie/serverless-express";
import { createApp } from "../../../src/app.js";
import type { AdmissionConfig } from "../../../src/modules/jobs/admission.js";
import {
  admissionSettings,
  requestDigest,
} from "../../../src/modules/jobs/replay.js";
import { createFakePool, type FakePool, type QueryCall } from "./fake-pool.js";
import {
  apiEvent,
  lambdaContext,
  parseResponse,
  type ApiResponse,
} from "./apigw.js";

// ---- Ids (spec Function 9 baseline) ----
export const USER = "10000000-0000-4000-8000-000000000002";
export const ORG = "20000000-0000-4000-8000-000000000002";
export const OTHER_USER = "10000000-0000-4000-8000-000000000003";
export const MEENA_ORG = "20000000-0000-4000-8000-000000000003";
export const P1 = "30000000-0000-4000-8000-000000000001";
export const P2 = "30000000-0000-4000-8000-000000000002";
export const JOB = "8d3f0000-0000-4000-8000-0000000041c7";
export const RULE = "40000000-0000-4000-8000-000000000001";
export const KEY = "gen-9c2f41";

export const TEXT =
  "Welcome to the Demo Reel. Every clip here was made from one line of text.";
export const STYLE = "calm, warm";

export const CLAIMS = {
  sub: "local-owner",
  token_use: "access",
  client_id: "film-local",
  scope: "film-assets/access",
  iss: "http://127.0.0.1:5001",
  exp: 1796817900,
};

export const PATH = `/v1/orgs/${ORG}/jobs`;

export const vBody = (change: Record<string, unknown> = {}) => ({
  service: "tts",
  model: "mock-tts-v1",
  project_id: P1,
  input: { text: TEXT, voice_id: "mock-narrator", style: STYLE },
  max_authorized_credits: "4",
  ...change,
});
export const vInput = (change: Record<string, unknown> = {}) =>
  vBody({
    input: { text: TEXT, voice_id: "mock-narrator", style: STYLE, ...change },
  });

export const B202 = {
  job_id: JOB,
  status: "ACCEPTED",
  settlement_status: "RESERVED",
  reserved_credits: "4",
};

// ---- Pricing fixtures (key names from backend/scripts/local-pricing.ts) ----
export const POLICY = {
  schema_version: 1,
  voices: ["mock-narrator"],
  max_input_bytes: 4_096,
  max_output_ms: 120_000,
  input_credits_per_thousand: "3",
  input_micro_usd_per_thousand: "7",
  fixed_fee_credits: "0",
  fixed_fee_micro_usd: "2",
  reservation_buffer_bps: 2_500,
};
export const PRICE1 = {
  id: RULE,
  model: "mock-tts-v1",
  version: 1,
  credits_per_unit: "60",
  output_ms_per_input_token: 20,
  provider_cost_micro_usd_per_unit: "300",
  estimation_policy: POLICY,
};
export const PRICE2 = { ...PRICE1, version: 2, credits_per_unit: "90" };

// ---- Secrets and settings ----
export const K1 = Buffer.from("test-digest-key-one-0000000000000", "utf8");
export const K2 = Buffer.from("test-digest-key-two-0000000000000", "utf8");
export const KEYRING1 = { current: 1, keys: new Map([[1, K1]]) };
export const KEYRING2 = {
  current: 2,
  keys: new Map([
    [1, K1],
    [2, K2],
  ]),
};
export const KEYRING3 = { current: 2, keys: new Map([[2, K2]]) };
export const ENV0: Record<string, string> = {};

export function settingsFor(
  env: Record<string, string> = ENV0,
  digests = KEYRING1,
): AdmissionConfig {
  return { settings: admissionSettings.parse(env), digests };
}
export const S = () => settingsFor();

// ---- Digests ----
export type DigestInput = {
  org?: string;
  user?: string;
  key?: string;
  project_id?: string | undefined;
  service?: string;
  model?: string;
  text?: string;
  voice_id?: string;
  style?: string | undefined;
  max_authorized_credits?: string;
};
/** requestDigest of D0 with the given changes ("undefined" removes project or style). */
export function digestOf(
  version: 1 | 2,
  change: DigestInput = {},
  // DIG1 is "requestDigest of D0 with version 1 (K1)", DIG2 "with version 2 (K2)".
  keys = version === 1 ? KEYRING1 : KEYRING2,
) {
  const d = {
    org: ORG,
    user: USER,
    key: KEY,
    project_id: P1 as string | undefined,
    service: "tts",
    model: "mock-tts-v1",
    text: TEXT,
    voice_id: "mock-narrator",
    style: STYLE as string | undefined,
    max_authorized_credits: "4",
    ...change,
  };
  return requestDigest(
    keys,
    version,
    { org: d.org, user: d.user, key: d.key },
    {
      ...(d.project_id === undefined ? {} : { project_id: d.project_id }),
      service: d.service as "tts",
      model: d.model,
      input: {
        text: d.text,
        voice_id: d.voice_id,
        ...(d.style === undefined ? {} : { style: d.style }),
      },
      max_authorized_credits: d.max_authorized_credits,
    },
  );
}

// ---- Statement recognition ----
export const sent = (call: QueryCall, value: unknown) => {
  const s = String(value);
  const inValues = (call.values ?? []).some(
    (v) =>
      v === value ||
      ((typeof v === "string" ||
        typeof v === "number" ||
        typeof v === "bigint") &&
        String(v) === s),
  );
  return inValues || call.text.includes(`'${s}'`);
};
const isSelect = (c: QueryCall) => /^\s*(select|with)\b/i.test(c.text);
const namesJobs = (c: QueryCall) => /\bjobs\b/i.test(c.text);

export const is = {
  begin: (c: QueryCall) => /^\s*begin\b/i.test(c.text),
  commit: (c: QueryCall) => /^\s*commit\b/i.test(c.text),
  rollback: (c: QueryCall) => /^\s*rollback\b/i.test(c.text),
  users: (c: QueryCall) => /\bfrom\s+users\b/i.test(c.text),
  orgLock: (c: QueryCall) =>
    /\borganizations\b/i.test(c.text) &&
    /for\s+update/i.test(c.text) &&
    !/memberships/i.test(c.text),
  membership: (c: QueryCall) => /\bmemberships\b/i.test(c.text),
  insertJob: (c: QueryCall) => /insert\s+into\s+jobs\b/i.test(c.text),
  provider: (c: QueryCall) => /lock_mock_provider/i.test(c.text),
  pricing: (c: QueryCall) => /pricing_rules|pricing_rule_ledger/i.test(c.text),
  reserve: (c: QueryCall) => /reserve_job_credits/i.test(c.text),
  claim: (c: QueryCall) => /claim_mock_dispatch/i.test(c.text),
  record: (c: QueryCall) => /record_mock_dispatch/i.test(c.text),
  project: (c: QueryCall) => /\bprojects\b/i.test(c.text) && isSelect(c),
  replay: (c: QueryCall) => isSelect(c) && namesJobs(c) && sent(c, KEY),
  reservation: (c: QueryCall) => /credit_reservations/i.test(c.text),
  count: (c: QueryCall) =>
    isSelect(c) &&
    namesJobs(c) &&
    !sent(c, KEY) &&
    !/insert\s+into/i.test(c.text),
};

export function label(c: QueryCall): string {
  if (is.begin(c)) return "BEGIN";
  if (is.commit(c)) return "COMMIT";
  if (is.rollback(c)) return "ROLLBACK";
  if (is.insertJob(c)) return "job insert";
  if (is.reserve(c)) return "reserve call";
  if (is.provider(c)) return "provider call";
  if (is.claim(c)) return "claim call";
  if (is.record(c)) return "record call";
  if (is.pricing(c)) return "pricing";
  if (is.orgLock(c)) return "org lock";
  if (is.membership(c)) return "membership";
  if (is.users(c)) return "user lookup";
  if (is.replay(c)) return "replay lookup";
  if (is.project(c)) return "project read";
  if (is.count(c)) return "count";
  return "other: " + c.text.slice(0, 40);
}

/** Map insert columns to the value sent: a parameter value, or {expr, params} for an expression. */
export function insertColumns(call: QueryCall): Record<string, any> {
  const m =
    /insert\s+into\s+jobs\s*\(([^)]*)\)\s*values\s*\(([\s\S]*)\)\s*returning/i.exec(
      call.text,
    );
  if (!m) throw new Error("job insert not parseable: " + call.text);
  const cols = m[1].split(",").map((s) => s.trim());
  const exprs: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of m[2]) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      exprs.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  exprs.push(cur.trim());
  const out: Record<string, any> = {};
  cols.forEach((col, i) => {
    const expr = exprs[i] ?? "";
    const single = /^\$(\d+)$/.exec(expr);
    if (single) out[col] = call.values?.[Number(single[1]) - 1];
    else
      out[col] = {
        expr,
        params: [...expr.matchAll(/\$(\d+)/g)].map(
          (p) => call.values?.[Number(p[1]) - 1],
        ),
      };
  });
  return out;
}
export const asJson = (v: unknown): any =>
  typeof v === "string" ? JSON.parse(v) : v;
export const digits = (v: unknown) => String(v);

// ---- Fake pool with the default answers ----
export type Defaults = {
  replay?: any[]; // rows of the replay lookup (default none); JROW for REPLAY
  /** Status the reservation read returns (default RESERVED); null means "no row". */
  reservation?: string | null;
  project?: any[];
  /** Spec: "count active 0 and reconciling 1" (numbers, as the spec writes them). */
  count?: { active: number; reconciling: number };
  provider?: any[];
  pricing?: any[];
  insert?: any[];
  reserve?: any[] | Error;
};
/**
 * JROW of the spec: { id: JOB, status: "ACCEPTED", reserved_credits: "4",
 * request_digest: DIG1, digest_key_version: 1 }, exactly as the spec writes it.
 * Setup: "Match the column names the code reads": seededPool renames id when the
 * statement sent to the fake selects it under another name (see renameId).
 * The reservation status is NOT part of JROW: it is answered by the reservation
 * read (see seededPool), as the spec's REPLAY definition says.
 */
export function jrow(change: Record<string, unknown> = {}) {
  return {
    id: JOB,
    status: "ACCEPTED",
    reserved_credits: "4",
    request_digest: digestOf(1),
    digest_key_version: 1,
    ...change,
  };
}

/**
 * Spec Setup: "Reservation read: names credit_reservations (if the code joins it
 * into the replay lookup, the joined status column stands in)". The name of that
 * joined column is taken from the statement text sent to the fake
 * (`<alias>.status AS <name>`), not assumed.
 */
function joinedStatusColumn(text: string): string | undefined {
  const alias = /credit_reservations\s+(?:as\s+)?(\w+)/i.exec(text)?.[1];
  if (!alias) return undefined;
  const named = new RegExp(`\\b${alias}\\.status\\s+as\\s+(\\w+)`, "i").exec(
    text,
  )?.[1];
  return named ?? "status";
}

/**
 * Spec Setup: "Match the column names the code reads." When the statement sent to
 * the fake selects or returns the id under an alias (`[x.]id AS <name>`), a real
 * database would answer with that column name only, so the fake row does the same.
 */
function renameId(text: string, row: Record<string, unknown>) {
  const alias = /(?:\b\w+\.|\b)id\s+as\s+(\w+)/i.exec(text)?.[1];
  if (!alias || alias === "id" || !("id" in row)) return row;
  const { id, ...rest } = row;
  return { [alias]: id, ...rest };
}

export function seededPool(d: Defaults = {}): FakePool {
  const fake = createFakePool();
  const reservation = d.reservation === undefined ? "RESERVED" : d.reservation;
  const replayRows = d.replay ?? [];
  fake
    .respond(is.users, [{ id: USER, org_id: ORG, is_active: true }])
    .respond(is.membership, [{ role: "OWNER" }])
    .respond(is.orgLock, [{ id: ORG, kind: "PERSONAL", is_active: true }])
    .respond(
      is.project,
      d.project ?? [{ id: P1, org_id: ORG, status: "ACTIVE" }],
    )
    .respond(is.count, [d.count ?? { active: 0, reconciling: 1 }])
    .respond(is.provider, d.provider ?? [{ enabled: true }])
    .respond(is.pricing, d.pricing ?? [PRICE1])
    // Spec: job insert { id: JOB } (renamed if the RETURNING clause aliases id).
    .respond(is.insertJob, (call) =>
      (d.insert ?? [{ id: JOB }]).map((r) => renameId(call.text, r)),
    )
    .respond(is.reserve, d.reserve ?? [{ reserved: true }])
    // A separate reservation read (one that is not the replay lookup).
    .respond(
      (c) => is.reservation(c) && !is.replay(c),
      reservation === null ? [] : [{ status: reservation }],
    )
    // The replay lookup; if it joins credit_reservations, the joined status stands in.
    .respond(is.replay, (call) => {
      const column = joinedStatusColumn(call.text);
      const rows = replayRows.map((row) => renameId(call.text, row));
      if (!column) return rows;
      return rows.map((row) => ({ ...row, [column]: reservation }));
    });
  return fake;
}

export type RouteOptions = {
  fake?: FakePool;
  admission?: AdmissionConfig | undefined;
  dispatch?: (pool: any, org: string, job: string) => Promise<void>;
  appFactory?: typeof createApp;
};

/** Build the app with the fake pool, the admission loader and a dispatcher. */
export function buildRoute(options: RouteOptions = {}) {
  const fake = options.fake ?? seededPool();
  const admission = "admission" in options ? options.admission : S();
  const dispatchSeen: { logLength: number; texts: string[] }[] = [];
  const DISPATCH = vi.fn(async (_pool: any, _org: string, _job: string) => {
    dispatchSeen.push({ logLength: fake.calls.length, texts: fake.texts() });
  });
  const app = (options.appFactory ?? createApp)(() => {}, {
    database: async () => fake.pool as any,
    issuer: CLAIMS.iss,
    clientId: CLAIMS.client_id,
    scope: CLAIMS.scope,
    currentClaims: () => CLAIMS,
    admission: async () => admission,
    dispatch: options.dispatch ?? DISPATCH,
  });
  const proxy = serverlessExpress({ app, respondWithErrors: false });
  const call = async (
    body: unknown = vBody(),
    headers: Record<string, string> | null = { "Idempotency-Key": KEY },
  ): Promise<ApiResponse> =>
    parseResponse(
      await (proxy as any)(
        apiEvent({
          method: "POST",
          path: PATH,
          headers: headers ?? {},
          body,
          claims: CLAIMS,
        }),
        lambdaContext,
      ),
    );
  return { fake, call, DISPATCH, dispatchSeen };
}

// ---- Log assertions ----
export const noTransaction = (fake: FakePool) =>
  !fake.calls.some(is.begin) && fake.pool.connect.mock.calls.length === 0;
export const rolledBack = (fake: FakePool) =>
  fake.calls.some(is.begin) &&
  fake.calls.some(is.rollback) &&
  !fake.calls.some(is.commit);
export const startsWithWrite = (fake: FakePool, from = 0) =>
  fake.calls.slice(from).filter((c) => /^\s*(insert|update)\b/i.test(c.text));
