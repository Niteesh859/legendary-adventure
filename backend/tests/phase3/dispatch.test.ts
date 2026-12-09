import { randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import {
  CreateQueueCommand,
  DeleteMessageCommand,
  DeleteQueueCommand,
  ReceiveMessageCommand,
  type SQSClient,
} from "@aws-sdk/client-sqs";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import type { Pool } from "pg";
import request from "supertest";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { disposablePool } from "../../scripts/local-target.js";
import { createApp } from "../../src/app.js";
import { createPool } from "../../src/database/client.js";
import {
  generationSender,
  localSqs,
} from "../../src/integrations/aws/local-generation-queue.js";
import {
  dispatchAcceptedJob,
  repairAcceptedJobs,
  type SendGeneration,
} from "../../src/modules/jobs/dispatch.js";

const database = "dispatch_test_" + randomBytes(8).toString("hex");
const queueName = "dispatch-test-" + randomUUID();
const issuer = "http://127.0.0.1:5001";
const scope = "film-assets/access";
const pricing = {
  schema_version: 1,
  voices: ["mock-narrator"],
  max_input_bytes: 4096,
  max_output_ms: 120_000,
  input_credits_per_thousand: "3",
  input_micro_usd_per_thousand: "7",
  fixed_fee_credits: "0",
  fixed_fee_micro_usd: "2",
  reservation_buffer_bps: 2_500,
};

let marker: Pool;
let db: Pool;
let sqs: SQSClient;
let queueUrl: string | undefined;
let createdDatabase = false;
let admin: ReturnType<typeof appFor>;

function appFor(sub: string, send?: SendGeneration) {
  return request(
    createApp(() => {}, {
      pool: db,
      issuer,
      clientId: "film-local",
      scope,
      currentClaims: () => ({
        iss: issuer,
        sub,
        client_id: "film-local",
        token_use: "access",
        scope,
      }),
      admission: async () => ({
        settings: {
          JOB_DISPATCH_DEADLINE_MINUTES: 30,
          MAX_RECONCILING_JOBS_PER_ORG: 2,
        },
        digests: { current: 1, keys: new Map([[1, Buffer.alloc(32, 3)]]) },
      }),
      dispatch:
        send &&
        (async (pool, org_id, job_id) => {
          const outcome = await dispatchAcceptedJob(
            pool,
            { org_id, job_id },
            send,
            60,
          );
          if (outcome === "deferred")
            throw new Error("Generation send deferred");
        }),
    }),
  );
}

beforeAll(async () => {
  marker = await disposablePool();
  expect(
    (await marker.query("SHOW server_version_num")).rows[0].server_version_num,
  ).toBe("170007");
  await marker.query(`CREATE DATABASE "${database}" TEMPLATE template0`);
  createdDatabase = true;
  db = createPool(
    "postgres://film_local:film_local@127.0.0.1:55433/" + database,
  );
  await migrate(drizzle(db), {
    migrationsFolder: fileURLToPath(new URL("../../drizzle/", import.meta.url)),
  });
  await db.query(
    "INSERT INTO provider_controls(provider,enabled) VALUES ('mock',true)",
  );
  const rule = (
    await db.query(
      `INSERT INTO pricing_rules(service,provider,model,billing_unit,enabled)
     VALUES ('tts','mock','mock-dispatch','PER_OUTPUT_MINUTE',true) RETURNING id`,
    )
  ).rows[0].id;
  await db.query(
    `INSERT INTO pricing_rule_ledger(pricing_rule_id,version,credits_per_unit,
        output_ms_per_input_token,provider_cost_micro_usd_per_unit,estimation_policy)
      VALUES ($1,1,60,20,300,$2)`,
    [rule, pricing],
  );
  admin = appFor("dispatch-admin");
  const profile = await admin.get("/v1/me").expect(200);
  await db.query("INSERT INTO platform_admins(user_id) VALUES ($1)", [
    profile.body.id,
  ]);
  sqs = await localSqs(
    "host",
    fileURLToPath(new URL("../../../.phase1b/emulator-home/", import.meta.url)),
  );
  queueUrl = (await sqs.send(new CreateQueueCommand({ QueueName: queueName })))
    .QueueUrl;
  expect(queueUrl).toMatch(/^https:\/\/127\.0\.0\.1:9297\//);
}, 15_000);

afterAll(async () => {
  try {
    if (queueUrl)
      await sqs.send(new DeleteQueueCommand({ QueueUrl: queueUrl }));
  } finally {
    sqs?.destroy();
    await db?.end();
    try {
      if (createdDatabase) await marker.query(`DROP DATABASE "${database}"`);
    } finally {
      await marker?.end();
    }
  }
});

const send = generationSender(async () => sqs, queueName);
const payload = {
  service: "tts",
  model: "mock-dispatch",
  input: { text: "Dispatch fixture", voice_id: "mock-narrator" },
  max_authorized_credits: "3",
};

async function fixture(sendForRequest?: SendGeneration) {
  const app = appFor(randomUUID(), sendForRequest);
  const org = (await app.get("/v1/me").expect(200)).body.org_id as string;
  await admin
    .post("/v1/admin/orgs/" + org + "/credits/grants")
    .set("Idempotency-Key", "fund")
    .send({ credits: "10", reason: "Dispatch fixture" })
    .expect(200);
  const submit = () =>
    app
      .post("/v1/orgs/" + org + "/jobs")
      .set("Idempotency-Key", "dispatch-job")
      .send(payload)
      .expect(202);
  return { org, submit };
}

async function state(job: string) {
  return (
    await db.query(
      `SELECT j.status,j.last_dispatch_at,j.dispatch_retry_after,r.status AS hold,
            a.available::text,a.reserved::text
       FROM jobs j JOIN credit_reservations r ON r.job_id=j.id
       JOIN credit_accounts a ON a.org_id=j.org_id WHERE j.id=$1`,
      [job],
    )
  ).rows[0];
}

async function receive(job: string) {
  const { Messages } = await sqs.send(
    new ReceiveMessageCommand({
      QueueUrl: queueUrl,
      WaitTimeSeconds: 1,
      MaxNumberOfMessages: 1,
    }),
  );
  expect(Messages).toHaveLength(1);
  const [message] = Messages!;
  expect(JSON.parse(message.Body!)).toEqual({ schema_version: 1, job_id: job });
  await sqs.send(
    new DeleteMessageCommand({
      QueueUrl: queueUrl,
      ReceiptHandle: message.ReceiptHandle,
    }),
  );
}

async function elapsedCooldown(job: string) {
  await db.query(
    "UPDATE jobs SET dispatch_retry_after=now()-interval '1 second' WHERE id=$1",
    [job],
  );
}

test("sends after commit and leaves matching replays without side effects", async () => {
  const initial = vi.fn<SendGeneration>(async (job) => {
    expect(await state(job)).toMatchObject({
      status: "ACCEPTED",
      last_dispatch_at: null,
      hold: "RESERVED",
      available: "7",
      reserved: "3",
    });
    await send(job);
    await receive(job);
  });
  const account = await fixture(initial);
  const first = (await account.submit()).body;
  expect((await state(first.job_id)).last_dispatch_at).toBeInstanceOf(Date);
  expect((await account.submit()).body).toEqual(first);
  expect(initial).toHaveBeenCalledTimes(1);
});

test("failed send retains 202 and overlapping repairs deliver once per cooldown", async () => {
  const down = vi
    .fn<SendGeneration>()
    .mockRejectedValue(new Error("Injected transport failure"));
  const account = await fixture(down);
  const { job_id } = (await account.submit()).body;
  expect(await state(job_id)).toMatchObject({
    last_dispatch_at: null,
    hold: "RESERVED",
  });
  expect(await repairAcceptedJobs(db, send, 60, 5)).toMatchObject({ sent: 0 });
  await elapsedCooldown(job_id);
  expect(await repairAcceptedJobs(db, undefined, 60, 5)).toMatchObject({
    sent: 0,
  });
  await db.query(
    "UPDATE provider_controls SET enabled=false WHERE provider='mock'",
  );
  try {
    expect(await repairAcceptedJobs(db, send, 60, 5)).toMatchObject({
      sent: 0,
    });
  } finally {
    await db.query(
      "UPDATE provider_controls SET enabled=true WHERE provider='mock'",
    );
  }
  const attempts = await Promise.all(
    Array.from({ length: 4 }, () => repairAcceptedJobs(db, send, 60, 5)),
  );
  expect(attempts.reduce((count, run) => count + run.sent, 0)).toBe(1);
  await receive(job_id);
  expect((await state(job_id)).last_dispatch_at).toBeInstanceOf(Date);
  expect(down).toHaveBeenCalledTimes(1);
});

test("a sent message with unrecorded success can be delivered again and a stale acknowledgment is fenced", async () => {
  const account = await fixture(async (job) => {
    await send(job);
    throw new Error("Injected loss of the send result");
  });
  const { job_id } = (await account.submit()).body;
  await receive(job_id);
  const { ticket } = (
    await db.query(
      "SELECT dispatch_retry_after::text AS ticket FROM jobs WHERE id=$1",
      [job_id],
    )
  ).rows[0];
  expect((await state(job_id)).last_dispatch_at).toBeNull();
  await elapsedCooldown(job_id);
  expect(await repairAcceptedJobs(db, send, 60, 5)).toMatchObject({ sent: 1 });
  await receive(job_id);
  expect(
    (
      await db.query("SELECT record_mock_dispatch($1,$2,$3,60) AS recorded", [
        account.org,
        job_id,
        ticket,
      ])
    ).rows[0].recorded,
  ).toBe(false);
});

test("a release write failure rolls back and concurrent paused sweeps refund once", async () => {
  const account = await fixture();
  const { job_id } = (await account.submit()).body;
  await db.query(
    "UPDATE jobs SET dispatch_deadline=now()-interval '1 second' WHERE id=$1",
    [job_id],
  );
  await db.query(`
    CREATE FUNCTION reject_release() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'Injected release failure'; END; $$;
    CREATE TRIGGER inject_release_error BEFORE INSERT ON credit_ledger
      FOR EACH ROW WHEN (NEW.kind='RELEASE') EXECUTE FUNCTION reject_release();
  `);
  try {
    await expect(repairAcceptedJobs(db, undefined, 60, 5)).rejects.toThrow(
      "Dispatch maintenance database operation failed",
    );
    expect(await state(job_id)).toMatchObject({
      status: "ACCEPTED",
      hold: "RESERVED",
      available: "7",
      reserved: "3",
    });
  } finally {
    await db.query("DROP TRIGGER inject_release_error ON credit_ledger");
  }

  const runs = await Promise.all(
    Array.from({ length: 4 }, () => repairAcceptedJobs(db, undefined, 60, 5)),
  );
  expect(runs.reduce((count, run) => count + run.expired, 0)).toBe(1);
  expect(await state(job_id)).toMatchObject({
    status: "FAILED",
    hold: "RELEASED",
    available: "10",
    reserved: "0",
  });
  expect(
    (
      await db.query(
        "SELECT kind,reason_code FROM credit_ledger WHERE job_id=$1 ORDER BY id",
        [job_id],
      )
    ).rows,
  ).toEqual([
    { kind: "RESERVE", reason_code: null },
    { kind: "RELEASE", reason_code: "DISPATCH_DEADLINE_EXCEEDED" },
  ]);
  expect((await account.submit()).body).toMatchObject({
    job_id,
    status: "FAILED",
    settlement_status: "RELEASED",
  });
});
