import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, expect } from "vitest";
import { disposablePool } from "../../../scripts/local-target.js";
import {
  disableLocalGemini,
  enableLocalGemini,
} from "../../../scripts/local-gemini-pricing.js";
import { createPool, transaction } from "../../../src/database/client.js";
import {
  admitJob,
  type AdmissionConfig,
} from "../../../src/modules/jobs/admission.js";
import {
  mockExecutionSettings,
  processMockGeneration,
  type MockOutcome,
  type MockProvider,
} from "../../../src/modules/jobs/mock-execution.js";
import type { OutputStore } from "../../../src/modules/jobs/mock-output.js";
import type { PurgeStore } from "../../../src/modules/jobs/verified-purge.js";
import type { InventoryStore } from "../../../src/modules/jobs/storage-inventory.js";
import { geminiModel } from "../../../src/modules/pricing/estimate.js";

export const RUNTIME_URL =
  "postgres://film_runtime:film_runtime@127.0.0.1:55433/film_local";

/** The owner pool builds fixtures and reads state; the runtime pool is what the code under test receives. */
export let owner: Pool;
export let runtime: Pool;
let adminId: string | undefined;

/** Opens both pools, checks the server version and makes sure the month's budget row exists. Closes both in afterAll. */
export function usePools() {
  beforeAll(async () => {
    owner = await disposablePool();
    expect(
      (await owner.query("SHOW server_version_num")).rows[0].server_version_num,
    ).toBe("170007");
    runtime = createPool(RUNTIME_URL);
    await ensureBudget();
    await parkLeftovers();
  });
  afterAll(async () => {
    await parkLeftovers();
    await runtime?.end();
    await owner?.end();
  });
}

/** Every job this file admitted. */
export const createdJobs = new Set<string>();

/**
 * Moves the worker suite's own leftover jobs (this file's, and those of any
 * earlier worker run, found through the "Worker test" org name) out of the way
 * of later global scans:
 * - ACCEPTED jobs leave the resend scan (dispatch_retry_after far ahead);
 *   expiry still closes them once their deadline passes.
 * - RECONCILING jobs with no live lease get a resolution deadline in the past,
 *   so recovery refunds them instead of output recovery revisiting them.
 */
export async function parkLeftovers() {
  if (!owner) return;
  const mine = `(id = ANY($1::uuid[]) OR org_id IN (SELECT id FROM organizations WHERE name='Worker test'))`;
  await owner.query(
    `UPDATE jobs SET dispatch_retry_after = now() + interval '3650 days'
     WHERE ${mine} AND status='ACCEPTED'
       AND (dispatch_retry_after IS NULL OR dispatch_retry_after < now() + interval '1 day')`,
    [[...createdJobs]],
  );
  await owner.query(
    `UPDATE jobs SET resolution_deadline = now() - interval '1 second'
     WHERE ${mine} AND status='RECONCILING' AND resolution_deadline > now()
       AND (lease_expires_at IS NULL OR lease_expires_at < now())`,
    [[...createdJobs]],
  );
}

export const admissionConfig: AdmissionConfig = {
  settings: {
    JOB_DISPATCH_DEADLINE_MINUTES: 30,
    MAX_RECONCILING_JOBS_PER_ORG: 2,
  },
  digests: { current: 1, keys: new Map([[1, randomBytes(32)]]) },
};

export const execSettings = () => mockExecutionSettings({});

// ---------------------------------------------------------------- accounts

async function insertAccount() {
  const orgId = randomUUID();
  const userId = randomUUID();
  await transaction(owner, async (db) => {
    await db.query(
      "INSERT INTO organizations(id,kind,name) VALUES ($1,'PERSONAL','Worker test')",
      [orgId],
    );
    await db.query(
      "INSERT INTO users(id,org_id,issuer,auth_sub) VALUES ($1,$2,'http://127.0.0.1:5001',$3)",
      [userId, orgId, "worker-" + userId],
    );
    await db.query(
      "INSERT INTO memberships(org_id,user_id,role) VALUES ($1,$2,'OWNER')",
      [orgId, userId],
    );
    await db.query("INSERT INTO credit_accounts(org_id) VALUES ($1)", [orgId]);
  });
  return { orgId, userId };
}

async function admin() {
  if (adminId) return adminId;
  const { userId } = await insertAccount();
  await owner.query("INSERT INTO platform_admins(user_id) VALUES ($1)", [
    userId,
  ]);
  adminId = userId;
  return userId;
}

export type Org = { orgId: string; userId: string };

/** A user, a personal org, an owner membership and a wallet, funded through record_manual_credit_grant. */
export async function makeOrg(credits = 10): Promise<Org> {
  const actor = await admin();
  const account = await insertAccount();
  if (credits > 0)
    await owner.query("SELECT record_manual_credit_grant($1,$2,$3,$4,$5,$6)", [
      account.orgId,
      actor,
      String(credits),
      "grant-" + randomUUID(),
      "Worker test grant",
      randomUUID(),
    ]);
  return account;
}

export async function makeProject(org: Org, status = "ACTIVE") {
  const id = randomUUID();
  await owner.query(
    "INSERT INTO projects(id,org_id,name,created_by) VALUES ($1,$2,$3,$4)",
    [id, org.orgId, "Project " + id, org.userId],
  );
  if (status !== "ACTIVE")
    await owner.query("UPDATE projects SET status=$2 WHERE id=$1", [
      id,
      status,
    ]);
  return id;
}

// ---------------------------------------------------------------- admission

async function admit(
  org: Org,
  model: string,
  voice: string,
  opts: { projectId?: string; text?: string; maxCredits?: string },
) {
  const key = "worker-" + randomUUID();
  const text = opts.text ?? "Worker test " + randomUUID().slice(0, 8);
  await transaction(runtime, async (db) => {
    await db.query("SELECT id FROM organizations WHERE id=$1 FOR UPDATE", [
      org.orgId,
    ]);
    await admitJob(
      db,
      { org: org.orgId, user: org.userId, key },
      {
        service: "tts",
        model,
        input: { text, voice_id: voice },
        max_authorized_credits: opts.maxCredits ?? "10",
        ...(opts.projectId ? { project_id: opts.projectId } : {}),
      },
      admissionConfig,
    );
  });
  const { rows } = await owner.query<{ id: string; reserved_credits: string }>(
    "SELECT id,reserved_credits::text FROM jobs WHERE org_id=$1 AND requested_by=$2 AND idempotency_key=$3",
    [org.orgId, org.userId, key],
  );
  expect(rows).toHaveLength(1);
  createdJobs.add(rows[0].id);
  return { jobId: rows[0].id, hold: Number(rows[0].reserved_credits) };
}

export function admitMock(
  org: Org,
  opts: { projectId?: string; text?: string; maxCredits?: string } = {},
) {
  return admit(org, "mock-tts-v1", "mock-narrator", opts);
}

export function admitGemini(
  org: Org,
  opts: { projectId?: string; text?: string; maxCredits?: string } = {},
) {
  return admit(org, geminiModel, "Kore", opts);
}

/**
 * The Gemini block. Call inside a describe marked serial. Records the gemini
 * provider row and the Gemini pricing rule, enables local Gemini, and restores
 * both afterwards.
 */
export function useGemini() {
  let providerRow:
    | { enabled: boolean; paused_reason: string | null; paused_at: Date | null }
    | undefined;
  let ruleEnabled: boolean | undefined;
  beforeAll(async () => {
    providerRow = (
      await owner.query(
        "SELECT enabled,paused_reason,paused_at FROM provider_controls WHERE provider='gemini'",
      )
    ).rows[0];
    ruleEnabled = (
      await owner.query(
        "SELECT enabled FROM pricing_rules WHERE provider='gemini' AND model=$1",
        [geminiModel],
      )
    ).rows[0]?.enabled;
    await enableLocalGemini(owner);
    await owner.query(
      "UPDATE provider_controls SET enabled=true,paused_reason=NULL,paused_at=NULL WHERE provider='gemini'",
    );
  });
  afterAll(async () => {
    if (ruleEnabled !== undefined)
      await owner.query(
        "UPDATE pricing_rules SET enabled=$2 WHERE provider='gemini' AND model=$1",
        [geminiModel, ruleEnabled],
      );
    if (providerRow)
      await owner.query(
        "UPDATE provider_controls SET enabled=$1,paused_reason=$2,paused_at=$3 WHERE provider='gemini'",
        [providerRow.enabled, providerRow.paused_reason, providerRow.paused_at],
      );
    else await disableLocalGemini(owner);
  });
}

// ---------------------------------------------------------------- clock

const movable = new Set([
  "dispatch_deadline",
  "dispatch_retry_after",
  "lease_expires_at",
  "resolution_deadline",
  "finished_at",
  "last_dispatch_at",
  "storage_cleared_at",
]);

async function shift(jobId: string, column: string, sql: string) {
  if (!movable.has(column)) throw new Error("not a clock column: " + column);
  try {
    await owner.query(`UPDATE jobs SET ${column} = ${sql} WHERE id=$1`, [
      jobId,
    ]);
  } catch {
    await transaction(owner, async (db) => {
      await db.query("SET LOCAL session_replication_role = replica");
      await db.query(`UPDATE jobs SET ${column} = ${sql} WHERE id=$1`, [jobId]);
    });
  }
}

/** Moves a job's clock column into the past: column = now() - interval. */
export function age(jobId: string, column: string, interval: string) {
  return shift(jobId, column, `now() - interval '${interval}'`);
}

/** Moves a job's clock column into the future: column = now() + interval. */
export function ahead(jobId: string, column: string, interval: string) {
  return shift(jobId, column, `now() + interval '${interval}'`);
}

/** Sets a job's clock column to an exact value (null allowed). */
export function setClock(jobId: string, column: string, value: Date | null) {
  if (!movable.has(column)) throw new Error("not a clock column: " + column);
  return (async () => {
    try {
      await owner.query(`UPDATE jobs SET ${column} = $2 WHERE id=$1`, [
        jobId,
        value,
      ]);
    } catch {
      await transaction(owner, async (db) => {
        await db.query("SET LOCAL session_replication_role = replica");
        await db.query(`UPDATE jobs SET ${column} = $2 WHERE id=$1`, [
          jobId,
          value,
        ]);
      });
    }
  })();
}

// ---------------------------------------------------------------- direct SQL

export async function claimDirect(jobId: string, lease = 180) {
  const { rows } = await runtime.query<{ attempt_id: string; token: string }>(
    "SELECT * FROM claim_mock_execution($1,$2)",
    [jobId, lease],
  );
  expect(rows).toHaveLength(1);
  return { attempt: rows[0].attempt_id, token: rows[0].token };
}

export async function submitDirect(
  jobId: string,
  attempt: string,
  token: string,
) {
  const { rows } = await runtime.query<{ snapshot: unknown }>(
    "SELECT begin_mock_submission($1,$2,$3) AS snapshot",
    [jobId, attempt, token],
  );
  return rows[0].snapshot as Record<string, unknown> | null;
}

// ---------------------------------------------------------------- owner reads

export type JobRow = {
  id: string;
  org_id: string;
  project_id: string | null;
  status: string;
  normalized_input: unknown;
  request_digest: string;
  reserved_credits: string;
  charged_credits: string | null;
  billing_details: Record<string, unknown>;
  current_attempt_id: string | null;
  execution_token: string | null;
  lease_expires_at: Date | null;
  last_dispatch_at: Date | null;
  dispatch_deadline: Date;
  resolution_deadline: Date | null;
  safe_error_code: string | null;
  internal_error_code: string | null;
  finished_at: Date | null;
  dispatch_retry_after: Date | null;
  storage_cleared_at: Date | null;
};

export async function job(id: string): Promise<JobRow> {
  const { rows } = await owner.query(
    `SELECT id,org_id,project_id,status,normalized_input,request_digest,reserved_credits::text,
       charged_credits::text,billing_details,current_attempt_id,execution_token,lease_expires_at,
       last_dispatch_at,dispatch_deadline,resolution_deadline,safe_error_code,internal_error_code,
       finished_at,dispatch_retry_after,storage_cleared_at
     FROM jobs WHERE id=$1`,
    [id],
  );
  return rows[0];
}

export type AttemptRow = {
  id: string;
  job_id: string;
  phase: string;
  result_s3_key: string | null;
  manifest_s3_key: string | null;
  usage: Record<string, unknown> | null;
  estimated_cost_micro_usd: string | null;
  actual_cost_micro_usd: string | null;
  cost_status: string;
  budget_month: string | null;
  exposure_micro_usd: string;
  failure_code: string | null;
  submitted_at: Date | null;
  finished_at: Date | null;
};

export async function attempt(id: string): Promise<AttemptRow> {
  const { rows } = await owner.query(
    `SELECT id,job_id,phase,result_s3_key,manifest_s3_key,usage,estimated_cost_micro_usd::text,
       actual_cost_micro_usd::text,cost_status,to_char(budget_month,'YYYY-MM-DD') AS budget_month,
       exposure_micro_usd::text,failure_code,submitted_at,finished_at
     FROM job_attempts WHERE id=$1`,
    [id],
  );
  return rows[0];
}

export async function attemptsOf(jobId: string): Promise<AttemptRow[]> {
  const { rows } = await owner.query(
    "SELECT id FROM job_attempts WHERE job_id=$1 ORDER BY created_at",
    [jobId],
  );
  return Promise.all(rows.map((r: { id: string }) => attempt(r.id)));
}

export async function wallet(orgId: string) {
  const { rows } = await owner.query<{ available: string; reserved: string }>(
    "SELECT available::text,reserved::text FROM credit_accounts WHERE org_id=$1",
    [orgId],
  );
  return rows[0];
}

export async function reservation(jobId: string) {
  const { rows } = await owner.query<{
    authorized_amount: string;
    settled_amount: string | null;
    status: string;
  }>(
    "SELECT authorized_amount::text,settled_amount::text,status FROM credit_reservations WHERE job_id=$1",
    [jobId],
  );
  return rows[0];
}

export type LedgerRow = {
  id: string;
  kind: string;
  available_delta: string;
  reserved_delta: string;
  operation_key: string;
  actor_type: string;
  reason_code: string | null;
};

export async function ledger(jobId: string): Promise<LedgerRow[]> {
  const { rows } = await owner.query(
    `SELECT id::text,kind,available_delta::text,reserved_delta::text,operation_key,actor_type,reason_code
     FROM credit_ledger WHERE job_id=$1 ORDER BY credit_ledger.id`,
    [jobId],
  );
  return rows;
}

export async function audits(action: string, targetId: string | null) {
  const { rows } = await owner.query<{
    id: string;
    action: string;
    target_type: string;
    target_id: string | null;
    reason: string | null;
    details: Record<string, unknown>;
  }>(
    `SELECT id::text,action,target_type,target_id,reason,details FROM admin_audit
     WHERE action=$1 AND target_id IS NOT DISTINCT FROM $2 ORDER BY admin_audit.id`,
    [action, targetId],
  );
  return rows;
}

export async function provider(name: string) {
  const { rows } = await owner.query<{
    provider: string;
    enabled: boolean;
    paused_reason: string | null;
    paused_at: Date | null;
  }>(
    "SELECT provider,enabled,paused_reason,paused_at FROM provider_controls WHERE provider=$1",
    [name],
  );
  return rows[0];
}

export type BudgetRow = {
  month: string;
  limit_micro_usd: string;
  committed_micro_usd: string;
  reserved_micro_usd: string;
};

export async function budget(): Promise<BudgetRow> {
  const { rows } = await owner.query(
    `SELECT to_char(month,'YYYY-MM-DD') AS month,limit_micro_usd::text,committed_micro_usd::text,
       reserved_micro_usd::text FROM platform_budgets
     WHERE month = date_trunc('month', now() at time zone 'utc')::date`,
  );
  return rows[0];
}

export async function dbNow(): Promise<Date> {
  return (await owner.query("SELECT now() AS now")).rows[0].now;
}

/** Inserts the current UTC month's budget row if it is missing. Never lowers a limit or writes counters. */
export async function ensureBudget() {
  await owner.query(
    `INSERT INTO platform_budgets(month,limit_micro_usd)
     VALUES (date_trunc('month', now() at time zone 'utc')::date, 1000000000000000)
     ON CONFLICT DO NOTHING`,
  );
}

// ---------------------------------------------------------------- shared rows (serial)

export async function withProvider<T>(
  name: string,
  enabled: boolean,
  fn: () => Promise<T>,
): Promise<T> {
  const before = await provider(name);
  try {
    await owner.query(
      `UPDATE provider_controls SET enabled=$2,
         paused_reason=CASE WHEN $2 THEN NULL ELSE 'TEST_PAUSE' END,
         paused_at=CASE WHEN $2 THEN NULL ELSE now() END
       WHERE provider=$1`,
      [name, enabled],
    );
    return await fn();
  } finally {
    await owner.query(
      "UPDATE provider_controls SET enabled=$2,paused_reason=$3,paused_at=$4 WHERE provider=$1",
      [name, before.enabled, before.paused_reason, before.paused_at],
    );
  }
}

export async function withBudgetLimit<T>(
  limit: bigint | string,
  fn: () => Promise<T>,
): Promise<T> {
  const before = await budget();
  try {
    await owner.query(
      `UPDATE platform_budgets SET limit_micro_usd=$1
       WHERE month = date_trunc('month', now() at time zone 'utc')::date`,
      [String(limit)],
    );
    return await fn();
  } finally {
    await owner.query(
      `UPDATE platform_budgets SET limit_micro_usd=$1
       WHERE month = date_trunc('month', now() at time zone 'utc')::date`,
      [before.limit_micro_usd],
    );
  }
}

// ---------------------------------------------------------------- barriers and fakes

export type Gate = {
  entered: Promise<void>;
  release: Promise<void>;
  enter(): void;
  open(): void;
};

/** Two plain promises: `entered` is resolved by the code that waits, `release` by the test through open(). */
export function gate(): Gate {
  let enter!: () => void;
  let open!: () => void;
  const entered = new Promise<void>((resolve) => (enter = resolve));
  const release = new Promise<void>((resolve) => (open = resolve));
  return { entered, release, enter, open };
}

export type Scripted = MockProvider & { snapshots: unknown[] };

/** A provider that records every snapshot and answers `outcome`, after the gate if one is given. */
export function scripted(
  outcome: MockOutcome | (() => Promise<MockOutcome>),
  g?: Gate,
): Scripted {
  const snapshots: unknown[] = [];
  const fn = (async (snapshot: unknown) => {
    snapshots.push(snapshot);
    if (g) {
      g.enter();
      await g.release;
    }
    return typeof outcome === "function" ? outcome() : outcome;
  }) as Scripted;
  fn.snapshots = snapshots;
  return fn;
}

/** A provider that wraps another one and records every snapshot. */
export function recording(inner: MockProvider, g?: Gate): Scripted {
  const snapshots: unknown[] = [];
  const fn = (async (snapshot: unknown) => {
    snapshots.push(snapshot);
    if (g) {
      g.enter();
      await g.release;
    }
    return inner(snapshot);
  }) as Scripted;
  fn.snapshots = snapshots;
  return fn;
}

type StoredObject = { bytes: Buffer; contentType: string; modified: Date };
type Method = "put" | "read" | "verifyUnversioned" | "list" | "remove" | "page";
type Hook = (fallthrough: () => Promise<unknown>) => Promise<unknown>;

export type MemStore = OutputStore &
  PurgeStore &
  InventoryStore & {
    objects: Map<string, StoredObject>;
    calls: Record<Method, string[]>;
    pageCalls: { next: string | undefined; limit: number }[];
    /** Adds an object directly, outside the call log. */
    seed(
      key: string,
      bytes: Buffer,
      opts?: { contentType?: string; modified?: Date },
    ): void;
    fail(method: Method, key: string, error?: Error): void;
    gate(method: Method, key: string, g: Gate): void;
    /** Replaces the behaviour of one method for one key until cleared. */
    hook(method: Method, key: string, h: Hook | undefined): void;
  };

/** One in-memory object store implementing OutputStore, PurgeStore and InventoryStore. Puts are write-once. */
export function memStore(): MemStore {
  const objects = new Map<string, StoredObject>();
  const calls: Record<Method, string[]> = {
    put: [],
    read: [],
    verifyUnversioned: [],
    list: [],
    remove: [],
    page: [],
  };
  const pageCalls: { next: string | undefined; limit: number }[] = [];
  const failures = new Map<string, Error>();
  const gates = new Map<string, Gate>();
  const hooks = new Map<string, Hook>();

  async function around<T>(
    method: Method,
    key: string,
    body: () => Promise<T>,
  ): Promise<T> {
    calls[method].push(key);
    const id = method + ":" + key;
    const g = gates.get(id);
    if (g) {
      gates.delete(id);
      g.enter();
      await g.release;
    }
    const failure = failures.get(id);
    if (failure) throw failure;
    const h = hooks.get(id);
    if (h) return (await h(body)) as T;
    return body();
  }

  const store: MemStore = {
    objects,
    calls,
    pageCalls,
    seed(key, bytes, opts = {}) {
      objects.set(key, {
        bytes: Buffer.from(bytes),
        contentType: opts.contentType ?? "application/octet-stream",
        modified: opts.modified ?? new Date(),
      });
    },
    fail(method, key, error = new Error("store failure: " + method)) {
      failures.set(method + ":" + key, error);
    },
    gate(method, key, g) {
      gates.set(method + ":" + key, g);
    },
    hook(method, key, h) {
      if (h) hooks.set(method + ":" + key, h);
      else hooks.delete(method + ":" + key);
    },
    put(key, bytes, contentType) {
      return around("put", key, async () => {
        if (objects.has(key)) return;
        objects.set(key, {
          bytes: Buffer.from(bytes),
          contentType,
          modified: new Date(),
        });
      });
    },
    read(key, maxBytes) {
      return around("read", key, async () => {
        const found = objects.get(key);
        if (!found) return undefined;
        if (found.bytes.length > maxBytes)
          throw new Error("object larger than maxBytes");
        return Buffer.from(found.bytes);
      });
    },
    verifyUnversioned() {
      return around("verifyUnversioned", "*", async () => {});
    },
    list(prefix, limit) {
      return around("list", prefix, async () =>
        [...objects.keys()]
          .filter((key) => key.startsWith(prefix))
          .sort()
          .slice(0, limit)
          .map((key) => ({
            key,
            bytes: objects.get(key)!.bytes.length,
            modified: objects.get(key)!.modified,
          })),
      );
    },
    remove(key) {
      return around("remove", key, async () => {
        objects.delete(key);
      });
    },
    page(next, limit) {
      pageCalls.push({ next, limit });
      return around("page", "*", async () => {
        const keys = [...objects.keys()]
          .sort()
          .filter((key) => next === undefined || key > next);
        const taken = keys.slice(0, limit);
        return {
          objects: taken.map((key) => ({
            key,
            bytes: objects.get(key)!.bytes.length,
            modified: objects.get(key)!.modified,
          })),
          next: keys.length > limit ? taken[taken.length - 1] : undefined,
        };
      });
    },
  };
  return store;
}

/** Calls a global scan until done() holds, at most 10 times, and returns every result. */
export async function drain<T>(
  run: () => Promise<T>,
  done: () => Promise<boolean> | boolean,
): Promise<T[]> {
  const results: T[] = [];
  for (let i = 0; i < 10; i++) {
    results.push(await run());
    if (await done()) break;
  }
  return results;
}

/** Resolves true if the promise settles within ms, false otherwise. Used only to show that something did not happen, or to bound a wait. */
export async function settlesWithin(p: Promise<unknown>, ms: number) {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), ms);
  });
  try {
    return await Promise.race([
      p.then(
        () => true,
        () => true,
      ),
      timeout,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------- generation helpers

export const spy = <A extends unknown[]>() => {
  const calls: A[] = [];
  const fn = async (...args: A) => {
    calls.push(args);
  };
  return Object.assign(fn, { calls });
};

/** Runs processMockGeneration with the given provider so a confirmed job is left RECONCILING. */
export async function toReconciling(jobId: string, p: MockProvider) {
  const publish = spy<[string, string, Buffer?]>();
  const answer = await processMockGeneration(
    runtime,
    jobId,
    p,
    execSettings(),
    publish,
    () => {},
  );
  const j = await job(jobId);
  return { answer, attemptId: j.current_attempt_id!, publish };
}

export function outputKeys(orgId: string, jobId: string, attemptId: string) {
  const base = `org/${orgId}/jobs/${jobId}/attempts/${attemptId}/`;
  return {
    prefix: `org/${orgId}/jobs/${jobId}/attempts/`,
    wav: base + "original.wav",
    manifest: base + "manifest.json",
  };
}

export function near(actual: Date | null, expected: Date, ms = 5000) {
  expect(actual).not.toBeNull();
  expect(Math.abs(actual!.getTime() - expected.getTime())).toBeLessThanOrEqual(
    ms,
  );
}

/**
 * "Refunded": the job is FAILED with finished_at and GENERATION_FAILED, the
 * reservation is RELEASED, the wallet is back to `credits` / 0, and there is
 * exactly one RELEASE row (H, -H, release:<job>, SYSTEM).
 * `internal` checks internal_error_code, `reason` checks the ledger reason_code,
 * `cleared` checks that retry, token and lease are null.
 */
export async function expectRefunded(
  org: Org,
  jobId: string,
  hold: number,
  opts: {
    internal?: string;
    reason?: string;
    cleared?: boolean;
    credits?: number;
  } = {},
) {
  const j = await job(jobId);
  expect(j.status).toBe("FAILED");
  expect(j.finished_at).not.toBeNull();
  expect(j.safe_error_code).toBe("GENERATION_FAILED");
  if (opts.internal) expect(j.internal_error_code).toBe(opts.internal);
  if (opts.cleared) {
    expect(j.dispatch_retry_after).toBeNull();
    expect(j.execution_token).toBeNull();
    expect(j.lease_expires_at).toBeNull();
  }
  expect((await reservation(jobId)).status).toBe("RELEASED");
  expect(await wallet(org.orgId)).toEqual({
    available: String(opts.credits ?? 10),
    reserved: "0",
  });
  const releases = (await ledger(jobId)).filter((r) => r.kind === "RELEASE");
  expect(releases).toHaveLength(1);
  expect(releases[0]).toMatchObject({
    available_delta: String(hold),
    reserved_delta: String(-hold),
    operation_key: "release:" + jobId,
    actor_type: "SYSTEM",
    ...(opts.reason ? { reason_code: opts.reason } : {}),
  });
}

/** The job is still ACCEPTED with its hold: reservation RESERVED, wallet credits-H / H, no RELEASE row. */
export async function expectHeld(
  org: Org,
  jobId: string,
  hold: number,
  credits = 10,
) {
  expect((await job(jobId)).status).toBe("ACCEPTED");
  expect((await reservation(jobId)).status).toBe("RESERVED");
  expect(await wallet(org.orgId)).toEqual({
    available: String(credits - hold),
    reserved: String(hold),
  });
  expect((await ledger(jobId)).filter((r) => r.kind === "RELEASE")).toEqual([]);
}

// ---------------------------------------------------------------- output and settlement

export const sha256 = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");

const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;

/** The task map's price formula applied to the job's snapshot, capped at the hold. */
export async function expectedCharge(
  jobId: string,
  usage: { U: string | number; D: string | number },
) {
  const j = await job(jobId);
  const b = j.billing_details as {
    credits_per_unit: string;
    estimation_policy: {
      input_credits_per_thousand: string;
      fixed_fee_credits: string;
    };
  };
  const price =
    ceilDiv(
      BigInt(usage.U) * BigInt(b.estimation_policy.input_credits_per_thousand),
      1000n,
    ) +
    ceilDiv(BigInt(usage.D) * BigInt(b.credits_per_unit), 60000n) +
    BigInt(b.estimation_policy.fixed_fee_credits);
  const hold = BigInt(j.reserved_credits);
  return Number(price < hold ? price : hold);
}

export type AssetRow = {
  id: string;
  org_id: string;
  job_id: string;
  attempt_id: string;
  project_id: string | null;
  media_type: string;
  s3_key: string | null;
  title: string | null;
  mime_type: string | null;
  bytes: string | null;
  checksum_sha256: string | null;
  deletion_status: string;
  deletion_requested_at: Date | null;
  purge_after: Date | null;
  trashed_by_project: string | null;
  deleted_at: Date | null;
  details: Record<string, unknown>;
};

export async function assetsOf(jobId: string): Promise<AssetRow[]> {
  const { rows } = await owner.query(
    `SELECT id,org_id,job_id,attempt_id,project_id,media_type,s3_key,title,mime_type,bytes::text,
       checksum_sha256,deletion_status,deletion_requested_at,purge_after,trashed_by_project,deleted_at,details
     FROM assets WHERE job_id=$1 ORDER BY created_at`,
    [jobId],
  );
  return rows;
}

export async function asset(id: string): Promise<AssetRow> {
  const { rows } = await owner.query(
    `SELECT id,org_id,job_id,attempt_id,project_id,media_type,s3_key,title,mime_type,bytes::text,
       checksum_sha256,deletion_status,deletion_requested_at,purge_after,trashed_by_project,deleted_at,details
     FROM assets WHERE id=$1`,
    [id],
  );
  return rows[0];
}
