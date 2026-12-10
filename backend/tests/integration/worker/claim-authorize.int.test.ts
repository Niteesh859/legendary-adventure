import type { request } from "node:https";
import { describe, expect, it } from "vitest";
import { geminiTts } from "../../../src/integrations/gemini/tts.js";
import {
  mockProvider,
  processMockGeneration,
} from "../../../src/modules/jobs/mock-execution.js";
import {
  admitGemini,
  admitMock,
  age,
  attempt,
  attemptsOf,
  budget,
  claimDirect,
  dbNow,
  execSettings,
  expectRefunded,
  gate,
  job,
  ledger,
  makeOrg,
  near,
  owner,
  recording,
  reservation,
  runtime,
  spy,
  submitDirect,
  useGemini,
  usePools,
  wallet,
  withBudgetLimit,
  withProvider,
  type BudgetRow,
  type Org,
} from "./fixtures.js";

usePools();

function spies() {
  return {
    publish: spy<[string, string, Buffer?]>(),
    incident: spy<[string, string]>(),
  };
}

/** Waits for p for at most ms; used to bound a wait that should end on its own. */
async function within<T>(p: Promise<T>, ms: number) {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<{ done: false; value?: undefined }>((resolve) => {
    timer = setTimeout(() => resolve({ done: false }), ms);
  });
  try {
    return await Promise.race([
      p.then((value) => ({ done: true as const, value })),
      timeout,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

const E = async (jobId: string) =>
  BigInt(
    (await job(jobId)).billing_details.estimated_provider_micro_usd as string,
  );

/** "Refunded with reason R" for Function 17. */
async function expectRefundedWith(
  org: Org,
  jobId: string,
  hold: number,
  reason: string,
  b0: BudgetRow,
) {
  const attempts = await attemptsOf(jobId);
  expect(attempts).toHaveLength(1);
  expect(attempts[0]).toMatchObject({
    phase: "PREPARED",
    cost_status: "NONE",
    failure_code: reason,
  });
  expect(attempts[0].finished_at).not.toBeNull();
  await expectRefunded(org, jobId, hold, { internal: reason, reason });
  expect(await budget()).toEqual(b0);
}

describe("processMockGeneration: claim and authorization", () => {
  it("CX-01 commits the claim and the authorization before the provider is called", async () => {
    const org = await makeOrg(10);
    const { jobId } = await admitMock(org);
    const e = await E(jobId);
    const { publish, incident } = spies();
    const g = gate();
    const provider = recording(mockProvider, g);
    const b0 = await budget();

    const run = processMockGeneration(
      runtime,
      jobId,
      provider,
      execSettings(),
      publish,
      incident,
    );
    await g.entered;
    const attempts = await attemptsOf(jobId);
    const j = await job(jobId);
    const during = await budget();
    const now = await dbNow();
    g.open();
    const answer = await run;

    expect(attempts).toHaveLength(1);
    expect(attempts[0]).toMatchObject({
      phase: "SUBMITTING",
      cost_status: "EXPOSED",
      budget_month: b0.month,
      exposure_micro_usd: String(e),
      estimated_cost_micro_usd: String(e),
    });
    expect(attempts[0].submitted_at).not.toBeNull();
    expect(j.status).toBe("PROCESSING");
    expect(j.current_attempt_id).toBe(attempts[0].id);
    expect(j.execution_token).not.toBeNull();
    near(j.lease_expires_at, new Date(now.getTime() + 180_000));
    expect(BigInt(during.reserved_micro_usd)).toBe(
      BigInt(b0.reserved_micro_usd) + e,
    );
    expect(provider.snapshots).toEqual([j.billing_details]);
    expect(answer).toBe("recorded");
  });

  it("CX-02 two deliveries of the same message at once: one claim and one provider call", async () => {
    const org = await makeOrg(10);
    const { jobId } = await admitMock(org);
    const e = await E(jobId);
    const g = gate();
    const provider = recording(mockProvider, g);
    const b0 = await budget();
    const s1 = spies();
    const s2 = spies();

    const first = processMockGeneration(
      runtime,
      jobId,
      provider,
      execSettings(),
      s1.publish,
      s1.incident,
    );
    const second = processMockGeneration(
      runtime,
      jobId,
      provider,
      execSettings(),
      s2.publish,
      s2.incident,
    );
    await g.entered;
    const early = await within(Promise.race([first, second]), 2000);
    const attemptsDuring = await attemptsOf(jobId);
    const during = await budget();
    g.open();
    const both = await Promise.all([first, second]);

    expect(early).toEqual({ done: true, value: "skipped" });
    expect(attemptsDuring).toHaveLength(1);
    expect(provider.snapshots).toHaveLength(1);
    expect([...both].sort()).toEqual(["recorded", "skipped"]);
    expect(BigInt(during.reserved_micro_usd)).toBe(
      BigInt(b0.reserved_micro_usd) + e,
    );
    expect(await attemptsOf(jobId)).toHaveLength(1);
  });

  it("CX-03 a late duplicate after the job has left ACCEPTED does nothing", async () => {
    const org = await makeOrg(10);
    const { jobId } = await admitMock(org);
    const provider = recording(mockProvider);
    const s = spies();
    await processMockGeneration(
      runtime,
      jobId,
      provider,
      execSettings(),
      s.publish,
      s.incident,
    );
    const jobBefore = await job(jobId);
    const walletBefore = await wallet(org.orgId);
    const budgetBefore = await budget();

    const answer = await processMockGeneration(
      runtime,
      jobId,
      provider,
      execSettings(),
      s.publish,
      s.incident,
    );

    expect(answer).toBe("skipped");
    expect(await attemptsOf(jobId)).toHaveLength(1);
    expect(provider.snapshots).toHaveLength(1);
    expect(await job(jobId)).toEqual(jobBefore);
    expect(await wallet(org.orgId)).toEqual(walletBefore);
    expect(await budget()).toEqual(budgetBefore);
  });

  it("CX-04 a suspended org is claimed, refused at authorization and refunded without a provider call", async () => {
    const org = await makeOrg(10);
    const { jobId, hold } = await admitMock(org);
    const provider = recording(mockProvider);
    const s = spies();
    await owner.query("UPDATE organizations SET is_active=false WHERE id=$1", [
      org.orgId,
    ]);
    const b0 = await budget();

    const answer = await processMockGeneration(
      runtime,
      jobId,
      provider,
      execSettings(),
      s.publish,
      s.incident,
    );

    expect(answer).toBe("submission_skipped");
    expect(provider.snapshots).toHaveLength(0);
    await expectRefundedWith(org, jobId, hold, "GENERATION_ACCESS_REVOKED", b0);
  });

  describe.sequential("shared provider and budget rows (serial)", () => {
    it("CX-08 a paused provider is refused and refunded, and the budget is untouched (serial)", async () => {
      const org = await makeOrg(10);
      const { jobId, hold } = await admitMock(org);
      const provider = recording(mockProvider);
      const s = spies();

      const { answer, b0 } = await withProvider("mock", false, async () => {
        const b0 = await budget();
        const answer = await processMockGeneration(
          runtime,
          jobId,
          provider,
          execSettings(),
          s.publish,
          s.incident,
        );
        return { answer, b0 };
      });

      expect(answer).toBe("submission_skipped");
      expect(provider.snapshots).toHaveLength(0);
      await expectRefundedWith(org, jobId, hold, "PROVIDER_PAUSED", b0);
    });

    it("CX-09 the month's budget one short of the estimate refuses the call (serial)", async () => {
      const org = await makeOrg(10);
      const { jobId, hold } = await admitMock(org);
      const e = await E(jobId);
      const provider = recording(mockProvider);
      const s = spies();
      const b0 = await budget();
      const limit =
        BigInt(b0.committed_micro_usd) + BigInt(b0.reserved_micro_usd) + e - 1n;

      const { answer, after } = await withBudgetLimit(limit, async () => {
        const answer = await processMockGeneration(
          runtime,
          jobId,
          provider,
          execSettings(),
          s.publish,
          s.incident,
        );
        return { answer, after: await budget() };
      });

      expect(answer).toBe("submission_skipped");
      expect(after).toEqual({ ...b0, limit_micro_usd: String(limit) });
      expect(provider.snapshots).toHaveLength(0);
      await expectRefundedWith(
        org,
        jobId,
        hold,
        "PROVIDER_BUDGET_UNAVAILABLE",
        b0,
      );
    });

    it("CX-11 two authorizations race for the last room in the budget: only one is held (serial)", async () => {
      const text = "Budget race " + Math.random().toString(36).slice(2, 10);
      const orgA = await makeOrg(10);
      const orgB = await makeOrg(10);
      const a = await admitMock(orgA, { text });
      const b = await admitMock(orgB, { text });
      const e = await E(a.jobId);
      expect(await E(b.jobId)).toBe(e);
      const gA = gate();
      const gB = gate();
      const pA = recording(mockProvider, gA);
      const pB = recording(mockProvider, gB);
      const s = spies();
      const b0 = await budget();
      const limit =
        BigInt(b0.committed_micro_usd) + BigInt(b0.reserved_micro_usd) + e;

      const out = await withBudgetLimit(limit, async () => {
        const runA = processMockGeneration(
          runtime,
          a.jobId,
          pA,
          execSettings(),
          s.publish,
          s.incident,
        );
        const runB = processMockGeneration(
          runtime,
          b.jobId,
          pB,
          execSettings(),
          s.publish,
          s.incident,
        );
        const first = await within(
          Promise.race([
            runA.then((answer) => ({ who: "A" as const, answer })),
            runB.then((answer) => ({ who: "B" as const, answer })),
          ]),
          2000,
        );
        await within(Promise.race([gA.entered, gB.entered]), 2000);
        const during = await budget();
        const entered = [pA.snapshots.length, pB.snapshots.length];
        gA.open();
        gB.open();
        await Promise.all([runA, runB]);
        expect(first.done).toBe(true);
        const loser = first.value!;
        return { loser, during, entered };
      });

      expect(out.entered.reduce((x, y) => x + y)).toBe(1);
      expect(out.loser.answer).toBe("submission_skipped");
      const lost =
        out.loser.who === "A" ? { org: orgA, ...a } : { org: orgB, ...b };
      const attempts = await attemptsOf(lost.jobId);
      expect(attempts[0]).toMatchObject({
        phase: "PREPARED",
        cost_status: "NONE",
        failure_code: "PROVIDER_BUDGET_UNAVAILABLE",
      });
      await expectRefunded(lost.org, lost.jobId, lost.hold, {
        internal: "PROVIDER_BUDGET_UNAVAILABLE",
        reason: "PROVIDER_BUDGET_UNAVAILABLE",
      });
      expect(BigInt(out.during.reserved_micro_usd)).toBe(
        BigInt(b0.reserved_micro_usd) + e,
      );
    });
  });

  it("CX-14 a worker whose lease ran out before authorization changes nothing", async () => {
    const org = await makeOrg(10);
    const { jobId } = await admitMock(org);
    const { attempt: a, token } = await claimDirect(jobId);
    await age(jobId, "lease_expires_at", "1 second");
    const b0 = await budget();
    const walletBefore = await wallet(org.orgId);

    const snapshot = await submitDirect(jobId, a, token);

    expect(snapshot).toBeNull();
    const at = await attempt(a);
    expect(at).toMatchObject({
      phase: "PREPARED",
      cost_status: "NONE",
      finished_at: null,
      failure_code: null,
    });
    const j = await job(jobId);
    expect(j.status).toBe("PROCESSING");
    expect(j.execution_token).toBe(token);
    expect(await budget()).toEqual(b0);
    expect(await wallet(org.orgId)).toEqual(walletBefore);
    expect((await ledger(jobId)).map((r) => r.kind)).toEqual(["RESERVE"]);
  });

  describe.sequential("Gemini block (serial)", () => {
    useGemini();

    it("CX-19 a Gemini ceiling below the worst case is refused before any request (serial)", async () => {
      const org = await makeOrg(10);
      const { jobId, hold } = await admitGemini(org);
      const worstCase = await E(jobId);
      let sends = 0;
      const sendSpy = ((..._args: unknown[]) => {
        sends++;
        throw new Error("no network in tests");
      }) as unknown as typeof request;
      const provider = geminiTts("test-key", sendSpy, worstCase - 1n);
      const s = spies();
      const b0 = await budget();

      const answer = await processMockGeneration(
        runtime,
        jobId,
        provider,
        execSettings(),
        s.publish,
        s.incident,
      );

      expect(sends).toBe(0);
      expect(answer).toBe("recorded");
      const [at] = await attemptsOf(jobId);
      expect(at.estimated_cost_micro_usd).toBe(String(worstCase));
      expect(at).toMatchObject({
        phase: "REJECTED",
        cost_status: "NOT_BILLABLE",
        actual_cost_micro_usd: "0",
        exposure_micro_usd: "0",
        failure_code: "PROVIDER_REJECTED",
      });
      expect(await budget()).toEqual(b0);
      await expectRefunded(org, jobId, hold, {
        internal: "PROVIDER_REJECTED",
        reason: "PROVIDER_REJECTED",
      });
    });
  });

  it("CX-22 the runtime role cannot do the claim's writes itself", async () => {
    const org = await makeOrg(10);
    const { jobId } = await admitMock(org);
    const jobBefore = await job(jobId);
    const b0 = await budget();

    const errors = [];
    for (const [sql, args] of [
      ["UPDATE jobs SET status='PROCESSING' WHERE id=$1", [jobId]],
      ["INSERT INTO job_attempts(job_id) VALUES ($1)", [jobId]],
      ["UPDATE platform_budgets SET reserved_micro_usd=0", []],
    ] as const) {
      // Each statement runs in its own transaction that is rolled back, so a
      // statement that is wrongly allowed cannot damage the shared budget row.
      const client = await runtime.connect();
      try {
        await client.query("BEGIN");
        errors.push(
          await client.query(sql, [...args]).then(
            () => undefined,
            (error: { code?: string }) => error.code,
          ),
        );
      } finally {
        await client.query("ROLLBACK");
        client.release();
      }
    }

    expect(errors).toEqual(["42501", "42501", "42501"]);
    expect(await job(jobId)).toEqual(jobBefore);
    expect(await attemptsOf(jobId)).toEqual([]);
    expect(await budget()).toEqual(b0);
  });

  it("CX-23 the runtime role cannot call the internal refund helper", async () => {
    const org = await makeOrg(10);
    const { jobId } = await admitMock(org);
    const walletBefore = await wallet(org.orgId);
    const reservationBefore = await reservation(jobId);

    const error = await runtime
      .query(
        "SELECT release_mock_job_hold(j, 'TEST') FROM jobs j WHERE id=$1",
        [jobId],
      )
      .then(
        () => undefined,
        (e: { code?: string }) => e.code,
      );

    expect(error).toBe("42501");
    expect(await wallet(org.orgId)).toEqual(walletBefore);
    expect(await reservation(jobId)).toEqual(reservationBefore);
  });
});
