// SFX and Music (phase 8) end to end against a fresh database: admission
// through services/audio-generation (admitAudio), then the Worker executor
// with the in-memory mock provider and an in-memory store; recovery and the
// worker's service routing. A throwaway database is migrated with the runtime
// grants and priced with scripts/sfx-music-pricing.sql. The runtime role runs
// the API and the Worker; the owner role only builds fixtures and moves clocks.
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import type { Pool } from "pg";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { grantLocalRuntime } from "../../scripts/local-runtime-grants.js";
import { disposablePool } from "../../scripts/local-target.js";
import { createPool, transaction } from "../../src/database/client.js";
import {
  costWithFee,
  type AudioProvider,
  type GenerateAudioOutcome,
} from "../../src/integrations/openrouter/audio.js";
import { mockAudioProvider } from "../../src/integrations/openrouter/audio-mock.js";
import { inspectPcmWav, pcmToWav } from "../../src/modules/audio/pcm-wav.js";
import { admissionSettings } from "../../src/modules/jobs/replay.js";
import { checkWorkspaceInvariants } from "../../src/modules/jobs/verified-purge.js";
import { admitAudio } from "../../src/services/audio-generation/admit.js";
import {
  audioOriginalKey,
  executeAudioJob,
} from "../../src/services/audio-generation/execute.js";
import {
  audioGenerationWorker,
  audioWorkerSettings,
} from "../../src/services/audio-generation/worker.js";
import { repairItemJobs } from "../../src/services/voice-design/dispatch.js";
import { memoryStore } from "../unit/helpers/dialogue-execution.helpers.js";

const database = "sfx_worker_test_" + randomBytes(8).toString("hex");
const settings = {
  leaseSeconds: 180,
  ceilingMicroUsd: 1_000_000n,
  callReserveMs: 125_000,
  costLookupDelaysMs: [0],
};
const config = {
  digests: { current: 1, keys: new Map([[1, randomBytes(32)]]) },
  settings: admissionSettings.parse({}),
};

let marker: Pool;
let owner: Pool;
let runtime: Pool;
let created = false;

beforeAll(async () => {
  marker = await disposablePool();
  await marker.query(`CREATE DATABASE "${database}" TEMPLATE template0`);
  created = true;
  owner = createPool(
    "postgres://film_local:film_local@127.0.0.1:55433/" + database,
  );
  await migrate(drizzle(owner), {
    migrationsFolder: fileURLToPath(new URL("../../drizzle/", import.meta.url)),
  });
  await grantLocalRuntime(owner);
  runtime = createPool(
    "postgres://film_runtime:film_runtime@127.0.0.1:55433/" + database,
  );
  const pricing = await readFile(
    fileURLToPath(
      new URL("../../scripts/sfx-music-pricing.sql", import.meta.url),
    ),
    "utf8",
  );
  await owner.query(pricing.replace(":'openrouter_budget_usd'", "'50'"));
  await owner.query(
    `INSERT INTO platform_budgets(month,limit_micro_usd)
     VALUES (date_trunc('month', clock_timestamp() AT TIME ZONE 'UTC')::date, 1000000000)`,
  );
}, 30_000);

afterAll(async () => {
  await runtime?.end();
  await owner?.end();
  try {
    if (created) await marker.query(`DROP DATABASE "${database}"`);
  } finally {
    await marker?.end();
  }
});

// ---- Fixtures -----------------------------------------------------------------

type Account = { org: string; user: string };

async function account(credits = 10_000n): Promise<Account> {
  const org = randomUUID();
  const user = randomUUID();
  await transaction(owner, async (db) => {
    await db.query(
      "INSERT INTO organizations(id,kind,name) VALUES ($1,'PERSONAL','SFX worker test')",
      [org],
    );
    await db.query(
      "INSERT INTO users(id,org_id,issuer,auth_sub) VALUES ($1,$2,'sfx-worker-test',$3)",
      [user, org, user],
    );
    await db.query(
      "INSERT INTO memberships(org_id,user_id,role) VALUES ($1,$2,'OWNER')",
      [org, user],
    );
    await db.query(
      "INSERT INTO credit_accounts(org_id,available) VALUES ($1,$2)",
      [org, credits],
    );
    await db.query(
      `INSERT INTO credit_ledger(org_id,kind,available_delta,reserved_delta,operation_key,
         actor_type,actor_user_id,reason_code)
       VALUES ($1,'GRANT',$2,0,$3,'ADMIN',$4,'TEST_GRANT')`,
      [org, credits, "grant:" + org, user],
    );
  });
  return { org, user };
}

async function admit(
  a: Account,
  service: "sfx" | "bgm",
  prompt = "Heavy wooden door slams shut",
  key: string = randomUUID(),
) {
  const identity = { org: a.org, user: a.user, key };
  const request = {
    service,
    prompt,
    // The 6-minute maximum at 2200 credits/min: a longer clip may cost this.
    max_authorized_credits: "13200",
  };
  return transaction(runtime, (db) =>
    admitAudio(db as never, identity, request, config),
  );
}

const execute = (
  job: string,
  provider: AudioProvider | undefined,
  store = memoryStore(),
  extra: { deadline?: number; log?: (event: object) => void } = {},
) =>
  executeAudioJob(runtime, job, {
    provider,
    store,
    settings,
    log: extra.log ?? (() => {}),
    ...(extra.deadline === undefined ? {} : { deadline: extra.deadline }),
  });

async function state(job: string) {
  const { rows } = await owner.query(
    `SELECT j.status, j.safe_error_code, j.charged_credits::text AS charged, j.reserved_credits::text AS reserved,
       c.state AS call, c.error_code, c.actual_micro_usd::text AS cost, c.provider_ref, c.usage,
       (SELECT reason_code FROM credit_ledger l WHERE l.job_id=j.id AND l.kind IN ('SETTLE','RELEASE')) AS reason
     FROM jobs j LEFT JOIN job_calls c ON c.job_id=j.id WHERE j.id=$1`,
    [job],
  );
  return rows[0];
}

async function asset(job: string) {
  const { rows } = await owner.query(
    `SELECT s3_key, title, mime_type, bytes::text, checksum_sha256, details
     FROM assets WHERE job_id=$1`,
    [job],
  );
  return rows[0];
}

async function expectConsistent() {
  const invariants = await checkWorkspaceInvariants(owner);
  expect(invariants.wallet_mismatches).toBe(0);
  expect(invariants.budget_mismatches).toBe(0);
}

const clip = (ms: number) => mockAudioProvider({ durationMs: () => ms });
const scripted = (outcome: GenerateAudioOutcome) =>
  mockAudioProvider({ outcome: () => outcome });

// ---- Tests --------------------------------------------------------------------

it("admits an SFX job at its 30 s hold and replays it by key", async () => {
  const a = await account();
  const first = await admit(a, "sfx", "Rain on a tin roof", "same-key");
  expect(first.response).toMatchObject({
    status: "ACCEPTED",
    settlement_status: "RESERVED",
    reserved_credits: "1100",
    service: "sfx",
  });
  const again = await admit(a, "sfx", "  Rain on a tin roof\r\n", "same-key");
  expect(again.newlyAccepted).toBe(false);
  expect(again.response.job_id).toBe(first.response.job_id);
  const { rows } = await owner.query(
    "SELECT normalized_input, billing_details FROM jobs WHERE id=$1",
    [first.response.job_id],
  );
  expect(rows[0].normalized_input).toEqual({ prompt: "Rain on a tin roof" });
  expect(rows[0].billing_details).toMatchObject({
    schema_version: 3,
    provider: "openrouter",
    model: "bytedance-seed/seed-audio-1-5",
    items: 1,
    item_exposure_micro_usd: "80000",
    max_output_ms: 30_000,
    provider_max_output_ms: 360_000,
  });
  await expect(
    admit(a, "sfx", "Something else", "same-key"),
  ).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
});

it("refuses a new job while the service is off, and without enough authorization", async () => {
  const a = await account();
  await expect(
    transaction(runtime, (db) =>
      admitAudio(
        db as never,
        { org: a.org, user: a.user, key: randomUUID() },
        {
          service: "bgm",
          prompt: "Calm piano",
          max_authorized_credits: "1650",
        },
        config,
        { acceptNew: false },
      ),
    ),
  ).rejects.toMatchObject({ status: 503, code: "SERVICE_DISABLED" });
  await expect(
    transaction(runtime, (db) =>
      admitAudio(
        db as never,
        { org: a.org, user: a.user, key: randomUUID() },
        {
          service: "bgm",
          prompt: "Calm piano",
          // Below the 6-minute maximum (13 200), though above the 1650 hold.
          max_authorized_credits: "13199",
        },
        config,
      ),
    ),
  ).rejects.toMatchObject({ status: 409 });
});

it("generates, stores and charges a 12.345 s sound effect", async () => {
  const a = await account();
  const { response } = await admit(a, "sfx");
  const provider = clip(12_345);
  const store = memoryStore();
  await expect(execute(response.job_id, provider, store)).resolves.toEqual({
    status: "completed",
  });
  const generate = provider.calls.find((call) => call.method === "generate");
  expect(generate).toEqual({
    method: "generate",
    request: {
      model: "bytedance-seed/seed-audio-1-5",
      prompt:
        "Heavy wooden door slams shut\n\nLength: about 30 seconds at most, no longer.",
    },
  });
  const s = await state(response.job_id);
  expect(s).toMatchObject({
    status: "COMPLETED",
    charged: "453",
    call: "SUCCEEDED",
    provider_ref: "mock-gen-1",
    cost: costWithFee(30_863 / 1e6).toString(),
    reason: "VERIFIED_WAV",
  });
  expect(s.usage).toMatchObject({
    cost_source: "openrouter",
    billed_duration_ms: 12_345,
    sent_ms: 12_345,
    kept_ms: 12_345,
    sample_rate_hz: 24_000,
    channels: 1,
  });
  const row = await asset(response.job_id);
  const { rows } = await owner.query(
    "SELECT current_attempt_id FROM jobs WHERE id=$1",
    [response.job_id],
  );
  const key = audioOriginalKey(
    a.org,
    response.job_id,
    rows[0].current_attempt_id,
  );
  const stored = store.objects.get(key)!;
  expect(inspectPcmWav(stored)).toMatchObject({
    sampleRate: 24_000,
    channels: 1,
    durationMs: 12_345,
  });
  expect(row).toMatchObject({
    s3_key: key,
    title: "Sound effect",
    mime_type: "audio/wav",
    bytes: String(stored.length),
    checksum_sha256: inspectPcmWav(stored).sha256,
  });
  expect(row.details).toMatchObject({
    duration_ms: 12_345,
    bits_per_sample: 16,
  });
  await expectConsistent();
});

async function overage(job: string) {
  const { rows } = await owner.query(
    `SELECT available_delta::text, reserved_delta::text, reason_code, actor_type
     FROM credit_ledger WHERE job_id=$1 AND kind='OVERAGE'`,
    [job],
  );
  return rows;
}

async function available(org: string) {
  const { rows } = await owner.query(
    "SELECT available::text, reserved::text FROM credit_accounts WHERE org_id=$1",
    [org],
  );
  return rows[0];
}

it("keeps a Music clip longer than its hold and charges the extra length", async () => {
  const a = await account();
  const { response } = await admit(a, "bgm", "Slow ambient pads");
  expect(response.reserved_credits).toBe("1650");
  const log = vi.fn();
  await expect(
    execute(response.job_id, clip(50_000), memoryStore(), { log }),
  ).resolves.toEqual({ status: "completed" });
  // ceil(50 000 ms x 2200 / 60 000) = 1834: the 1650 hold plus 184 extra.
  expect(await state(response.job_id)).toMatchObject({
    status: "COMPLETED",
    charged: "1834",
    reason: "VERIFIED_WAV",
  });
  expect((await asset(response.job_id)).details).toMatchObject({
    duration_ms: 50_000,
    frames: 1_200_000,
  });
  expect(await overage(response.job_id)).toEqual([
    {
      available_delta: "-184",
      reserved_delta: "0",
      reason_code: "LONGER_OUTPUT",
      actor_type: "SYSTEM",
    },
  ]);
  expect(await available(a.org)).toEqual({ available: "8166", reserved: "0" });
  expect(log).toHaveBeenCalledWith(
    expect.objectContaining({
      event: "audio_generation_clip_longer",
      sent_ms: 50_000,
      max_output_ms: 45_000,
    }),
  );
  await expectConsistent();
});

it("takes the extra below zero when the balance is short, then refuses new jobs", async () => {
  const a = await account(1650n);
  const { response } = await admit(a, "bgm", "Long orchestral swell");
  await expect(execute(response.job_id, clip(120_000))).resolves.toEqual({
    status: "completed",
  });
  // 120 s = 4400 credits: the 1650 hold settles and 2750 is taken from 0.
  expect(await state(response.job_id)).toMatchObject({ charged: "4400" });
  expect(await overage(response.job_id)).toMatchObject([
    { available_delta: "-2750" },
  ]);
  expect(await available(a.org)).toEqual({ available: "-2750", reserved: "0" });
  await expect(admit(a, "sfx")).rejects.toMatchObject({
    status: 409,
    code: "INSUFFICIENT_CREDITS",
  });
  await expectConsistent();
});

it("cuts only past the provider's 6 minutes and charges at most the authorization", async () => {
  const a = await account(20_000n);
  const { response } = await admit(a, "sfx", "Endless rain");
  await expect(execute(response.job_id, clip(361_000))).resolves.toEqual({
    status: "completed",
  });
  expect(await state(response.job_id)).toMatchObject({ charged: "13200" });
  expect((await asset(response.job_id)).details).toMatchObject({
    duration_ms: 360_000,
  });
  expect(await overage(response.job_id)).toMatchObject([
    { available_delta: "-12100" },
  ]);
  await expectConsistent();
});

it("shares the 3 active jobs of an account across services", async () => {
  const a = await account(20_000n);
  await admit(a, "sfx");
  await admit(a, "bgm");
  await admit(a, "sfx");
  await expect(admit(a, "bgm")).rejects.toMatchObject({
    status: 409,
    code: "ACTIVE_JOB_LIMIT",
    message:
      "You can run up to 3 generations at a time. Wait for one to finish, then try again.",
  });
});

it("lets no other write take a balance below zero", async () => {
  const a = await account(100n);
  await expect(
    owner.query(
      "UPDATE credit_accounts SET available = available - 101 WHERE org_id=$1",
      [a.org],
    ),
  ).rejects.toMatchObject({ code: "23514" });
  await expect(
    owner.query(
      "INSERT INTO credit_accounts(org_id,available) VALUES ($1,-1)",
      [randomUUID()],
    ),
  ).rejects.toMatchObject({ code: "23514" });
});

it("refunds a rejected or throttled call without cost and logs the alarm event", async () => {
  const a = await account();
  for (const [outcome, code] of [
    [
      { kind: "rejected", status: 400, code: "bad_prompt" },
      "PROVIDER_REJECTED",
    ],
    [{ kind: "throttled", status: 429 }, "PROVIDER_THROTTLED"],
  ] as const) {
    const { response } = await admit(a, "sfx");
    const log = vi.fn();
    await expect(
      execute(response.job_id, scripted(outcome), memoryStore(), { log }),
    ).resolves.toEqual({ status: "refunded" });
    expect(await state(response.job_id)).toMatchObject({
      status: "FAILED",
      safe_error_code: "GENERATION_FAILED",
      charged: null,
      call: "FAILED",
      error_code: code,
      cost: "0",
    });
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({ event: "audio_generation_call_failed" }),
    );
  }
  await expectConsistent();
});

it("records an unusable or unstorable clip as failed with its provider cost", async () => {
  const a = await account();
  // A store that never keeps the object.
  const { response } = await admit(a, "sfx");
  const broken = {
    put: async () => {},
    read: async () => undefined,
  };
  await expect(
    execute(response.job_id, clip(5_000), broken as never),
  ).resolves.toEqual({ status: "refunded" });
  expect(await state(response.job_id)).toMatchObject({
    status: "FAILED",
    charged: null,
    error_code: "OUTPUT_STORE_FAILED",
    cost: costWithFee(12_500 / 1e6).toString(),
  });

  // A started response that broke off: its id prices it, the job refunds.
  const second = await admit(a, "sfx");
  const provider = clip(2_000);
  await provider.generate({ model: "m", prompt: "warm-up" }); // issues mock-gen-1
  const unknown = mockAudioProvider({
    outcome: () => ({
      kind: "unknown",
      reason: "malformed",
      generationId: "mock-gen-1",
    }),
  });
  unknown.lookupCost = provider.lookupCost;
  await expect(execute(second.response.job_id, unknown)).resolves.toEqual({
    status: "refunded",
  });
  expect(await state(second.response.job_id)).toMatchObject({
    status: "FAILED",
    error_code: "PROVIDER_OUTPUT_INVALID",
    cost: costWithFee(5_000 / 1e6).toString(),
  });
  await expectConsistent();
});

it("keeps a call without a generation id in doubt, and pauses OpenRouter on a credential error", async () => {
  const a = await account();
  const { response } = await admit(a, "sfx");
  await expect(
    execute(
      response.job_id,
      scripted({ kind: "unknown", reason: "timeout", generationId: null }),
    ),
  ).resolves.toEqual({ status: "pending" });
  expect(await state(response.job_id)).toMatchObject({
    status: "PROCESSING",
    call: "UNKNOWN",
  });

  const b = await account();
  const paused = await admit(b, "bgm");
  await expect(
    execute(
      paused.response.job_id,
      scripted({ kind: "credential", status: 401 }),
    ),
  ).resolves.toEqual({ status: "refunded" });
  expect(await state(paused.response.job_id)).toMatchObject({
    status: "FAILED",
    error_code: "PROVIDER_CREDENTIAL_ERROR",
    safe_error_code: "PROVIDER_UNAVAILABLE",
  });
  try {
    await expect(admit(b, "bgm")).rejects.toMatchObject({
      status: 503,
      code: "PROVIDER_UNAVAILABLE",
      message:
        "Sound effects and Music are temporarily unavailable. Try again in 15 minutes or contact your admin.",
    });
  } finally {
    await owner.query(
      "UPDATE provider_controls SET enabled=true, paused_reason=NULL, paused_at=NULL WHERE provider='openrouter'",
    );
  }
});

it("makes no call without a provider or without time for one", async () => {
  const a = await account();
  const { response } = await admit(a, "sfx");
  await expect(execute(response.job_id, undefined)).resolves.toEqual({
    status: "provider_disabled",
  });
  const provider = clip(1_000);
  await expect(
    execute(response.job_id, provider, memoryStore(), {
      deadline: Date.now() + 60_000,
    }),
  ).resolves.toEqual({ status: "deferred" });
  expect(provider.calls).toEqual([]);
  expect((await state(response.job_id)).status).toBe("ACCEPTED");
  await expect(execute(response.job_id, provider)).resolves.toEqual({
    status: "completed",
  });
});

it("reconciles a stored clip whose asset was not recorded, without a provider call", async () => {
  const a = await account();
  const { response } = await admit(a, "sfx");
  const job = response.job_id;
  const { claim } = (
    await runtime.query("SELECT begin_item_job($1,180,1000000) AS claim", [job])
  ).rows[0];
  await runtime.query("SELECT begin_item_call($1,$2,$3,0,180)", [
    job,
    claim.attempt_id,
    claim.token,
  ]);
  const store = memoryStore();
  const pcm = Buffer.alloc(24_000 * 2 * 3); // 3 s of silence
  const { wav } = pcmToWav(pcm, { sampleRate: 24_000, channels: 1 }, 1e9);
  await store.put(audioOriginalKey(a.org, job, claim.attempt_id), wav);
  await runtime.query(
    "SELECT record_item_call_cost($1,$2,$3,0,'succeeded','gen-x',7913,NULL,NULL)",
    [job, claim.attempt_id, claim.token],
  );
  // The run is lost: its lease lapses and repair moves the job to RECONCILING.
  await owner.query(
    "UPDATE jobs SET lease_expires_at = now() - interval '1 second' WHERE id=$1",
    [job],
  );
  const repaired = await repairItemJobs(runtime, undefined, {
    batch: 5,
    cooldown: 60,
    reconciliationMinutes: 15,
  });
  expect(repaired).toMatchObject({ reconciling: 1 });
  expect((await state(job)).status).toBe("RECONCILING");
  await expect(execute(job, undefined, store)).resolves.toEqual({
    status: "completed",
  });
  expect(await state(job)).toMatchObject({
    status: "COMPLETED",
    charged: "110",
  });
  expect((await asset(job)).details).toMatchObject({ duration_ms: 3_000 });
  await expectConsistent();
});

it("runs only the services it was given and resolves dead letters", async () => {
  const a = await account();
  const sfx = await admit(a, "sfx");
  const bgm = await admit(a, "bgm");
  const openProvider = vi.fn(async () => clip(1_000));
  const worker = audioGenerationWorker({
    services: ["sfx"],
    openProvider,
    openStore: async () => memoryStore(),
    settings: () => ({
      ...audioWorkerSettings({}),
      callReserveMs: 1,
    }),
  });
  await expect(worker.run(runtime, bgm.response.job_id)).resolves.toEqual({
    status: "skipped",
  });
  expect(openProvider).not.toHaveBeenCalled();
  await expect(worker.run(runtime, sfx.response.job_id)).resolves.toEqual({
    status: "completed",
  });
  expect(openProvider).toHaveBeenCalledWith("sfx", expect.anything());
  // An ACCEPTED job that dead-letters is refunded.
  await expect(
    worker.deadLetter(runtime, bgm.response.job_id),
  ).resolves.toMatch(/REFUNDED|RELEASED|FAILED|refunded/i);
  expect((await state(bgm.response.job_id)).charged).toBeNull();
  await expectConsistent();
});
