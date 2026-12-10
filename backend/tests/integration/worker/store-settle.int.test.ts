import { describe, expect, it } from "vitest";
import { mockWav } from "../../../src/modules/audio/mock-wav.js";
import {
  mockProvider,
  type MockOutcome,
} from "../../../src/modules/jobs/mock-execution.js";
import { processMockOutput } from "../../../src/modules/jobs/mock-output.js";
import {
  admitMock,
  age,
  assetsOf,
  attempt,
  budget,
  expectedCharge,
  gate,
  job,
  ledger,
  makeOrg,
  memStore,
  outputKeys,
  owner,
  reservation,
  runtime,
  scripted,
  sha256,
  toReconciling,
  usePools,
  wallet,
  type MemStore,
  type Org,
} from "./fixtures.js";

usePools();

/** Baseline V: a funded org, an admitted job taken to RECONCILING with mockProvider, and an empty store. */
async function baseline(p = mockProvider) {
  const org = await makeOrg(10);
  const { jobId, hold } = await admitMock(org);
  const { attemptId } = await toReconciling(jobId, p);
  const usage = (await attempt(attemptId)).usage as {
    input_units: string;
    output_ms: string;
  };
  const U = usage.input_units;
  const D = Number(usage.output_ms);
  const keys = outputKeys(org.orgId, jobId, attemptId);
  return {
    org,
    jobId,
    hold,
    A: attemptId,
    U,
    D,
    keys,
    store: memStore(),
    C: await expectedCharge(jobId, { U, D }),
  };
}

const output = (store: MemStore, jobId: string, A: string) =>
  processMockOutput(runtime, async () => store, jobId, 180, A);

async function settleRows(jobId: string) {
  return (await ledger(jobId)).filter((r) => r.kind === "SETTLE");
}

async function expectNothingSettled(org: Org, jobId: string, hold: number) {
  expect(await settleRows(jobId)).toEqual([]);
  expect(await assetsOf(jobId)).toEqual([]);
  expect(await wallet(org.orgId)).toEqual({
    available: String(10 - hold),
    reserved: String(hold),
  });
}

async function claimOutput(jobId: string, A: string) {
  const { rows } = await runtime.query<{ evidence: unknown }>(
    "SELECT claim_mock_output($1,$2,$3) AS evidence",
    [jobId, A, 180],
  );
  return rows[0].evidence;
}

function settle(
  jobId: string,
  A: string,
  token: string,
  bytes: number,
  checksum: string,
  D: number,
) {
  return runtime
    .query<{
      ok: boolean;
    }>("SELECT settle_mock_output($1,$2,$3,$4,$5,$6) AS ok", [
      jobId,
      A,
      token,
      bytes,
      checksum,
      D,
    ])
    .then((r) => r.rows[0].ok);
}

describe("processMockOutput and settle_mock_output", () => {
  it("SO-01 stores and checks the files, then charges and completes the job together", async () => {
    const { org, jobId, hold, A, D, keys, store, C } = await baseline();
    const b0 = await budget();

    await output(store, jobId, A);

    const wav = store.objects.get(keys.wav);
    const man = store.objects.get(keys.manifest);
    expect(wav?.bytes.length).toBe(44 + 16 * D);
    expect(wav?.bytes.equals(mockWav(D))).toBe(true);
    expect(wav?.contentType).toBe("audio/wav");
    expect(man?.contentType).toBe("application/json");
    const manifest = JSON.parse(man!.bytes.toString("utf8"));
    expect(manifest.evidence.attempt_id).toBe(A);
    expect(String(manifest.evidence.reserved_credits)).toBe(String(hold));
    expect(manifest.wav.sha256).toBe(sha256(wav!.bytes));
    expect(await wallet(org.orgId)).toEqual({
      available: String(10 - C),
      reserved: "0",
    });
    expect(await reservation(jobId)).toMatchObject({
      status: "SETTLED",
      settled_amount: String(C),
    });
    const settles = await settleRows(jobId);
    expect(settles).toHaveLength(1);
    expect(settles[0]).toMatchObject({
      available_delta: String(hold - C),
      reserved_delta: String(-hold),
      operation_key: "settle:" + jobId,
      actor_type: "SYSTEM",
      reason_code: "VERIFIED_WAV",
    });
    const assets = await assetsOf(jobId);
    expect(assets).toHaveLength(1);
    expect(assets[0]).toMatchObject({
      media_type: "audio",
      s3_key: keys.wav,
      title: "Generated speech",
      mime_type: "audio/wav",
      bytes: String(wav!.bytes.length),
      checksum_sha256: sha256(wav!.bytes),
      details: {
        duration_ms: D,
        sample_rate_hz: 8000,
        channels: 1,
        bits_per_sample: 16,
      },
    });
    expect(await attempt(A)).toMatchObject({
      result_s3_key: keys.wav,
      manifest_s3_key: keys.manifest,
    });
    const j = await job(jobId);
    expect(j).toMatchObject({
      status: "COMPLETED",
      charged_credits: String(C),
      execution_token: null,
      lease_expires_at: null,
      dispatch_retry_after: null,
    });
    expect(j.finished_at).not.toBeNull();
    expect(await budget()).toEqual(b0);
  });

  it("SO-02 caps the charge at the hold", async () => {
    const org = await makeOrg(10);
    const { jobId, hold } = await admitMock(org);
    const b = (await job(jobId)).billing_details;
    const { attemptId: A } = await toReconciling(
      jobId,
      scripted({
        kind: "confirmed",
        actualMicroUsd: b.estimated_provider_micro_usd as string,
        usage: {
          input_units: b.estimated_input_units as string,
          output_ms: "60000",
        },
      } satisfies MockOutcome),
    );
    const store = memStore();
    const keys = outputKeys(org.orgId, jobId, A);

    await output(store, jobId, A);

    expect(
      await expectedCharge(jobId, {
        U: b.estimated_input_units as string,
        D: 60000,
      }),
    ).toBe(hold);
    expect(store.objects.get(keys.wav)?.bytes.equals(mockWav(60000))).toBe(
      true,
    );
    const settles = await settleRows(jobId);
    expect(settles).toHaveLength(1);
    expect(settles[0]).toMatchObject({
      available_delta: "0",
      reserved_delta: String(-hold),
    });
    expect(await wallet(org.orgId)).toEqual({
      available: String(10 - hold),
      reserved: "0",
    });
    expect((await job(jobId)).charged_credits).toBe(String(hold));
  });

  it("SO-03 two output runs for the same job at once: one claim and one settlement", async () => {
    const { org, jobId, hold, A, keys, store, C } = await baseline();
    const g = gate();
    store.gate("put", keys.wav, g);

    const first = output(store, jobId, A);
    const second = output(store, jobId, A);
    const runs = [first, second].map((p) =>
      p.then(
        () => {},
        () => {},
      ),
    );
    await g.entered;
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      Promise.race(runs),
      new Promise((resolve) => (timer = setTimeout(resolve, 2000))),
    ]);
    clearTimeout(timer);
    g.open();
    await Promise.allSettled([first, second]);

    expect(await settleRows(jobId)).toHaveLength(1);
    expect(await assetsOf(jobId)).toHaveLength(1);
    expect(await wallet(org.orgId)).toEqual({
      available: String(10 - C),
      reserved: "0",
    });
    expect(hold).toBeGreaterThanOrEqual(C);
    expect(store.calls.put.filter((k) => k === keys.wav)).toHaveLength(1);
  });

  it("SO-04 two settlements at once with the same token: one wins", async () => {
    const { org, jobId, A, D, C } = await baseline();
    await claimOutput(jobId, A);
    const T = (await job(jobId)).execution_token!;
    const wav = mockWav(D);

    const results = await Promise.all([
      settle(jobId, A, T, wav.length, sha256(wav), D),
      settle(jobId, A, T, wav.length, sha256(wav), D),
    ]);

    expect([...results].sort()).toEqual([false, true]);
    expect(await settleRows(jobId)).toHaveLength(1);
    expect(await assetsOf(jobId)).toHaveLength(1);
    expect(await wallet(org.orgId)).toEqual({
      available: String(10 - C),
      reserved: "0",
    });
    expect((await reservation(jobId)).status).toBe("SETTLED");
  });

  it("SO-05 a settlement replayed after completion changes nothing", async () => {
    const { org, jobId, A, D, keys, store } = await baseline();
    let lastToken: string | null = null;
    store.hook("read", keys.manifest, async (fallthrough) => {
      lastToken = (await job(jobId)).execution_token;
      return fallthrough();
    });
    await output(store, jobId, A);
    const wav = store.objects.get(keys.wav)!.bytes;
    const ledgerBefore = await ledger(jobId);
    const walletBefore = await wallet(org.orgId);
    const jobBefore = await job(jobId);
    expect(lastToken).not.toBeNull();

    const ok = await settle(jobId, A, lastToken!, wav.length, sha256(wav), D);

    expect(ok).toBe(false);
    expect(await ledger(jobId)).toEqual(ledgerBefore);
    expect(await wallet(org.orgId)).toEqual(walletBefore);
    expect(await assetsOf(jobId)).toHaveLength(1);
    expect(await job(jobId)).toEqual(jobBefore);
  });

  it("SO-06 a worker whose output lease ran out cannot settle", async () => {
    const { org, jobId, hold, A, keys, store } = await baseline();
    const g = gate();
    store.gate("read", keys.wav, g);

    const run = output(store, jobId, A);
    await g.entered;
    await age(jobId, "lease_expires_at", "1 second");
    g.open();
    await run.catch(() => {});

    await expectNothingSettled(org, jobId, hold);
    const j = await job(jobId);
    expect(j.status).toBe("RECONCILING");
    expect(j.execution_token).toBeNull();
    expect(j.lease_expires_at).toBeNull();
  });

  it("SO-07 a second claimant after the lease ran out fences out the first", async () => {
    const { org, jobId, hold, A, D, keys, store } = await baseline();
    const g = gate();
    store.gate("read", keys.wav, g);

    const run = output(store, jobId, A);
    await g.entered;
    await age(jobId, "lease_expires_at", "1 second");
    await claimOutput(jobId, A);
    const T2 = (await job(jobId)).execution_token!;
    g.open();
    await run.catch(() => {});

    await expectNothingSettled(org, jobId, hold);
    const j = await job(jobId);
    expect(j.status).toBe("RECONCILING");
    expect(j.execution_token).toBe(T2);
    const wav = store.objects.get(keys.wav)!.bytes;
    expect(await settle(jobId, A, T2, wav.length, sha256(wav), D)).toBe(true);
  });

  it("SO-08 a failed store write releases the claim and moves no money", async () => {
    const { org, jobId, hold, A, keys, store } = await baseline();
    store.fail("put", keys.wav, new Error("S3 unavailable"));

    const result = await output(store, jobId, A).then(
      () => "resolved",
      () => "rejected",
    );

    expect(result).toBe("rejected");
    const j = await job(jobId);
    expect(j.status).toBe("RECONCILING");
    expect(j.execution_token).toBeNull();
    expect(j.lease_expires_at).toBeNull();
    await expectNothingSettled(org, jobId, hold);
  });

  it("SO-09 a reservation that no longer matches makes the whole settlement fail", async () => {
    const { org, jobId, hold, A, store } = await baseline();
    let result: unknown;
    try {
      await owner.query(
        "UPDATE credit_reservations SET authorized_amount=$2 WHERE job_id=$1",
        [jobId, hold + 1],
      );

      result = await output(store, jobId, A).then(
        () => "resolved",
        (error: Error) => error,
      );
    } finally {
      await owner.query(
        "UPDATE credit_reservations SET authorized_amount=$2 WHERE job_id=$1",
        [jobId, hold],
      );
    }

    expect(result).toBeInstanceOf(Error);
    const messages: string[] = [];
    for (
      let e = result as Error | undefined;
      e;
      e = e.cause as Error | undefined
    )
      messages.push(String(e.message));
    expect(messages.join(" | ")).toContain("invalid settlement reservation");
    await expectNothingSettled(org, jobId, hold);
    expect(await attempt(A)).toMatchObject({
      result_s3_key: null,
      manifest_s3_key: null,
    });
    const j = await job(jobId);
    expect(j.status).toBe("RECONCILING");
    expect(j.execution_token).toBeNull();
  });
});
