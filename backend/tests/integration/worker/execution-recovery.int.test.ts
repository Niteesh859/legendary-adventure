import { afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  mockProvider,
  processMockGeneration,
  recoverMockExecutions,
} from "../../../src/modules/jobs/mock-execution.js";
import {
  processMockOutput,
  recoverMockOutputs,
} from "../../../src/modules/jobs/mock-output.js";
import {
  admitMock,
  age,
  assetsOf,
  attempt,
  budget,
  claimDirect,
  drain,
  execSettings,
  expectedCharge,
  expectHeld,
  expectRefunded,
  gate,
  job,
  ledger,
  makeOrg,
  memStore,
  outputKeys,
  parkLeftovers,
  runtime,
  scripted,
  spy,
  submitDirect,
  toReconciling,
  usePools,
  wallet,
  type MemStore,
} from "./fixtures.js";

usePools();
afterEach(parkLeftovers);

beforeAll(async () => {
  // Clear any backlog of expired leases left by earlier files, so that the
  // global scans reach this file's rows within the batch of 7.
  for (let i = 0; i < 10; i++) {
    const r = await recoverMockExecutions(runtime, 15, 7);
    if (r.requeued + r.reconciling + r.refunded + r.skipped === 0) break;
  }
});

/** Baseline V: a claimed job (attempt A PREPARED, token T) whose lease ran out a minute ago. */
async function baseline(opts: { submit?: boolean } = {}) {
  const org = await makeOrg(10);
  const { jobId, hold } = await admitMock(org);
  const { attempt: A, token: T } = await claimDirect(jobId, 180);
  if (opts.submit) await submitDirect(jobId, A, T);
  await age(jobId, "lease_expires_at", "1 minute");
  return { org, jobId, hold, A, T };
}

function recoverUntil(jobId: string, leaves: string) {
  return drain(
    () => recoverMockExecutions(runtime, 15, 7),
    async () => (await job(jobId)).status !== leaves,
  );
}

/**
 * RX-10's arrangement: a confirmed job whose files are stored but which is not
 * settled, because the store's read of K_wav answers undefined once during the check.
 */
async function storedButUnsettled() {
  const org = await makeOrg(10);
  const { jobId, hold } = await admitMock(org);
  const store = memStore();
  const publish = async (j: string, a: string, wav?: Buffer) => {
    const keys = outputKeys(org.orgId, j, a);
    // "During the check": once both files are stored, the next read of
    // K_wav answers undefined, then the read is restored.
    store.hook("read", keys.wav, async (fallthrough) => {
      if (!store.objects.has(keys.manifest)) return fallthrough();
      store.hook("read", keys.wav, undefined);
      return undefined;
    });
    await processMockOutput(runtime, async () => store, j, 180, a, wav);
  };
  await processMockGeneration(
    runtime,
    jobId,
    mockProvider,
    execSettings(),
    publish,
    () => {},
  ).catch(() => {});
  const j = await job(jobId);
  const A = j.current_attempt_id!;
  const usage = (await attempt(A)).usage as {
    input_units: string;
    output_ms: string;
  };
  return {
    org,
    jobId,
    hold,
    A,
    store,
    keys: outputKeys(org.orgId, jobId, A),
    C: await expectedCharge(jobId, {
      U: usage.input_units,
      D: usage.output_ms,
    }),
  };
}

const recoverOutputs = (store: MemStore) =>
  recoverMockOutputs(runtime, async () => store, 180, 7);

describe("recoverMockExecutions and recoverMockOutputs", () => {
  it("RX-01 a lease that expired before submission puts the job back to waiting", async () => {
    const { org, jobId, hold, A } = await baseline();

    const results = await recoverUntil(jobId, "PROCESSING");

    expect(await job(jobId)).toMatchObject({
      status: "ACCEPTED",
      current_attempt_id: null,
      execution_token: null,
      lease_expires_at: null,
      dispatch_retry_after: null,
    });
    const at = await attempt(A);
    expect(at.phase).toBe("PREPARED");
    expect(at.finished_at).not.toBeNull();
    expect(at.failure_code).toBe("EXECUTION_LEASE_EXPIRED");
    await expectHeld(org, jobId, hold);
    expect(results.some((r) => r.requeued >= 1)).toBe(true);
  });

  it("RX-02 a lease that expired before submission, past the dispatch deadline, is refunded", async () => {
    const { org, jobId, hold, A } = await baseline();
    await age(jobId, "dispatch_deadline", "3650 days");

    await recoverUntil(jobId, "PROCESSING");

    await expectRefunded(org, jobId, hold, {
      internal: "DISPATCH_DEADLINE_EXCEEDED",
      reason: "DISPATCH_DEADLINE_EXCEEDED",
      cleared: true,
    });
    expect((await attempt(A)).failure_code).toBe("EXECUTION_LEASE_EXPIRED");
  });

  it("RX-04 a lease that expired after submission makes the job RECONCILING from the old lease end", async () => {
    const { org, jobId, hold, A } = await baseline({ submit: true });
    const L = (await job(jobId)).lease_expires_at!;
    const exposure = (await attempt(A)).exposure_micro_usd;
    const b1 = await budget();

    await recoverUntil(jobId, "PROCESSING");

    const j = await job(jobId);
    expect(j.status).toBe("RECONCILING");
    expect(j.execution_token).toBeNull();
    expect(j.lease_expires_at).toBeNull();
    expect(j.resolution_deadline?.getTime()).toBe(L.getTime() + 15 * 60_000);
    expect(await attempt(A)).toMatchObject({
      phase: "UNKNOWN",
      cost_status: "UNKNOWN",
      failure_code: "PROVIDER_OUTCOME_UNKNOWN",
      exposure_micro_usd: exposure,
    });
    expect(await budget()).toEqual(b1);
    expect((await ledger(jobId)).filter((r) => r.kind === "RELEASE")).toEqual(
      [],
    );
    expect((await job(jobId)).reserved_credits).toBe(String(hold));
    expect(await wallet(org.orgId)).toEqual({
      available: String(10 - hold),
      reserved: String(hold),
    });
  });

  it("RX-06 a RECONCILING job past its resolution deadline is refunded, and the attempt is unchanged", async () => {
    const org = await makeOrg(10);
    const { jobId, hold } = await admitMock(org);
    const E = (await job(jobId)).billing_details
      .estimated_provider_micro_usd as string;
    await processMockGeneration(
      runtime,
      jobId,
      scripted({ kind: "unknown" }),
      execSettings(),
      spy<[string, string, Buffer?]>(),
      () => {},
    );
    const A = (await job(jobId)).current_attempt_id!;
    await age(jobId, "resolution_deadline", "1 minute");
    const b1 = await budget();

    await recoverUntil(jobId, "RECONCILING");

    await expectRefunded(org, jobId, hold, {
      internal: "RECONCILIATION_DEADLINE_EXCEEDED",
      reason: "RECONCILIATION_DEADLINE_EXCEEDED",
      cleared: true,
    });
    expect(await attempt(A)).toMatchObject({
      phase: "UNKNOWN",
      exposure_micro_usd: E,
    });
    expect(await budget()).toEqual(b1);
  });

  it("RX-07 two recovery runs at once refund once", async () => {
    const { org, jobId } = await baseline();
    await age(jobId, "dispatch_deadline", "3650 days");

    const results = await Promise.allSettled([
      recoverMockExecutions(runtime, 15, 7),
      recoverMockExecutions(runtime, 15, 7),
    ]);

    expect(results.map((r) => r.status)).toEqual(["fulfilled", "fulfilled"]);
    expect(
      (await ledger(jobId)).filter((r) => r.kind === "RELEASE"),
    ).toHaveLength(1);
    expect((await job(jobId)).status).toBe("FAILED");
    expect(await wallet(org.orgId)).toEqual({
      available: "10",
      reserved: "0",
    });
  });

  it("RX-08 the old worker cannot submit after its job was requeued", async () => {
    const { jobId, A, T } = await baseline();
    await recoverUntil(jobId, "PROCESSING");
    const attemptBefore = await attempt(A);
    const b0 = await budget();

    const snapshot = await submitDirect(jobId, A, T);

    expect(snapshot).toBeNull();
    expect(await budget()).toEqual(b0);
    expect(await attempt(A)).toEqual(attemptBefore);
    expect((await job(jobId)).status).toBe("ACCEPTED");
    const again = await claimDirect(jobId);
    expect(again.attempt).not.toBe(A);
    expect(again.token).not.toBe(T);
  });

  it("RX-10 output recovery settles a confirmed job from the stored files", async () => {
    const { jobId, store, keys, C } = await storedButUnsettled();
    expect(store.objects.has(keys.wav)).toBe(true);
    expect(store.objects.has(keys.manifest)).toBe(true);
    expect((await job(jobId)).status).toBe("RECONCILING");

    const results = await drain(
      () => recoverOutputs(store),
      async () => (await job(jobId)).status === "COMPLETED",
    );

    const j = await job(jobId);
    expect(j.status).toBe("COMPLETED");
    expect(j.charged_credits).toBe(String(C));
    expect(
      (await ledger(jobId)).filter((r) => r.kind === "SETTLE"),
    ).toHaveLength(1);
    expect(await assetsOf(jobId)).toHaveLength(1);
    expect(j.execution_token).toBeNull();
    expect(results.some((r) => r.completed >= 1)).toBe(true);
  });

  it("RX-11 output recovery with no stored files leaves the job alone and clears its claim", async () => {
    const org = await makeOrg(10);
    const { jobId } = await admitMock(org);
    const { attemptId } = await toReconciling(jobId, mockProvider);
    const keys = outputKeys(org.orgId, jobId, attemptId);
    const store = memStore();

    await recoverOutputs(store);

    // toReconciling already leaves token and lease null, so the state checks
    // below hold even if the scan never reaches this job. The store read of
    // this job's manifest proves the act claimed the job (a read happens only
    // after claim_mock_output succeeds) and found nothing.
    expect(store.calls.read).toContain(keys.manifest);
    expect(store.calls.read).not.toContain(keys.wav);
    const j = await job(jobId);
    expect(j.status).toBe("RECONCILING");
    expect(j.execution_token).toBeNull();
    expect(j.lease_expires_at).toBeNull();
    expect((await ledger(jobId)).filter((r) => r.kind === "SETTLE")).toEqual(
      [],
    );
  });

  it("RX-13 two output recoveries at once settle once", async () => {
    const { jobId, store, keys } = await storedButUnsettled();
    const g = gate();
    store.gate("read", keys.manifest, g);

    const first = recoverOutputs(store);
    const entered = await Promise.race([
      g.entered.then(() => true),
      first.then(
        () => false,
        () => false,
      ),
    ]);
    expect(entered).toBe(true);
    const second = recoverOutputs(store);
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      second.then(
        () => {},
        () => {},
      ),
      new Promise((resolve) => (timer = setTimeout(resolve, 2000))),
    ]);
    clearTimeout(timer);
    g.open();
    await Promise.allSettled([first, second]);

    expect(
      (await ledger(jobId)).filter((r) => r.kind === "SETTLE"),
    ).toHaveLength(1);
    expect(await assetsOf(jobId)).toHaveLength(1);
    expect((await job(jobId)).status).toBe("COMPLETED");
  });
});
