import { randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import type { Pool, PoolClient } from "pg";
import { expect, vi } from "vitest";
import { disposablePool } from "../../../scripts/local-target.js";
import { createApp } from "../../../src/app.js";
import { createPool } from "../../../src/database/client.js";
import type { Phase2Dependencies } from "../../../src/phase2/api.js";

export const RUNTIME_URL =
  "postgres://film_runtime:film_runtime@127.0.0.1:55433/film_local";
export const ISSUER = "http://127.0.0.1:5001";
export const CLIENT = "film-local";
export const SCOPE = "film-assets/access";

export type Queryable = Pool | PoolClient;

/** Owner connection (role film_local); refuses to run without the disposable marker. */
export function ownerPool() {
  return disposablePool();
}

/** Runtime connection (role film_runtime); the pool the code under test receives. */
export function runtimePool() {
  return createPool(RUNTIME_URL);
}

export function claimsFor(sub: string, over: Record<string, unknown> = {}) {
  return {
    iss: ISSUER,
    sub,
    client_id: CLIENT,
    token_use: "access",
    scope: SCOPE,
    ...over,
  };
}

export const hex8 = () => randomUUID().replaceAll("-", "").slice(0, 8);

// ---------------------------------------------------------------------------
// In-process app server
// ---------------------------------------------------------------------------

export type CallResult = {
  status: number;
  headers: Headers;
  // Parsed JSON of any shape; tests assert on its fields.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
  text: string;
};
export type CallOptions = {
  body?: unknown;
  rawBody?: string;
  headers?: Record<string, string>;
};
export type Served = {
  call: (
    method: string,
    path: string,
    options?: CallOptions,
  ) => Promise<CallResult>;
  close: () => Promise<void>;
  logSpy: ReturnType<typeof vi.fn>;
};

const openServers = new Set<http.Server>();

/**
 * Starts createApp on an ephemeral port. `claims` is either a subject (valid
 * claims are built for it) or a function returning whatever the claims reader
 * should return.
 */
export async function serveApp(
  pool: Pool | undefined,
  claims: string | (() => unknown),
  deps: Partial<Phase2Dependencies> = {},
  logSpy: ReturnType<typeof vi.fn> = vi.fn(),
): Promise<Served> {
  const currentClaims =
    typeof claims === "string" ? () => claimsFor(claims) : claims;
  const app = createApp(logSpy as (entry: object) => void, {
    pool,
    issuer: ISSUER,
    clientId: CLIENT,
    scope: SCOPE,
    currentClaims,
    ...deps,
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve()),
  );
  openServers.add(server);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const close = () =>
    new Promise<void>((resolve) => {
      if (!openServers.delete(server)) return resolve();
      server.closeAllConnections();
      server.close(() => resolve());
    });
  async function call(method: string, path: string, options: CallOptions = {}) {
    const headers: Record<string, string> = { ...(options.headers ?? {}) };
    let body: string | undefined;
    if (options.rawBody !== undefined) body = options.rawBody;
    else if (options.body !== undefined) {
      body = JSON.stringify(options.body);
      headers["content-type"] ??= "application/json";
    }
    const res = await fetch(base + path, { method, headers, body });
    const text = await res.text();
    let parsed: CallResult["body"] = undefined;
    if (text.length > 0) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text;
      }
    }
    return { status: res.status, headers: res.headers, body: parsed, text };
  }
  return { call, close, logSpy };
}

export async function closeServers() {
  await Promise.all(
    [...openServers].map(
      (server) =>
        new Promise<void>((resolve) => {
          openServers.delete(server);
          server.closeAllConnections();
          server.close(() => resolve());
        }),
    ),
  );
}

/** The error envelope: code, message and request_id, the last equal to X-Request-Id. */
export function envelope(res: CallResult) {
  expect(res.body).toBeTypeOf("object");
  const error = res.body.error;
  expect(error).toBeTypeOf("object");
  expect(typeof error.code).toBe("string");
  expect(typeof error.message).toBe("string");
  expect(typeof error.request_id).toBe("string");
  expect(error.request_id).toBe(res.headers.get("x-request-id"));
}

// ---------------------------------------------------------------------------
// Barriers and locks
// ---------------------------------------------------------------------------

export function barrier<T = void>() {
  let open!: (value: T) => void;
  const promise = new Promise<T>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

/** Resolves "pending" if `promise` has not settled after `ms` (bounded wait, at most 300 ms). */
export async function stillPending(promise: Promise<unknown>, ms = 300) {
  const marker = Symbol("pending");
  const result = await Promise.race([
    promise.then(
      () => "settled",
      () => "settled",
    ),
    new Promise((resolve) => setTimeout(() => resolve(marker), ms)),
  ]);
  return result === marker;
}

/** Rejects if `promise` does not settle within `ms`. */
export async function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`did not settle within ${ms} ms`)),
          ms,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export type HeldLock = {
  client: PoolClient;
  commit: () => Promise<void>;
  rollback: () => Promise<void>;
};

/** An owner client that sends BEGIN, runs the statement and keeps the transaction open. */
export async function heldLock(
  owner: Pool,
  sql: string,
  params: unknown[] = [],
): Promise<HeldLock> {
  const client = await owner.connect();
  let done = false;
  const finish = async (command: string) => {
    if (done) return;
    done = true;
    try {
      await client.query(command);
    } finally {
      client.release();
    }
  };
  try {
    await client.query("BEGIN");
    await client.query(sql, params);
  } catch (error) {
    await finish("ROLLBACK");
    throw error;
  }
  return {
    client,
    commit: () => finish("COMMIT"),
    rollback: () => finish("ROLLBACK"),
  };
}

export const orgLock = (owner: Pool, org: string) =>
  heldLock(owner, "select 1 from organizations where id = $1 for update", [
    org,
  ]);

// ---------------------------------------------------------------------------
// Accounts and orgs
// ---------------------------------------------------------------------------

export type Tenant = { org: string; user: string; sub: string };

/**
 * One owner transaction: PERSONAL org, user, OWNER membership, wallet. It must
 * be one transaction because users_home_membership_fk is checked at commit.
 */
export async function tenant(
  owner: Pool,
  {
    available = 0n,
    active = true,
    issuer = ISSUER,
  }: { available?: bigint; active?: boolean; issuer?: string } = {},
): Promise<Tenant> {
  const org = randomUUID();
  const user = randomUUID();
  const sub = "it-" + randomUUID();
  const client = await owner.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "insert into organizations (id, kind, name) values ($1, 'PERSONAL', $2)",
      [org, "it-" + hex8()],
    );
    await client.query(
      "insert into users (id, org_id, issuer, auth_sub, is_active) values ($1, $2, $3, $4, $5)",
      [user, org, issuer, sub, active],
    );
    await client.query(
      "insert into memberships (org_id, user_id, role) values ($1, $2, 'OWNER')",
      [org, user],
    );
    await client.query(
      "insert into credit_accounts (org_id, available, reserved) values ($1, $2, 0)",
      [org, available.toString()],
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
  return { org, user, sub };
}

/** tenant() plus an active platform_admins row for its user. */
export async function admin(owner: Pool): Promise<Tenant> {
  const t = await tenant(owner);
  await owner.query("insert into platform_admins (user_id) values ($1)", [
    t.user,
  ]);
  return t;
}

/** An org of kind TEAM with an active OWNER membership for `user`. */
export async function teamOrg(owner: Pool, user: string) {
  const org = randomUUID();
  await owner.query(
    "insert into organizations (id, kind, name) values ($1, 'TEAM', $2)",
    [org, "it-team-" + hex8()],
  );
  await owner.query(
    "insert into memberships (org_id, user_id, role) values ($1, $2, 'OWNER')",
    [org, user],
  );
  return org;
}

export async function setWallet(
  owner: Queryable,
  org: string,
  available: bigint | string,
  reserved: bigint | string = 0n,
) {
  await owner.query(
    "update credit_accounts set available = $2, reserved = $3 where org_id = $1",
    [org, available.toString(), reserved.toString()],
  );
}

export async function wallet(owner: Queryable, org: string) {
  const row = (
    await owner.query<{ available: string; reserved: string }>(
      "select available::text, reserved::text from credit_accounts where org_id = $1",
      [org],
    )
  ).rows[0];
  return row ? `${row.available} / ${row.reserved}` : undefined;
}

export async function identityCount(
  owner: Queryable,
  sub: string,
  issuer = ISSUER,
) {
  return (
    await owner.query<{ n: number }>(
      "select count(*)::int as n from users where issuer = $1 and auth_sub = $2",
      [issuer, sub],
    )
  ).rows[0].n;
}

export async function dbNow(owner: Queryable): Promise<Date> {
  return (await owner.query<{ now: Date }>("select clock_timestamp() as now"))
    .rows[0].now;
}

export async function orphanOrgs(owner: Queryable, since: Date) {
  return (
    await owner.query<{ n: number }>(
      `select count(*)::int as n from organizations o
        where o.kind = 'PERSONAL' and o.created_at >= $1
          and not exists (select 1 from users u where u.org_id = o.id)`,
      [since],
    )
  ).rows[0].n;
}

export async function audit(owner: Queryable, targetId: string) {
  return (
    await owner.query(
      "select * from admin_audit where target_id = $1 order by id",
      [targetId],
    )
  ).rows;
}

// ---------------------------------------------------------------------------
// Projects, jobs and clips
// ---------------------------------------------------------------------------

export type ProjectStatus =
  | "ACTIVE"
  | "ARCHIVED"
  | "TRASHED"
  | "PURGE_PENDING"
  | "DELETED";

/**
 * Inserts an ACTIVE project with an explicit created_at, then walks it through
 * the allowed moves to the wanted status.
 */
export async function project(
  owner: Queryable,
  t: Tenant,
  {
    name = "it-proj-" + hex8(),
    status = "ACTIVE",
    createdAt,
    priorStatus = "ACTIVE",
  }: {
    name?: string;
    status?: ProjectStatus;
    createdAt?: Date;
    priorStatus?: "ACTIVE" | "ARCHIVED";
  } = {},
) {
  const id = randomUUID();
  await owner.query(
    `insert into projects (id, org_id, name, status, created_by, created_at)
     values ($1, $2, $3, 'ACTIVE', $4, coalesce($5::timestamptz, now()))`,
    [id, t.org, name, t.user, createdAt ?? null],
  );
  if (status === "ACTIVE") return id;
  if (status === "ARCHIVED" || priorStatus === "ARCHIVED")
    await owner.query("update projects set status = 'ARCHIVED' where id = $1", [
      id,
    ]);
  if (status === "ARCHIVED") return id;
  await owner.query(
    `update projects set status = 'TRASHED', prior_status = status,
       trashed_at = now(), purge_after = now() + interval '15 days' where id = $1`,
    [id],
  );
  if (status === "TRASHED") return id;
  await owner.query(
    "update projects set status = 'PURGE_PENDING' where id = $1",
    [id],
  );
  if (status === "PURGE_PENDING") return id;
  await owner.query(
    "update projects set status = 'DELETED', name = null, deleted_at = now() where id = $1",
    [id],
  );
  return id;
}

let mockVersionCache: { id: string; version: number } | undefined;

/** The seeded (tts, mock-tts-v1) rule and its effective version (read only). */
export async function mockRule(owner: Queryable) {
  if (mockVersionCache) return mockVersionCache;
  const row = (
    await owner.query<{ id: string; version: number }>(
      `select r.id, max(l.version)::int as version
         from pricing_rules r join pricing_rule_ledger l on l.pricing_rule_id = r.id
        where r.service = 'tts' and r.model = 'mock-tts-v1' and l.created_at <= now()
        group by r.id`,
    )
  ).rows[0];
  if (!row) throw new Error("seeded mock-tts-v1 pricing rule missing");
  mockVersionCache = row;
  return row;
}

export type JobStatus =
  | "ACCEPTED"
  | "PROCESSING"
  | "RECONCILING"
  | "COMPLETED"
  | "FAILED";

/** Owner inserts a job priced on the seeded mock-tts-v1 version, with the columns its status needs. */
export async function jobRow(
  owner: Queryable,
  t: Tenant,
  {
    project = null,
    status = "FAILED",
    createdAt,
    reserved = 4n,
    charged,
    normalizedInput = null,
    key = "it-" + randomUUID(),
  }: {
    project?: string | null;
    status?: JobStatus;
    createdAt?: Date;
    reserved?: bigint | number;
    charged?: bigint | number;
    normalizedInput?: unknown;
    key?: string;
  } = {},
) {
  const rule = await mockRule(owner);
  const id = randomUUID();
  await owner.query(
    `insert into jobs (id, org_id, project_id, requested_by, service, normalized_input,
        request_digest, digest_key_version, idempotency_key, pricing_rule_id, pricing_version,
        reserved_credits, charged_credits, max_authorized_credits, status,
        execution_token, lease_expires_at, dispatch_deadline, resolution_deadline,
        safe_error_code, finished_at, created_at)
     values ($1, $2, $3, $4, 'tts', $5, 'it-digest', 1, $6, $7, $8,
        $9, $10, $9, $11,
        case when $11 = 'PROCESSING' then gen_random_uuid() end,
        case when $11 = 'PROCESSING' then now() + interval '5 minutes' end,
        now() + interval '30 minutes',
        case when $11 = 'RECONCILING' then now() + interval '1 hour' end,
        case when $11 = 'FAILED' then 'GENERATION_FAILED' end,
        case when $11 in ('COMPLETED', 'FAILED') then now() end,
        coalesce($12::timestamptz, now()))`,
    [
      id,
      t.org,
      project,
      t.user,
      normalizedInput === null ? null : JSON.stringify(normalizedInput),
      key,
      rule.id,
      rule.version,
      reserved.toString(),
      status === "COMPLETED" ? (charged ?? reserved).toString() : null,
      status,
      createdAt ?? null,
    ],
  );
  return id;
}

export type DeletionStatus = "ACTIVE" | "TRASHED" | "PURGE_PENDING" | "DELETED";

/**
 * Owner inserts a COMPLETED job, one attempt and one asset (audio/wav,
 * 4320000 bytes, duration 90000 ms). Returns the asset id and its parts.
 */
export async function clip(
  owner: Queryable,
  t: Tenant,
  {
    project = null,
    deletion_status = "ACTIVE",
    media_type = "audio",
    createdAt,
    title = "Fixture 1",
    trashedByProject = null,
    keyFor,
    details,
  }: {
    project?: string | null;
    deletion_status?: DeletionStatus;
    media_type?: "audio" | "voice";
    createdAt?: Date;
    title?: string | null;
    trashedByProject?: string | null;
    keyFor?: (parts: { org: string; job: string; attempt: string }) => string;
    details?: Record<string, unknown>;
  } = {},
) {
  const job = await jobRow(owner, t, {
    project,
    status: "COMPLETED",
    reserved: 4n,
    charged: 3n,
    createdAt,
  });
  const attempt = randomUUID();
  await owner.query("insert into job_attempts (id, job_id) values ($1, $2)", [
    attempt,
    job,
  ]);
  const id = randomUUID();
  const key = keyFor
    ? keyFor({ org: t.org, job, attempt })
    : `org/${t.org}/jobs/${job}/attempts/${attempt}/${media_type === "voice" ? "sample.wav" : "original.wav"}`;
  const assetDetails =
    details ??
    (media_type === "voice"
      ? {
          duration_ms: 90000,
          provider_voice_id: "it-voice-" + randomUUID(),
          name: "It voice",
        }
      : { duration_ms: 90000 });
  await owner.query(
    `insert into assets (id, org_id, job_id, attempt_id, project_id, media_type, s3_key, title,
        mime_type, bytes, checksum_sha256, details, deletion_status,
        deletion_requested_at, purge_after, trashed_by_project, deleted_at, created_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, 'audio/wav', 4320000, $9, $10, $11,
        case when $11 <> 'ACTIVE' then now() end,
        case when $11 <> 'ACTIVE' then now() + interval '15 days' end,
        $12,
        case when $11 = 'DELETED' then now() end,
        coalesce($13::timestamptz, now()))`,
    [
      id,
      t.org,
      job,
      attempt,
      project,
      media_type,
      key,
      title,
      "it-checksum-" + id,
      JSON.stringify(assetDetails),
      deletion_status,
      trashedByProject,
      createdAt ?? null,
    ],
  );
  return { id, job, attempt, key };
}

export async function projectRow(owner: Queryable, id: string) {
  return (
    await owner.query(
      "select status, prior_status, trashed_at, purge_after, name, created_by from projects where id = $1",
      [id],
    )
  ).rows[0];
}

export async function assetRow(owner: Queryable, id: string) {
  return (
    await owner.query(
      `select deletion_status, deletion_requested_at, purge_after, trashed_by_project, project_id,
              extract(epoch from (purge_after - deletion_requested_at))::float8 as trash_seconds
         from assets where id = $1`,
      [id],
    )
  ).rows[0];
}

/** Wallet, job rows, reservations and ledger rows of an org (and optionally one job). */
export async function money(owner: Queryable, org: string, job?: string) {
  const jobs = (
    await owner.query(
      "select * from jobs where org_id = $1 and ($2::uuid is null or id = $2) order by created_at, id",
      [org, job ?? null],
    )
  ).rows;
  const reservations = (
    await owner.query(
      `select job_id, org_id, authorized_amount::text, settled_amount::text, status
         from credit_reservations where org_id = $1 and ($2::uuid is null or job_id = $2)`,
      [org, job ?? null],
    )
  ).rows;
  const ledger = (
    await owner.query(
      `select id::text, org_id, job_id, kind, available_delta::text, reserved_delta::text,
              operation_key, actor_type, actor_user_id, reason_code
         from credit_ledger where org_id = $1 and ($2::uuid is null or job_id = $2) order by id`,
      [org, job ?? null],
    )
  ).rows;
  return { wallet: await wallet(owner, org), jobs, reservations, ledger };
}

/** The org's wallet and the counts of its jobs, reservations and ledger rows. */
export async function writes(owner: Queryable, org: string) {
  return (
    await owner.query(
      `select a.available::text, a.reserved::text,
              (select count(*)::int from jobs where org_id = $1) as jobs,
              (select count(*)::int from credit_reservations where org_id = $1) as reservations,
              (select count(*)::int from credit_ledger where org_id = $1) as ledger
         from credit_accounts a where a.org_id = $1`,
      [org],
    )
  ).rows[0];
}

// ---------------------------------------------------------------------------
// Pricing
// ---------------------------------------------------------------------------

/** The policy keys of scripts/local-pricing.ts, with its values. */
export const MOCK_POLICY = {
  schema_version: 1,
  voices: ["mock-narrator"],
  max_input_bytes: 4096,
  max_output_ms: 120000,
  input_credits_per_thousand: "3",
  input_micro_usd_per_thousand: "7",
  fixed_fee_credits: "0",
  fixed_fee_micro_usd: "2",
  reservation_buffer_bps: 2500,
};

export type RuleVersion = {
  /** created_at = now() + offsetSeconds (database clock). */
  offsetSeconds?: number;
  credits_per_unit?: number;
  output_ms_per_input_token?: number;
  provider_cost_micro_usd_per_unit?: number;
  policy?: Record<string, unknown>;
};

/** A new pricing_rules row with model it-<8 hex> and the given versions. Never deleted. */
export async function isolatedRule(
  owner: Queryable,
  {
    enabled = true,
    provider = "mock",
    versions = [{}],
  }: { enabled?: boolean; provider?: string; versions?: RuleVersion[] } = {},
) {
  const model = "it-" + hex8();
  const id = (
    await owner.query<{ id: string }>(
      `insert into pricing_rules (service, provider, model, billing_unit, enabled)
       values ('tts', $1, $2, 'PER_OUTPUT_MINUTE', $3) returning id`,
      [provider, model, enabled],
    )
  ).rows[0].id;
  let n = 0;
  for (const v of versions) {
    n += 1;
    await owner.query(
      `insert into pricing_rule_ledger (pricing_rule_id, version, credits_per_unit,
          output_ms_per_input_token, provider_cost_micro_usd_per_unit, estimation_policy, reason, created_at)
       values ($1, $2, $3, $4, $5, $6, 'Integration test rule', now() + make_interval(secs => $7))`,
      [
        id,
        n,
        v.credits_per_unit ?? 60,
        v.output_ms_per_input_token ?? 20,
        v.provider_cost_micro_usd_per_unit ?? 300,
        JSON.stringify(v.policy ?? MOCK_POLICY),
        v.offsetSeconds ?? -3600,
      ],
    );
  }
  return { id, model };
}

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

export const TEXT =
  "Welcome to the Demo Reel. Every clip here was made from one line of text.";

/** Function 8's V request: 73 bytes of text, 83 input units with the style. */
export function estimateRequestV() {
  return {
    service: "tts" as const,
    model: "mock-tts-v1",
    input: { text: TEXT, voice_id: "mock-narrator", style: "calm, warm" },
  };
}
