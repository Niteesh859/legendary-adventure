import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { grantLocalRuntime } from "../../scripts/local-runtime-grants.js";
import { enableLocalGemini } from "../../scripts/local-gemini-pricing.js";
import {
  checkWorkspaceInvariants,
  cleanJobStorage,
} from "../../src/modules/jobs/verified-purge.js";
import { pruneExpiredDialogueCounts } from "../../src/modules/pricing/token-counts.js";
import type { Pool } from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  dispatchDialogueWake,
  repairDialogueJobs,
} from "../../src/modules/jobs/dialogue-dispatch.js";
import { disposablePool } from "../../scripts/local-target.js";
import { createApp } from "../../src/app.js";
import { createPool } from "../../src/database/client.js";
import { createWorkerHandler } from "../../src/handlers/worker.handler.js";
import { dialogueDefaults } from "../../src/modules/jobs/dialogue.js";
import { tokenCountSettings } from "../../src/modules/pricing/token-counts.js";
import type { Phase2Dependencies } from "../../src/phase2/api.js";

const issuer = "http://127.0.0.1:5001";
const scope = "film-assets/access";
const model = "gemini-3.8-flash-tts";
const digests = { current: 1, keys: new Map([[1, randomBytes(32)]]) };
const database = "dialogue_test_" + randomBytes(8).toString("hex");
let marker: Pool;
let owner: Pool;
let runtime: Pool;
let created = false;
let version: number;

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
  await enableLocalGemini(owner);
  runtime = createPool(
    "postgres://film_runtime:film_runtime@127.0.0.1:55433/" + database,
  );
  const { id } = (
    await owner.query(
      `INSERT INTO pricing_rules(service, provider, model, billing_unit, enabled)
      VALUES ('tts','gemini',$1,'PER_OUTPUT_MINUTE',true)
      ON CONFLICT (service,model) DO UPDATE SET enabled=true RETURNING id`,
      [model],
    )
  ).rows[0];
  version = (
    await owner.query(
      `INSERT INTO pricing_rule_ledger(pricing_rule_id,version,credits_per_unit,output_ms_per_input_token,
      provider_cost_micro_usd_per_unit,estimation_policy)
     SELECT $1,coalesce(max(version),0)+1,500,550,0,$2
     FROM pricing_rule_ledger WHERE pricing_rule_id=$1 RETURNING version`,
      [
        id,
        {
          schema_version: 2,
          voices: ["Kore", "Puck"],
          limits: dialogueDefaults,
          gemini: {
            input_micro_usd_per_million: "1000000",
            output_micro_usd_per_million: "18000000",
            valid_until: new Date(Date.now() + 86_400_000).toISOString(),
            max_output_tokens: 13926,
          },
        },
      ],
    )
  ).rows[0].version;
}, 15_000);

afterAll(async () => {
  await runtime?.end();
  await owner?.end();
  try {
    if (created) await marker.query(`DROP DATABASE "${database}"`);
  } finally {
    await marker?.end();
  }
});

async function fixture(
  count = vi.fn(async (_text: string) => 100),
  requestsPerMinute = 48,
  executionReady = true,
) {
  const sub = randomUUID();
  const options: Phase2Dependencies = {
    pool: runtime,
    issuer,
    clientId: "film-local",
    scope,
    currentClaims: () => ({
      iss: issuer,
      sub,
      client_id: "film-local",
      scope,
      token_use: "access",
    }),
    admission: async () => ({
      settings: {
        JOB_DISPATCH_DEADLINE_MINUTES: 30,
        MAX_RECONCILING_JOBS_PER_ORG: 2,
      },
      digests,
    }),
    dialogue: {
      count,
      executionReady,
      settings: tokenCountSettings.parse({
        requestsPerMinute,
        counterRevision: "integration-v1",
      }),
    },
  };
  const app = request(createApp(() => {}, options));
  const org = (await app.get("/v1/me").expect(200)).body.org_id as string;
  const path = "/v1/orgs/" + org;
  const input = {
    schema_version: 2,
    model,
    service: "tts",
    input: {
      speakers: [{ id: "a", voice_id: "Kore" }],
      turns: [{ speaker: "a", text: "One line." }],
    },
  };
  return { app, org, path, input, count, options };
}

async function grantFixtureCredits(
  f: Awaited<ReturnType<typeof fixture>>,
  key: string,
) {
  const { id } = (await f.app.get("/v1/me").expect(200)).body;
  await owner.query("INSERT INTO platform_admins(user_id) VALUES ($1)", [id]);
  await f.app
    .post("/v1/admin/orgs/" + f.org + "/credits/grants")
    .set("Idempotency-Key", key)
    .send({ credits: "1000", reason: "Local dialogue test" })
    .expect(200);
}

async function waitForLock(queryPart: string) {
  const deadline = Date.now() + 1500;
  while (Date.now() < deadline) {
    const result = await owner.query(
      "SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE $1",
      ["%" + queryPart + "%"],
    );
    if (result.rowCount) return;
    await delay(5);
  }
  throw new Error("Expected the runtime to wait on " + queryPart);
}

async function expectNoDialogueHold(org: string) {
  const { rows } = await owner.query(
    `SELECT
        (SELECT count(*)::int FROM jobs WHERE org_id=$1) AS jobs,
        (SELECT count(*)::int FROM credit_reservations WHERE org_id=$1) AS reservations,
        (SELECT count(*)::int FROM credit_ledger WHERE org_id=$1 AND kind='RESERVE') AS reserves`,
    [org],
  );
  expect(rows[0]).toEqual({ jobs: 0, reservations: 0, reserves: 0 });
}

it("reuses verified text counts across quote, style edits and admission; preserves v2 replay", async () => {
  const { app, org, path, input: projectless, count } = await fixture();
  const project = (
    await app
      .post(path + "/projects")
      .send({ name: "Fixture project" })
      .expect(201)
  ).body.id;
  const input = { ...projectless, project_id: project };
  const legacy = await app
    .post(path + "/estimates")
    .send({
      model,
      service: "tts",
      input: { text: "Legacy line.", voice_id: "Kore" },
    })
    .expect(200);
  expect(legacy.body.pricing_version).toBe(1);
  const quote = await app
    .post(path + "/estimates")
    .send(input)
    .expect(200);
  expect(quote.body).toEqual({
    estimated_credits: "459",
    max_credits: "459",
    pricing_version: version,
  });
  const styled = structuredClone(input);
  Object.assign(styled.input.turns[0], { style: "Quietly." });
  await app
    .post(path + "/estimates")
    .send(styled)
    .expect(200, quote.body);
  expect(count).toHaveBeenCalledTimes(1);
  const { id } = (await app.get("/v1/me").expect(200)).body;
  await owner.query("INSERT INTO platform_admins(user_id) VALUES ($1)", [id]);
  await app
    .post("/v1/admin/orgs/" + org + "/credits/grants")
    .set("Idempotency-Key", "dialogue-grant")
    .send({ credits: "1000", reason: "Local dialogue test" })
    .expect(200);
  const submitted = { ...styled, max_authorized_credits: "459" };
  const submit = () =>
    app
      .post(path + "/jobs")
      .set("Idempotency-Key", "dialogue")
      .send(submitted)
      .expect(202);
  const [job, duplicate] = await Promise.all([submit(), submit()]);
  expect(duplicate.body).toEqual(job.body);
  try {
    expect(job.body).toMatchObject({
      reserved_credits: "459",
      settlement_status: "RESERVED",
    });
    await owner.query("DELETE FROM tts_token_counts WHERE org_id=$1", [org]);
    count.mockRejectedValue(new Error("Counter is unavailable"));
    await app
      .post(path + "/jobs")
      .set("Idempotency-Key", "dialogue")
      .send(submitted)
      .expect(202, job.body);
    expect(count).toHaveBeenCalledTimes(1);
    await app
      .post(path + "/jobs")
      .set("Idempotency-Key", "dialogue")
      .send({ ...input, max_authorized_credits: "459" })
      .expect(409);
    const state = (
      await owner.query(
        "SELECT original_input, billing_details, (SELECT count(*)::int FROM credit_ledger WHERE job_id=j.id) AS ledger FROM jobs j WHERE id=$1",
        [job.body.job_id],
      )
    ).rows[0];
    expect(state.ledger).toBe(1);
    expect(state.billing_details).toMatchObject({
      schema_version: 2,
      estimated_provider_micro_usd: "67864",
    });
    expect(state.original_input.input.turns[0].style).toBe("Quietly.");
    expect(JSON.stringify(state.billing_details)).not.toContain("Quietly.");
    await owner.query(
      "SELECT release_mock_job_hold(j, 'TEST_FIXTURE_CLOSED') FROM jobs j WHERE id=$1",
      [job.body.job_id],
    );
    await app.delete(path + "/projects/" + project).expect(204);
    await app.post(path + "/projects/" + project + "/purge").expect(202);
    expect(
      await cleanJobStorage(
        runtime,
        {
          verifyUnversioned: async () => {},
          list: async () => [],
          remove: async () => {},
        },
        { id: job.body.job_id, org_id: org },
        "erase",
        Date.now() + 5000,
      ),
    ).toBe(true);
    const erased = (
      await owner.query(
        "SELECT normalized_input, original_input FROM jobs WHERE id=$1",
        [job.body.job_id],
      )
    ).rows[0];
    expect(erased).toEqual({ normalized_input: null, original_input: null });
    await app
      .post(path + "/jobs")
      .set("Idempotency-Key", "dialogue")
      .send(submitted)
      .expect(202, {
        ...job.body,
        status: "FAILED",
        settlement_status: "RELEASED",
      });
    expect(count).toHaveBeenCalledTimes(1);
  } finally {
    await owner.query(
      "SELECT release_mock_job_hold(j, 'TEST_FIXTURE_CLOSED') FROM jobs j WHERE id=$1 AND status='ACCEPTED'",
      [job.body.job_id],
    );
  }
});

it("rate-limits concurrent cache misses per organization without sharing cached counts between tenants", async () => {
  const count = vi.fn(async (_text: string) => 10);
  const a = await fixture(count, 1);
  const b = await fixture(count, 1);
  expect((await b.app.post(a.path + "/estimates").send(a.input)).status).toBe(
    403,
  );
  const alternate = structuredClone(a.input);
  alternate.input.turns[0].text = "A different line.";
  const states = await Promise.all([
    a.app.post(a.path + "/estimates").send(a.input),
    a.app.post(a.path + "/estimates").send(alternate),
  ]);
  expect(states.map(({ status }) => status).sort()).toEqual([200, 429]);
  await b.app
    .post(b.path + "/estimates")
    .send(states[0].status === 200 ? a.input : alternate)
    .expect(200);
  expect(count).toHaveBeenCalledTimes(2);
});

it("rejects on counting failure, disabled execution and excess calls before holding credits", async () => {
  const disabled = await fixture(undefined, 48, false);
  await disabled.app
    .post(disabled.path + "/jobs")
    .set("Idempotency-Key", "disabled")
    .send({ ...disabled.input, max_authorized_credits: "5000" })
    .expect(503);
  expect(disabled.count).not.toHaveBeenCalled();

  const failed = await fixture(
    vi.fn(async () => {
      throw Error("do not return provider internals");
    }),
  );
  const failure = await failed.app
    .post(failed.path + "/jobs")
    .set("Idempotency-Key", "failed")
    .send({ ...failed.input, max_authorized_credits: "5000" })
    .expect(503);
  expect(failure.body.error.code).toBe("TOKEN_COUNT_UNAVAILABLE");

  const over = await fixture(vi.fn(async () => 1));
  over.input.input.speakers = Array.from({ length: 24 }, (_, index) => ({
    id: `s${index}`,
    voice_id: "Kore",
  }));
  over.input.input.turns = over.input.input.speakers.map(({ id }) => ({
    speaker: id,
    text: "Same line.",
  }));
  // Twelve calls exceed the configured limit of eleven, even with one token per turn.
  const tighterVersion = await owner.query(
    "SELECT estimation_policy, pricing_rule_id FROM pricing_rule_ledger WHERE version=$1 AND estimation_policy->>'schema_version'='2' AND pricing_rule_id=(SELECT id FROM pricing_rules WHERE model=$2)",
    [version, model],
  );
  const row = tighterVersion.rows[0];
  const restrictive = {
    ...row.estimation_policy,
    limits: { ...dialogueDefaults, maxCalls: 11 },
  };
  await owner.query(
    `INSERT INTO pricing_rule_ledger(pricing_rule_id,version,credits_per_unit,output_ms_per_input_token,
      provider_cost_micro_usd_per_unit,estimation_policy)
     VALUES ($1,$2,500,550,0,$3)`,
    [row.pricing_rule_id, version + 1, restrictive],
  );
  const rejected = await over.app
    .post(over.path + "/jobs")
    .set("Idempotency-Key", "too-many")
    .send({ ...over.input, max_authorized_credits: "5000" })
    .expect(400);
  expect(rejected.body.error.code).toBe("MODEL_INPUT_LIMIT");
  expect(over.count).toHaveBeenCalledTimes(1);
  const ledger = await owner.query(
    "SELECT 1 FROM credit_ledger WHERE org_id=ANY($1::uuid[])",
    [[disabled.org, failed.org, over.org]],
  );
  expect(ledger.rows).toHaveLength(0);
});

it("expires and prunes cached counts without new requests, and isolates digest-key rotation", async () => {
  const { app, path, org, input, count, options } = await fixture();
  await app
    .post(path + "/estimates")
    .send(input)
    .expect(200);
  await owner.query(
    "UPDATE tts_token_counts SET expires_at=now()-interval '1 minute' WHERE org_id=$1",
    [org],
  );
  expect(await pruneExpiredDialogueCounts(runtime)).toBe(1);
  await app
    .post(path + "/estimates")
    .send(input)
    .expect(200);
  expect(count).toHaveBeenCalledTimes(2);
  const rotated = request(
    createApp(() => {}, {
      ...options,
      admission: async () => ({
        settings: {
          JOB_DISPATCH_DEADLINE_MINUTES: 30,
          MAX_RECONCILING_JOBS_PER_ORG: 2,
        },
        digests: {
          current: 2,
          keys: new Map([...digests.keys, [2, randomBytes(32)]]),
        },
      }),
    }),
  );
  await rotated
    .post(path + "/estimates")
    .send(input)
    .expect(200);
  expect(count).toHaveBeenCalledTimes(3);
});

it("enforces the tokenizer deadline even when the injected counter ignores its signal", async () => {
  const stuck = vi.fn((_text: string) => new Promise<number>(() => {}));
  const { path, input, options } = await fixture(stuck);
  const app = request(
    createApp(() => {}, {
      ...options,
      dialogue: {
        count: stuck,
        executionReady: true,
        settings: tokenCountSettings.parse({
          counterRevision: "timeout",
          timeoutMs: 10,
        }),
      },
    }),
  );
  const response = await app
    .post(path + "/jobs")
    .set("Idempotency-Key", "stuck")
    .send({ ...input, max_authorized_credits: "5000" })
    .timeout(1000)
    .expect(503);
  expect(response.body.error.code).toBe("TOKEN_COUNT_UNAVAILABLE");
});

it("rechecks project authorization after counting and commits no reservation on a race", async () => {
  let archive: () => Promise<void> = async () => {};
  const f = await fixture(
    vi.fn(async () => {
      await archive();
      return 10;
    }),
  );
  const project = (
    await f.app
      .post(f.path + "/projects")
      .send({ name: "Local dialogue" })
      .expect(201)
  ).body.id;
  archive = async () => {
    await f.app.post(f.path + "/projects/" + project + "/archive").expect(204);
  };
  const response = await f.app
    .post(f.path + "/jobs")
    .set("Idempotency-Key", "archived")
    .send({ ...f.input, project_id: project, max_authorized_credits: "5000" })
    .expect(409);
  expect(response.body.error.code).toBe("PROJECT_NOT_ACTIVE");
  expect(
    (await owner.query("SELECT 1 FROM credit_ledger WHERE org_id=$1", [f.org]))
      .rowCount,
  ).toBe(0);
});

it("serializes the final price check against publication and creates no hold for a stale plan", async () => {
  let release!: () => void;
  const counted = new Promise<void>((resolve) => {
    release = resolve;
  });
  const f = await fixture(
    vi.fn(async () => {
      release();
      return 10;
    }),
  );
  await grantFixtureCredits(f, "pricing-race-grant");
  const publisher = await owner.connect();
  try {
    await publisher.query("BEGIN");
    const { id } = (
      await publisher.query(
        "SELECT id FROM pricing_rules WHERE model=$1 FOR UPDATE",
        [model],
      )
    ).rows[0];
    const job = f.app
      .post(f.path + "/jobs")
      .set("Idempotency-Key", "price-race")
      .send({ ...f.input, max_authorized_credits: "5000" })
      .then((result) => result);
    await counted;
    await waitForLock("SELECT lock_dialogue_pricing_rule");
    await publisher.query(
      `INSERT INTO pricing_rule_ledger(pricing_rule_id,version,credits_per_unit,output_ms_per_input_token,
        provider_cost_micro_usd_per_unit,estimation_policy)
       SELECT pricing_rule_id,version+1,credits_per_unit,output_ms_per_input_token,
        provider_cost_micro_usd_per_unit,estimation_policy
       FROM pricing_rule_ledger WHERE pricing_rule_id=$1 ORDER BY version DESC LIMIT 1`,
      [id],
    );
    await publisher.query("COMMIT");
    const response = await job;
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("ESTIMATE_CHANGED");
    await expectNoDialogueHold(f.org);
  } finally {
    await publisher.query("ROLLBACK");
    publisher.release();
  }
});

it("rechecks rate-card expiry after waiting on the provider lock", async () => {
  const f = await fixture(vi.fn(async () => 10));
  await grantFixtureCredits(f, "expiry-race-grant");
  const expiry = (
    await owner.query(
      `INSERT INTO pricing_rule_ledger(pricing_rule_id,version,credits_per_unit,output_ms_per_input_token,
        provider_cost_micro_usd_per_unit,estimation_policy)
       SELECT pricing_rule_id,version+1,credits_per_unit,output_ms_per_input_token,
       provider_cost_micro_usd_per_unit, jsonb_set(estimation_policy, '{gemini,valid_until}', to_jsonb(to_char((clock_timestamp() AT TIME ZONE 'UTC') + interval '3 seconds', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')))
       FROM pricing_rule_ledger WHERE pricing_rule_id=(SELECT id FROM pricing_rules WHERE model=$1)
       ORDER BY version DESC LIMIT 1 RETURNING estimation_policy #>> '{gemini,valid_until}' AS expiry`,
      [model],
    )
  ).rows[0].expiry;
  const locker = await owner.connect();
  try {
    await locker.query("BEGIN");
    await locker.query(
      "SELECT 1 FROM provider_controls WHERE provider='gemini' FOR UPDATE",
    );
    const job = f.app
      .post(f.path + "/jobs")
      .set("Idempotency-Key", "expiry-race")
      .send({ ...f.input, max_authorized_credits: "5000" })
      .then((result) => result);
    await waitForLock("SELECT lock_generation_provider");
    await delay(Math.max(0, Date.parse(expiry) - Date.now()) + 50);
    await locker.query("COMMIT");
    const response = await job;
    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe("PRICING_UNAVAILABLE");
    await expectNoDialogueHold(f.org);
  } finally {
    await locker.query("ROLLBACK");
    locker.release();
  }
}, 8000);

it("prunes multiple bounded cache batches without a cache miss", async () => {
  const { org } = await fixture();
  await owner.query(
    `INSERT INTO tts_token_counts(org_id,digest,tokens,expires_at)
     SELECT $1,lpad(to_hex(n),64,'0'),1,now()-interval '1 minute'
     FROM generate_series(1,1200) n`,
    [org],
  );
  expect(await pruneExpiredDialogueCounts(runtime)).toBe(1200);
  expect(
    (await owner.query("SELECT 1 FROM tts_token_counts WHERE org_id=$1", [org]))
      .rowCount,
  ).toBe(0);
});

describe("durable dialogue call accounting", () => {
  beforeAll(async () => {
    await owner.query(
      `INSERT INTO pricing_rule_ledger(pricing_rule_id,version,credits_per_unit,output_ms_per_input_token,
          provider_cost_micro_usd_per_unit,estimation_policy)
        SELECT pricing_rule_id,version+1,credits_per_unit,output_ms_per_input_token,
          provider_cost_micro_usd_per_unit,jsonb_set(estimation_policy, '{gemini,valid_until}', to_jsonb($2::text))
        FROM pricing_rule_ledger WHERE pricing_rule_id=(SELECT id FROM pricing_rules WHERE model=$1)
        ORDER BY version DESC LIMIT 1`,
      [model, new Date(Date.now() + 86400000).toISOString()],
    );
    await owner.query(
      "INSERT INTO platform_budgets(month,limit_micro_usd) VALUES (date_trunc('month',now() AT TIME ZONE 'UTC')::date,10000000)",
    );
  });

  async function admitted() {
    const f = await fixture(vi.fn(async () => 10));
    await grantFixtureCredits(f, "accounting-grant");
    f.input.input.speakers = Array.from({ length: 5 }, (_, index) => ({
      id: `speaker-${index}`,
      voice_id: "Kore",
    }));
    f.input.input.turns = f.input.input.speakers.map(({ id }) => ({
      speaker: id,
      text: "A short line.",
    }));
    const response = await f.app
      .post(f.path + "/jobs")
      .set("Idempotency-Key", "accounting-job")
      .send({ ...f.input, max_authorized_credits: "1000" })
      .expect(202);
    return { ...f, job: response.body.job_id as string };
  }

  async function begin(job: string) {
    return (
      await runtime.query<{
        claim: {
          attempt_id: string;
          token: string;
          ordinal: number;
          call: { exposure_micro_usd: string; max_output_tokens: number };
        } | null;
      }>("SELECT begin_dialogue_call($1,180,1000000) AS claim", [job])
    ).rows[0].claim;
  }

  async function record(
    job: string,
    claim: NonNullable<Awaited<ReturnType<typeof begin>>>,
    outcome: string,
    input: number | null,
    output: number | null,
  ) {
    return (
      await runtime.query(
        "SELECT record_dialogue_call($1,$2,$3,$4,$5,$6,$7,15) AS result",
        [
          job,
          claim.attempt_id,
          claim.token,
          claim.ordinal,
          outcome,
          input,
          output,
        ],
      )
    ).rows[0].result;
  }

  async function checkpoint(
    job: string,
    claim: NonNullable<Awaited<ReturnType<typeof begin>>>,
    frames: number,
  ) {
    return (
      await runtime.query(
        "SELECT checkpoint_dialogue_call($1,$2,$3,$4,$5,$6) AS result",
        [
          job,
          claim.attempt_id,
          claim.token,
          claim.ordinal,
          frames,
          "a".repeat(64),
        ],
      )
    ).rows[0].result;
  }

  it("reserves the whole plan, fences calls and preserves only the unknown share after refund", async () => {
    const { job, org } = await admitted();
    const concurrent = await Promise.all([begin(job), begin(job)]);
    const first = concurrent.find(Boolean)!;
    expect(first.ordinal).toBe(0);
    expect(concurrent.filter(Boolean)).toHaveLength(1);
    expect(await record(job, first, "usable", 5, 20)).toBe("metered");
    expect(await begin(job)).toBeNull();
    expect(await checkpoint(job, first, 24_000)).toBe("next_call");
    const second = (await begin(job))!;
    expect(second.ordinal).toBe(1);
    expect(second.attempt_id).toBe(first.attempt_id);
    expect(second.token).not.toBe(first.token);
    expect(await record(job, first, "usable", 5, 20)).toBe("stale");
    expect(await record(job, second, "unknown", null, null)).toBe(
      "reconciling",
    );
    const state = (
      await owner.query(
        "SELECT actual_cost_micro_usd::text,exposure_micro_usd::text,cost_status FROM job_attempts WHERE id=$1",
        [first.attempt_id],
      )
    ).rows[0];
    expect(state).toEqual({
      actual_cost_micro_usd: "365",
      exposure_micro_usd: second.call.exposure_micro_usd,
      cost_status: "UNKNOWN",
    });
    expect(await begin(job)).toBeNull();
    expect(await checkWorkspaceInvariants(runtime)).toMatchObject({
      wallet_mismatches: 0,
      budget_mismatches: 0,
    });
    await owner.query(
      "UPDATE jobs SET resolution_deadline=now()-interval '1 second' WHERE id=$1",
      [job],
    );
    await expect(
      runtime.query("SELECT recover_dialogue_execution($1,15) AS result", [
        job,
      ]),
    ).resolves.toMatchObject({ rows: [{ result: "refunded" }] });
    await expect(
      runtime.query("SELECT recover_dialogue_execution($1,15) AS result", [
        job,
      ]),
    ).resolves.toMatchObject({ rows: [{ result: "skipped" }] });
    const terminal = await owner.query(
      "SELECT kind FROM credit_ledger WHERE org_id=$1 AND job_id=$2 ORDER BY id",
      [org, job],
    );
    expect(terminal.rows).toEqual([{ kind: "RESERVE" }, { kind: "RELEASE" }]);
    expect(await checkWorkspaceInvariants(runtime)).toMatchObject({
      wallet_mismatches: 0,
      budget_mismatches: 0,
    });
  });

  it("keeps both call costs and refunds when combined measured audio crosses 540 seconds", async () => {
    const { job } = await admitted();
    const first = (await begin(job))!;
    expect(await record(job, first, "usable", 5, 20)).toBe("metered");
    expect(await checkpoint(job, first, 12_960_000)).toBe("next_call");
    const second = (await begin(job))!;
    expect(await record(job, second, "usable", 5, 30)).toBe("metered");
    expect(await checkpoint(job, second, 1)).toBe("refunded");
    expect(await begin(job)).toBeNull();
    expect(
      (
        await owner.query(
          "SELECT actual_cost_micro_usd::text,exposure_micro_usd::text FROM job_attempts WHERE id=$1",
          [first.attempt_id],
        )
      ).rows[0],
    ).toEqual({ actual_cost_micro_usd: "910", exposure_micro_usd: "0" });
    expect(await checkWorkspaceInvariants(runtime)).toMatchObject({
      wallet_mismatches: 0,
      budget_mismatches: 0,
    });
  });

  it("serializes competing whole-plan reservations against the same provider budget", async () => {
    const a = await admitted();
    const b = await admitted();
    await owner.query(
      `UPDATE platform_budgets SET limit_micro_usd=committed_micro_usd+reserved_micro_usd
        + (SELECT (billing_details->>'estimated_provider_micro_usd')::bigint FROM jobs WHERE id=$1)
        + (SELECT coalesce(sum(reserved_micro_usd),0) FROM platform_budgets b WHERE b.month<platform_budgets.month)`,
      [a.job],
    );
    try {
      const [first, second] = await Promise.all([begin(a.job), begin(b.job)]);
      expect([first, second].filter(Boolean)).toHaveLength(1);
      const winner = first ? a.job : b.job;
      const loser = first ? b.job : a.job;
      expect(
        (
          await owner.query(
            "SELECT status,internal_error_code FROM jobs WHERE id=$1",
            [loser],
          )
        ).rows[0],
      ).toEqual({
        status: "FAILED",
        internal_error_code: "PROVIDER_BUDGET_UNAVAILABLE",
      });
      expect(
        await record(winner, (first ?? second)!, "non_billable", null, null),
      ).toBe("refunded");
      expect(await checkWorkspaceInvariants(runtime)).toMatchObject({
        wallet_mismatches: 0,
        budget_mismatches: 0,
      });
    } finally {
      await owner.query("UPDATE platform_budgets SET limit_micro_usd=10000000");
    }
  });

  it("stops an unsubmitted continuation across UTC budget rollover", async () => {
    const { job } = await admitted();
    const first = (await begin(job))!;
    expect(await record(job, first, "usable", 5, 20)).toBe("metered");
    expect(await checkpoint(job, first, 24000)).toBe("next_call");
    // Simulate a job whose initial submission and first response were in the previous UTC month.
    await owner.query(
      `WITH previous AS (
        UPDATE job_attempts SET budget_month=(budget_month-interval '1 month')::date
          WHERE id=$1 RETURNING budget_month, actual_cost_micro_usd, exposure_micro_usd
      ), debited AS (
        UPDATE platform_budgets b SET
          committed_micro_usd=b.committed_micro_usd-p.actual_cost_micro_usd,
          reserved_micro_usd=b.reserved_micro_usd-p.exposure_micro_usd
        FROM previous p WHERE b.month=(p.budget_month+interval '1 month')::date RETURNING b.month
      )
      INSERT INTO platform_budgets(month,limit_micro_usd,committed_micro_usd,reserved_micro_usd)
      SELECT p.budget_month,10000000,p.actual_cost_micro_usd,p.exposure_micro_usd FROM previous p, debited`,
      [first.attempt_id],
    );
    expect(await begin(job)).toBeNull();
    expect(
      (
        await owner.query(
          "SELECT status,internal_error_code FROM jobs WHERE id=$1",
          [job],
        )
      ).rows[0],
    ).toEqual({
      status: "FAILED",
      internal_error_code: "PROVIDER_BUDGET_MONTH_ENDED",
    });
    expect(await checkWorkspaceInvariants(runtime)).toMatchObject({
      wallet_mismatches: 0,
      budget_mismatches: 0,
    });
  });

  it("rejects short leases and READY rows without frames, and detects child accounting drift", async () => {
    const { job } = await admitted();
    await expect(
      runtime.query("SELECT begin_dialogue_call($1,10,1000000)", [job]),
    ).rejects.toThrow("invalid dialogue authorization");
    expect(
      (await owner.query("SELECT 1 FROM job_attempts WHERE job_id=$1", [job]))
        .rowCount,
    ).toBe(0);
    const first = (await begin(job))!;
    expect(await record(job, first, "usable", 5, 20)).toBe("metered");
    await expect(
      owner.query(
        "UPDATE dialogue_calls SET state='READY',sha256=$2 WHERE attempt_id=$1 AND ordinal=0",
        [first.attempt_id, "a".repeat(64)],
      ),
    ).rejects.toThrow("dialogue_calls_checkpoint_check");
    expect(await checkpoint(job, first, 24000)).toBe("next_call");
    await owner.query(
      "UPDATE dialogue_calls SET actual_micro_usd=actual_micro_usd+1 WHERE attempt_id=$1 AND ordinal=0",
      [first.attempt_id],
    );
    expect(await checkWorkspaceInvariants(runtime)).toMatchObject({
      budget_mismatches: 1,
    });
    await owner.query(
      "UPDATE dialogue_calls SET actual_micro_usd=actual_micro_usd-1 WHERE attempt_id=$1 AND ordinal=0",
      [first.attempt_id],
    );
    await owner.query(
      "UPDATE job_attempts SET estimated_cost_micro_usd=estimated_cost_micro_usd+1 WHERE id=$1",
      [first.attempt_id],
    );
    expect(await checkWorkspaceInvariants(runtime)).toMatchObject({
      budget_mismatches: 1,
    });
    await owner.query(
      "UPDATE job_attempts SET estimated_cost_micro_usd=estimated_cost_micro_usd-1 WHERE id=$1",
      [first.attempt_id],
    );
    const second = (await begin(job))!;
    expect(await record(job, second, "unknown", null, null)).toBe(
      "reconciling",
    );
    await owner.query(
      "UPDATE dialogue_calls SET state='CANCELLED' WHERE attempt_id=$1 AND ordinal=1",
      [first.attempt_id],
    );
    expect(await checkWorkspaceInvariants(runtime)).toMatchObject({
      budget_mismatches: 1,
    });
    await owner.query(
      "UPDATE dialogue_calls SET state='UNKNOWN' WHERE attempt_id=$1 AND ordinal=1",
      [first.attempt_id],
    );
    expect(await checkWorkspaceInvariants(runtime)).toMatchObject({
      budget_mismatches: 0,
    });
  });

  it("moves an expired submitted lease to a fixed reconciliation deadline without another paid claim", async () => {
    const { job } = await admitted();
    const first = (await begin(job))!;
    const { lease } = (
      await owner.query(
        "UPDATE jobs SET lease_expires_at=now()-interval '2 minutes' WHERE id=$1 RETURNING lease_expires_at::text AS lease",
        [job],
      )
    ).rows[0];
    await expect(
      runtime.query("SELECT recover_dialogue_execution($1,15) AS result", [
        job,
      ]),
    ).resolves.toMatchObject({ rows: [{ result: "reconciling" }] });
    expect(
      (
        await owner.query(
          "SELECT resolution_deadline=$2::timestamptz+interval '15 minutes' AS fixed FROM jobs WHERE id=$1",
          [job, lease],
        )
      ).rows[0].fixed,
    ).toBe(true);
    expect(await begin(job)).toBeNull();
    expect(await record(job, first, "usable", 5, 20)).toBe("stale");
    await expect(
      runtime.query("SELECT recover_dialogue_execution($1,15) AS result", [
        job,
      ]),
    ).resolves.toMatchObject({ rows: [{ result: "skipped" }] });
    await owner.query(
      "UPDATE jobs SET resolution_deadline=now()-interval '1 second' WHERE id=$1",
      [job],
    );
    await expect(
      runtime.query("SELECT recover_dialogue_execution($1,15) AS result", [
        job,
      ]),
    ).resolves.toMatchObject({ rows: [{ result: "refunded" }] });
    expect(
      (
        await owner.query(
          "SELECT exposure_micro_usd::text FROM job_attempts WHERE id=$1",
          [first.attempt_id],
        )
      ).rows[0].exposure_micro_usd,
    ).toBe(first.call.exposure_micro_usd);
    expect(
      (
        await owner.query(
          "SELECT kind FROM credit_ledger WHERE job_id=$1 ORDER BY id",
          [job],
        )
      ).rows,
    ).toEqual([{ kind: "RESERVE" }, { kind: "RELEASE" }]);
  });

  it("rolls back a tentative whole-plan hold when the budget lock delays submission past expiry", async () => {
    const {
      rows: [previous],
    } = await owner.query(
      "SELECT pricing_rule_id,version,estimation_policy FROM pricing_rule_ledger WHERE pricing_rule_id=(SELECT id FROM pricing_rules WHERE model=$1) ORDER BY version DESC LIMIT 1",
      [model],
    );
    const expiry = Date.now() + 3000;
    const publish = (policy: object, revision: number) =>
      owner.query(
        `INSERT INTO pricing_rule_ledger(pricing_rule_id,version,credits_per_unit,
        output_ms_per_input_token,provider_cost_micro_usd_per_unit,estimation_policy) VALUES ($1,$2,500,550,0,$3)`,
        [previous.pricing_rule_id, revision, policy],
      );
    await publish(
      {
        ...previous.estimation_policy,
        gemini: {
          ...previous.estimation_policy.gemini,
          valid_until: new Date(expiry).toISOString(),
        },
      },
      previous.version + 1,
    );
    const { job } = await admitted();
    const locker = await owner.connect();
    try {
      await locker.query("BEGIN");
      const { reserved_micro_usd } = (
        await locker.query(
          "SELECT reserved_micro_usd::text FROM platform_budgets WHERE month=date_trunc('month',now() AT TIME ZONE 'UTC')::date FOR UPDATE",
        )
      ).rows[0];
      const starting = begin(job).then(
        () => null,
        (error: Error) => error.message,
      );
      await waitForLock("SELECT begin_dialogue_call");
      await delay(Math.max(0, expiry - Date.now()) + 50);
      await locker.query("COMMIT");
      expect(await starting).toBe(
        "dialogue authorization expired before submission",
      );
      expect(
        (
          await owner.query(
            "SELECT reserved_micro_usd::text FROM platform_budgets WHERE month=date_trunc('month',now() AT TIME ZONE 'UTC')::date",
          )
        ).rows[0].reserved_micro_usd,
      ).toBe(reserved_micro_usd);
      expect(
        (await owner.query("SELECT 1 FROM job_attempts WHERE job_id=$1", [job]))
          .rowCount,
      ).toBe(0);
      expect(await begin(job)).toBeNull();
      expect(
        (
          await owner.query(
            "SELECT status,internal_error_code FROM jobs WHERE id=$1",
            [job],
          )
        ).rows[0],
      ).toEqual({ status: "FAILED", internal_error_code: "MODEL_DISABLED" });
    } finally {
      await locker.query("ROLLBACK");
      locker.release();
      await publish(previous.estimation_policy, previous.version + 2);
    }
  }, 8000);

  it("repairs a lost continuation wake after the cooldown without a second paid submission", async () => {
    const { job } = await admitted();
    const first = (await begin(job))!;
    expect(await record(job, first, "usable", 5, 20)).toBe("metered");
    expect(await checkpoint(job, first, 24_000)).toBe("next_call");
    const failedSend = vi.fn(async () => {
      throw Error("simulated network failure");
    });
    expect(await dispatchDialogueWake(runtime, job, failedSend, 60)).toBe(
      "deferred",
    );
    const send = vi.fn(async (_id: string) => {});
    expect(await dispatchDialogueWake(runtime, job, send, 60)).toBe("skipped");
    await owner.query(
      "UPDATE jobs SET dispatch_retry_after=now()-interval '1 second' WHERE id=$1",
      [job],
    );
    const repaired = await repairDialogueJobs(
      runtime,
      send,
      { batch: 100, cooldown: 60, reconciliationMinutes: 15 },
      Date.now() + 10_000,
    );
    expect(repaired.sent).toBeGreaterThanOrEqual(1);
    expect(send.mock.calls.filter(([id]) => id === job)).toHaveLength(1);
    const next = (await begin(job))!;
    expect(next.ordinal).toBe(1);
    expect(await begin(job)).toBeNull();
    expect(await record(job, next, "non_billable", null, null)).toBe(
      "refunded",
    );
  });

  function workerFixture() {
    vi.stubEnv("APP_ENV", "dev");
    vi.stubEnv("PROVIDER_MODE", "mock");
    vi.stubEnv("LIVE_GENERATION_ENABLED", "false");
    vi.stubEnv("LOCAL_MOCK_WORKER_ENABLED", "true");
    vi.stubEnv("LOCAL_DISPATCH_MAINTENANCE", "true");
    vi.stubEnv("LOCAL_DISPATCH_ENABLED", "false");
    vi.stubEnv("DISPATCH_MAINTENANCE_BATCH", "1");
    const generation = "arn:aws:sqs:ap-southeast-2:000000000000:dialogue";
    const dlq = generation + "-dlq";
    vi.stubEnv("SQS_GENERATION_ARN", generation);
    vi.stubEnv("SQS_DLQ_ARN", dlq);
    const send = vi.fn(async (_id: string) => {});
    const run = vi.fn(async (_pool: Pool, _id: string) => ({
      status: "fixture",
    }));
    const worker = createWorkerHandler(
      () => runtime,
      undefined,
      undefined,
      undefined,
      { run, send },
    );
    const wake = (job: string, deadLetter = false) =>
      worker({
        Records: [
          {
            eventSource: "aws:sqs",
            eventSourceARN: deadLetter ? dlq : generation,
            body: JSON.stringify({ schema_version: 1, job_id: job }),
          },
        ],
      });
    const scheduled = () =>
      worker({
        source: "film-assets.scheduler",
        schema_version: 1,
        environment: "dev",
      });
    return { send, run, wake, scheduled };
  }

  it("routes dialogue through the Worker while a dispatch pause still repairs due refunds", async () => {
    const ready = (await admitted()).job;
    const first = (await begin(ready))!;
    expect(await record(ready, first, "usable", 5, 20)).toBe("metered");
    expect(await checkpoint(ready, first, 24000)).toBe("next_call");
    const expired = (await admitted()).job;
    await begin(expired);
    await owner.query(
      "UPDATE jobs SET lease_expires_at=now()-interval '1 minute' WHERE id=$1",
      [expired],
    );
    expect(
      (
        await runtime.query(
          "SELECT recover_dialogue_execution($1,15) AS result",
          [expired],
        )
      ).rows[0].result,
    ).toBe("reconciling");
    await owner.query(
      "UPDATE jobs SET resolution_deadline=now()-interval '1 second' WHERE id=$1",
      [expired],
    );
    const { wake, run, send, scheduled } = workerFixture();
    try {
      expect(await scheduled()).toMatchObject({
        status: "dispatch_maintenance",
      });
      expect(send).not.toHaveBeenCalled();
      expect(
        (await owner.query("SELECT status FROM jobs WHERE id=$1", [expired]))
          .rows[0].status,
      ).toBe("FAILED");
      expect(await wake(ready)).toEqual({ status: "fixture" });
      expect(run).toHaveBeenCalledWith(runtime, ready);
      expect(await wake(ready, true)).toEqual({ status: "REFUNDED" });
      expect(await wake(ready, true)).toEqual({ status: "TERMINAL" });
      expect(run).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("fences concurrent wake tickets and suppresses fresh wakes for disabled Gemini", async () => {
    const { job } = await admitted();
    const claim = async () =>
      (
        await runtime.query(
          "SELECT claim_dialogue_wake($1,60)::text AS ticket",
          [job],
        )
      ).rows[0].ticket as string | null;
    const [ticket] = (await Promise.all([claim(), claim()])).filter(Boolean);
    expect(ticket).toBeTruthy();
    await owner.query(
      "UPDATE jobs SET dispatch_retry_after=now()-interval '1 second' WHERE id=$1",
      [job],
    );
    const newer = await claim();
    expect(newer).toBeTruthy();
    expect(newer).not.toBe(ticket);
    const ack = async (value: string | null) =>
      (
        await runtime.query("SELECT record_dialogue_wake($1,$2) AS recorded", [
          job,
          value,
        ])
      ).rows[0].recorded;
    expect(await ack(ticket)).toBe(false);
    expect(await ack(newer)).toBe(true);
    await owner.query("UPDATE jobs SET dispatch_retry_after=NULL WHERE id=$1", [
      job,
    ]);
    await owner.query(
      "UPDATE provider_controls SET enabled=false WHERE provider='gemini'",
    );
    try {
      expect(await claim()).toBeNull();
    } finally {
      await owner.query(
        "UPDATE provider_controls SET enabled=true WHERE provider='gemini'",
      );
    }
    await runtime.query("SELECT resolve_dialogue_dead_letter($1)", [job]);
  });

  it("rotates a failing recovery behind other due jobs with a one-row batch", async () => {
    const first = (await admitted()).job;
    const second = (await admitted()).job;
    for (const id of [first, second]) {
      await owner.query(
        "UPDATE jobs SET dispatch_deadline=now()-interval '1 minute' WHERE id=$1",
        [id],
      );
    }
    expect(
      (
        await owner.query(
          "SELECT id FROM jobs WHERE id IN ($1,$2) ORDER BY updated_at,id",
          [first, second],
        )
      ).rows,
    ).toEqual([{ id: first }, { id: second }]);
    await owner.query(`CREATE FUNCTION fail_dialogue_release_fixture() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'injected refund failure'; END; $$;
      CREATE TRIGGER fail_dialogue_release_fixture BEFORE INSERT ON credit_ledger
        FOR EACH ROW WHEN (NEW.job_id='${first}'::uuid AND NEW.kind='RELEASE')
        EXECUTE FUNCTION fail_dialogue_release_fixture();`);
    const { wake, scheduled } = workerFixture();
    try {
      await expect(scheduled()).rejects.toThrow("Worker maintenance failed");
      expect(
        (await owner.query("SELECT status FROM jobs WHERE id=$1", [second]))
          .rows[0].status,
      ).toBe("ACCEPTED");
      expect(await scheduled()).toMatchObject({
        status: "dispatch_maintenance",
        dialogue: { refunded: 1 },
      });
      expect(
        (await owner.query("SELECT status FROM jobs WHERE id=$1", [first]))
          .rows[0].status,
      ).toBe("ACCEPTED");
      expect(
        (await owner.query("SELECT status FROM jobs WHERE id=$1", [second]))
          .rows[0].status,
      ).toBe("FAILED");
      await expect(wake(first, true)).rejects.toThrow(
        "Local dead-letter resolution failed",
      );
      expect(
        (
          await owner.query(
            "SELECT 1 FROM admin_audit WHERE action='JOB_DEAD_LETTER' AND target_id=$1",
            [first],
          )
        ).rowCount,
      ).toBe(0);
      await owner.query(
        "DROP TRIGGER fail_dialogue_release_fixture ON credit_ledger",
      );
      expect(await wake(first, true)).toEqual({ status: "REFUNDED" });
      expect(await wake(first, true)).toEqual({ status: "TERMINAL" });
    } finally {
      vi.unstubAllEnvs();
      await owner.query(
        "DROP TRIGGER IF EXISTS fail_dialogue_release_fixture ON credit_ledger; DROP FUNCTION fail_dialogue_release_fixture()",
      );
    }
  });

  it("audits and settles late confirmed provider expense after a single DLQ refund", async () => {
    const { job, app } = await admitted();
    const first = (await begin(job))!;
    expect(await record(job, first, "usable", 5, 20)).toBe("metered");
    expect(await checkpoint(job, first, 24000)).toBe("next_call");
    const middle = (await begin(job))!;
    expect(middle.ordinal).toBe(1);
    const shifted = await owner.query<{ month: string }>(
      `WITH previous AS (
        UPDATE job_attempts SET budget_month=(budget_month-interval '1 month')::date
          WHERE id=$1 RETURNING budget_month,actual_cost_micro_usd,exposure_micro_usd
      ), debited AS (
        UPDATE platform_budgets b SET committed_micro_usd=b.committed_micro_usd-p.actual_cost_micro_usd,
          reserved_micro_usd=b.reserved_micro_usd-p.exposure_micro_usd
        FROM previous p WHERE b.month=(p.budget_month+interval '1 month')::date RETURNING b.month
      ) INSERT INTO platform_budgets AS b(month,limit_micro_usd,committed_micro_usd,reserved_micro_usd)
      SELECT p.budget_month,10000000,p.actual_cost_micro_usd,p.exposure_micro_usd FROM previous p,debited
      ON CONFLICT (month) DO UPDATE SET committed_micro_usd=b.committed_micro_usd+excluded.committed_micro_usd,
        reserved_micro_usd=b.reserved_micro_usd+excluded.reserved_micro_usd RETURNING month::text`,
      [middle.attempt_id],
    );
    expect(
      (
        await runtime.query(
          "SELECT resolve_dialogue_dead_letter($1) AS outcome",
          [job],
        )
      ).rows[0].outcome,
    ).toBe("ACTIVE_LEASE");
    await owner.query(
      "UPDATE jobs SET lease_expires_at=now()-interval '1 second' WHERE id=$1",
      [job],
    );
    expect(
      (
        await runtime.query(
          "SELECT resolve_dialogue_dead_letter($1) AS outcome",
          [job],
        )
      ).rows[0].outcome,
    ).toBe("REFUNDED");
    const actor = (await app.get("/v1/me").expect(200)).body.id;
    const balance = async () =>
      (
        await owner.query<{ committed: string; reserved: string }>(
          `SELECT committed_micro_usd::text AS committed,reserved_micro_usd::text AS reserved
       FROM platform_budgets WHERE month=$1`,
          [shifted.rows[0].month],
        )
      ).rows[0];
    const before = await balance();
    const reconcile = (
      evidence: string,
      output = 20,
      attempt = first.attempt_id,
      pool = owner,
    ) =>
      pool.query(
        "SELECT reconcile_dialogue_cost($1,$2,$3,1,5,$4,$5) AS applied",
        [actor, job, attempt, output, evidence],
      );
    await expect(
      reconcile("forged:actor", 20, first.attempt_id, runtime),
    ).rejects.toMatchObject({ code: "42501" });
    expect(
      (await reconcile("wrong:attempt", 20, randomUUID())).rows[0].applied,
    ).toBe(false);
    const concurrent = await Promise.all([
      reconcile("accounting:fixture"),
      reconcile("accounting:fixture"),
    ]);
    expect(concurrent.map((entry) => entry.rows[0].applied)).toEqual([
      true,
      true,
    ]);
    expect(await balance()).toEqual({
      committed: String(BigInt(before.committed) + 365n),
      reserved: String(
        BigInt(before.reserved) - BigInt(middle.call.exposure_micro_usd),
      ),
    });
    expect((await reconcile("accounting:fixture", 21)).rows[0].applied).toBe(
      false,
    );
    await expect(
      runtime.query(
        `INSERT INTO admin_audit(actor_user_id,action,target_type,target_id,details)
        VALUES ($1,'DIALOGUE_COST_RECONCILED','dialogue_call',$2,'{"evidence_id":"other:evidence"}')`,
        [actor, first.attempt_id + ":1"],
      ),
    ).rejects.toMatchObject({
      code: "42501",
      message: "dialogue cost receipts require the reconciliation owner",
    });
    expect((await reconcile("other:evidence")).rows[0].applied).toBe(false);
    expect(
      (
        await owner.query(
          "SELECT actual_cost_micro_usd::text,exposure_micro_usd::text FROM job_attempts WHERE id=$1",
          [first.attempt_id],
        )
      ).rows[0],
    ).toEqual({ actual_cost_micro_usd: "730", exposure_micro_usd: "0" });
    expect(
      (
        await owner.query(
          "SELECT 1 FROM admin_audit WHERE action='DIALOGUE_COST_RECONCILED' AND target_id=$1",
          [first.attempt_id + ":1"],
        )
      ).rowCount,
    ).toBe(1);
    expect(
      (
        await owner.query(
          "SELECT kind FROM credit_ledger WHERE job_id=$1 ORDER BY id",
          [job],
        )
      ).rows,
    ).toEqual([{ kind: "RESERVE" }, { kind: "RELEASE" }]);
    expect(
      (
        await owner.query(
          "SELECT status,charged_credits FROM jobs WHERE id=$1",
          [job],
        )
      ).rows[0],
    ).toEqual({ status: "FAILED", charged_credits: null });
    expect(await checkWorkspaceInvariants(runtime)).toMatchObject({
      wallet_mismatches: 0,
      budget_mismatches: 0,
    });
  });

  it("records usage and pauses Gemini when a call exceeds the request cap even inside its reserve", async () => {
    const { job } = await admitted();
    const first = (await begin(job))!;
    const outputs = first.call.max_output_tokens + 1;
    expect(await record(job, first, "usable", 1, outputs)).toBe("refunded");
    expect(
      (
        await owner.query(
          "SELECT enabled, paused_reason FROM provider_controls WHERE provider='gemini'",
        )
      ).rows[0],
    ).toEqual({ enabled: false, paused_reason: "PROVIDER_COST_OVERAGE" });
    expect(
      (
        await owner.query(
          "SELECT actual_cost_micro_usd::text FROM job_attempts WHERE id=$1",
          [first.attempt_id],
        )
      ).rows[0],
    ).toEqual({ actual_cost_micro_usd: String(1 + outputs * 18) });
    expect(await checkWorkspaceInvariants(runtime)).toMatchObject({
      wallet_mismatches: 0,
      budget_mismatches: 0,
    });
  });
});
