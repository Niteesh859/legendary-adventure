import { describe, expect, it } from "vitest";
import {
  processMockGeneration,
  recoverMockExecutions,
  type MockOutcome,
} from "../../../src/modules/jobs/mock-execution.js";
import {
  admitGemini,
  admitMock,
  age,
  attempt,
  attemptsOf,
  audits,
  budget,
  claimDirect,
  dbNow,
  drain,
  execSettings,
  expectRefunded,
  gate,
  job,
  ledger,
  makeOrg,
  near,
  provider,
  reservation,
  runtime,
  scripted,
  spy,
  submitDirect,
  useGemini,
  usePools,
  wallet,
  withProvider,
} from "./fixtures.js";

usePools();

function spies() {
  return {
    publish: spy<[string, string, Buffer?]>(),
    incident: spy<[string, string]>(),
  };
}

/** E, U and D from the job's snapshot. */
async function estimates(jobId: string) {
  const b = (await job(jobId)).billing_details;
  return {
    E: BigInt(b.estimated_provider_micro_usd as string),
    U: b.estimated_input_units as string,
    D: b.estimated_output_ms as string,
  };
}

function confirmed(actual: bigint, U: string, D: string) {
  return {
    kind: "confirmed",
    actualMicroUsd: String(actual),
    usage: { input_units: U, output_ms: D },
  } satisfies MockOutcome;
}

const outcome = (kind: MockOutcome["kind"]) => ({ kind }) as MockOutcome;

async function run(jobId: string, p: ReturnType<typeof scripted>, s = spies()) {
  return processMockGeneration(
    runtime,
    jobId,
    p,
    execSettings(),
    s.publish,
    s.incident,
  );
}

const big = (v: string) => BigInt(v);

describe("record_mock_outcome through processMockGeneration", () => {
  it("RO-01 confirmed: the held cost becomes spent cost, and the job waits for its audio", async () => {
    const org = await makeOrg(10);
    const { jobId, hold } = await admitMock(org);
    const { E, U, D } = await estimates(jobId);
    const s = spies();
    const b0 = await budget();

    const answer = await run(jobId, scripted(confirmed(E, U, D)), s);

    expect(answer).toBe("recorded");
    const b = await budget();
    expect(b.reserved_micro_usd).toBe(b0.reserved_micro_usd);
    expect(big(b.committed_micro_usd)).toBe(big(b0.committed_micro_usd) + E);
    const j = await job(jobId);
    const at = await attempt(j.current_attempt_id!);
    expect(at).toMatchObject({
      phase: "SUCCEEDED",
      cost_status: "CONFIRMED",
      actual_cost_micro_usd: String(E),
      exposure_micro_usd: "0",
      usage: { input_units: U, output_ms: D },
    });
    expect(at.finished_at).not.toBeNull();
    expect(j.status).toBe("RECONCILING");
    expect(j.execution_token).toBeNull();
    expect(j.lease_expires_at).toBeNull();
    near(
      j.resolution_deadline,
      new Date((await dbNow()).getTime() + 15 * 60_000),
    );
    expect(await wallet(org.orgId)).toEqual({
      available: String(10 - hold),
      reserved: String(hold),
    });
    expect((await reservation(jobId)).status).toBe("RESERVED");
    expect((await ledger(jobId)).map((r) => r.kind)).toEqual(["RESERVE"]);
    expect(s.publish.calls).toHaveLength(1);
    expect(s.publish.calls[0].slice(0, 2)).toEqual([jobId, at.id]);
  });

  it("RO-02 rejected: the exposure is let go and the whole hold is returned", async () => {
    const org = await makeOrg(10);
    const { jobId, hold } = await admitMock(org);
    const s = spies();
    const b0 = await budget();

    const answer = await run(jobId, scripted(outcome("rejected")), s);

    expect(answer).toBe("recorded");
    expect(await budget()).toEqual(b0);
    const [at] = await attemptsOf(jobId);
    expect(at).toMatchObject({
      phase: "REJECTED",
      cost_status: "NOT_BILLABLE",
      actual_cost_micro_usd: "0",
      exposure_micro_usd: "0",
      failure_code: "PROVIDER_REJECTED",
    });
    expect(at.finished_at).not.toBeNull();
    await expectRefunded(org, jobId, hold, {
      internal: "PROVIDER_REJECTED",
      reason: "PROVIDER_REJECTED",
    });
    expect(s.publish.calls).toHaveLength(0);
  });

  describe.sequential("Gemini block (serial)", () => {
    useGemini();

    it("RO-03 throttled Gemini: the job is refunded, but the exposure stays held (serial)", async () => {
      const org = await makeOrg(10);
      const { jobId, hold } = await admitGemini(org);
      const { E } = await estimates(jobId);
      const b0 = await budget();

      const answer = await run(jobId, scripted(outcome("throttled")));

      expect(answer).toBe("provider_throttled");
      const b = await budget();
      expect(big(b.reserved_micro_usd)).toBe(big(b0.reserved_micro_usd) + E);
      expect(b.committed_micro_usd).toBe(b0.committed_micro_usd);
      const [at] = await attemptsOf(jobId);
      expect(at).toMatchObject({
        phase: "UNKNOWN",
        cost_status: "UNKNOWN",
        failure_code: "PROVIDER_THROTTLED",
        exposure_micro_usd: String(E),
      });
      expect(at.finished_at).not.toBeNull();
      await expectRefunded(org, jobId, hold, {
        internal: "PROVIDER_THROTTLED",
        reason: "PROVIDER_THROTTLED",
      });
    });
  });

  it("RO-04 throttled on a mock job is refused, and the whole record is rolled back", async () => {
    const org = await makeOrg(10);
    const { jobId } = await admitMock(org);
    const { E } = await estimates(jobId);
    const b0 = await budget();
    let tokenDuring: string | null = null;
    const p = scripted(async () => {
      tokenDuring = (await job(jobId)).execution_token;
      return outcome("throttled");
    });

    const result = await run(jobId, p).then(
      () => "resolved",
      () => "rejected",
    );

    expect(result).toBe("rejected");
    const [at] = await attemptsOf(jobId);
    expect(at).toMatchObject({
      phase: "SUBMITTING",
      cost_status: "EXPOSED",
      exposure_micro_usd: String(E),
    });
    const j = await job(jobId);
    expect(j.status).toBe("PROCESSING");
    expect(tokenDuring).not.toBeNull();
    expect(j.execution_token).toBe(tokenDuring);
    expect(big((await budget()).reserved_micro_usd)).toBe(
      big(b0.reserved_micro_usd) + E,
    );
    expect((await ledger(jobId)).filter((r) => r.kind === "RELEASE")).toEqual(
      [],
    );
  });

  it("RO-05 unknown: the credits and the exposure stay held, and a deadline is set", async () => {
    const org = await makeOrg(10);
    const { jobId, hold } = await admitMock(org);
    const { E } = await estimates(jobId);
    const s = spies();
    const b0 = await budget();

    const answer = await run(jobId, scripted(outcome("unknown")), s);

    expect(answer).toBe("recorded");
    const [at] = await attemptsOf(jobId);
    expect(at).toMatchObject({
      phase: "UNKNOWN",
      cost_status: "UNKNOWN",
      failure_code: "PROVIDER_OUTCOME_UNKNOWN",
      exposure_micro_usd: String(E),
      actual_cost_micro_usd: null,
      usage: null,
      finished_at: null,
    });
    const j = await job(jobId);
    expect(j.status).toBe("RECONCILING");
    expect(j.execution_token).toBeNull();
    expect(j.lease_expires_at).toBeNull();
    near(
      j.resolution_deadline,
      new Date((await dbNow()).getTime() + 15 * 60_000),
    );
    expect(big((await budget()).reserved_micro_usd)).toBe(
      big(b0.reserved_micro_usd) + E,
    );
    expect(await wallet(org.orgId)).toEqual({
      available: String(10 - hold),
      reserved: String(hold),
    });
    expect((await ledger(jobId)).filter((r) => r.kind === "RELEASE")).toEqual(
      [],
    );
    expect(s.publish.calls).toHaveLength(0);
  });

  describe.sequential("provider pause (serial)", () => {
    it("RO-07 a credential failure pauses the provider, audits it and refunds the job (serial)", async () => {
      const org = await makeOrg(10);
      const { jobId, hold } = await admitMock(org);
      const s = spies();

      const seen = await withProvider("mock", true, async () => {
        const b0 = await budget();
        const auditsBefore = await audits("PROVIDER_PAUSE", "mock");
        const answer = await run(
          jobId,
          scripted(outcome("credential_error")),
          s,
        );
        return {
          answer,
          b0,
          now: await dbNow(),
          budget: await budget(),
          provider: await provider("mock"),
          auditsBefore,
          auditsAfter: await audits("PROVIDER_PAUSE", "mock"),
        };
      });

      expect(seen.answer).toBe("provider_paused");
      expect(seen.budget).toEqual(seen.b0);
      expect(seen.provider).toMatchObject({
        enabled: false,
        paused_reason: "PROVIDER_CREDENTIAL_ERROR",
      });
      near(seen.provider.paused_at, seen.now);
      const [at] = await attemptsOf(jobId);
      const added = seen.auditsAfter.slice(seen.auditsBefore.length);
      expect(added).toHaveLength(1);
      expect(added[0]).toMatchObject({
        action: "PROVIDER_PAUSE",
        target_type: "provider",
        target_id: "mock",
        reason: "PROVIDER_CREDENTIAL_ERROR",
        details: { attempt_id: at.id },
      });
      expect(at).toMatchObject({
        phase: "REJECTED",
        cost_status: "NOT_BILLABLE",
        failure_code: "PROVIDER_CREDENTIAL_ERROR",
      });
      await expectRefunded(org, jobId, hold, {
        internal: "PROVIDER_CREDENTIAL_ERROR",
        reason: "PROVIDER_CREDENTIAL_ERROR",
      });
      expect(s.incident.calls).toEqual([[jobId, "credential_error"]]);
    });

    it("RO-08 a confirmed cost above the hold pauses the provider, but the job goes on to storage (serial)", async () => {
      const org = await makeOrg(10);
      const { jobId, hold } = await admitMock(org);
      const { E, U, D } = await estimates(jobId);
      const s = spies();

      const seen = await withProvider("mock", true, async () => {
        const b0 = await budget();
        const auditsBefore = await audits("PROVIDER_PAUSE", "mock");
        const answer = await run(jobId, scripted(confirmed(E + 1n, U, D)), s);
        return {
          answer,
          b0,
          budget: await budget(),
          provider: await provider("mock"),
          auditsBefore,
          auditsAfter: await audits("PROVIDER_PAUSE", "mock"),
        };
      });

      expect(seen.answer).toBe("provider_paused");
      expect(big(seen.budget.committed_micro_usd)).toBe(
        big(seen.b0.committed_micro_usd) + E + 1n,
      );
      expect(seen.budget.reserved_micro_usd).toBe(seen.b0.reserved_micro_usd);
      expect(seen.provider).toMatchObject({
        enabled: false,
        paused_reason: "PROVIDER_COST_OVERAGE",
      });
      expect(seen.auditsAfter.length - seen.auditsBefore.length).toBe(1);
      const [at] = await attemptsOf(jobId);
      expect(at).toMatchObject({
        phase: "SUCCEEDED",
        cost_status: "CONFIRMED",
        actual_cost_micro_usd: String(E + 1n),
      });
      expect((await job(jobId)).status).toBe("RECONCILING");
      expect(s.publish.calls).toHaveLength(1);
      expect(await wallet(org.orgId)).toEqual({
        available: String(10 - hold),
        reserved: String(hold),
      });
    });
  });

  it("RO-10 a worker that lost its job to recovery records nothing", async () => {
    const org = await makeOrg(10);
    const { jobId } = await admitMock(org);
    const { E, U, D } = await estimates(jobId);
    const g = gate();
    const s = spies();
    const b0 = await budget();

    const generation = run(jobId, scripted(confirmed(E, U, D), g), s);
    await g.entered;
    await age(jobId, "lease_expires_at", "1 minute");
    await drain(
      () => recoverMockExecutions(runtime, 15, 7),
      async () => (await job(jobId)).status === "RECONCILING",
    );
    const recovered = await job(jobId);
    g.open();
    const answer = await generation;

    expect(answer).toBe("stale");
    const [at] = await attemptsOf(jobId);
    expect(at.phase).toBe("UNKNOWN");
    expect(at.actual_cost_micro_usd).toBeNull();
    const b = await budget();
    expect(b.committed_micro_usd).toBe(b0.committed_micro_usd);
    expect(big(b.reserved_micro_usd)).toBe(big(b0.reserved_micro_usd) + E);
    const j = await job(jobId);
    expect(j.status).toBe("RECONCILING");
    expect(j.resolution_deadline).toEqual(recovered.resolution_deadline);
    expect(s.publish.calls).toHaveLength(0);
  });

  it("RO-11 two outcome records for the same attempt at once: only one applies", async () => {
    const org = await makeOrg(10);
    const { jobId, hold } = await admitMock(org);
    const { E, U, D } = await estimates(jobId);
    const b0 = await budget();
    const { attempt: a, token } = await claimDirect(jobId);
    await submitDirect(jobId, a, token);
    const b1 = await budget();
    const record = (kind: string, actual: string | null, usage: unknown) =>
      runtime
        .query<{
          answer: string;
        }>("SELECT record_mock_outcome($1,$2,$3,$4,$5,$6,$7) AS answer", [
          jobId,
          a,
          token,
          kind,
          actual,
          usage,
          15,
        ])
        .then((r) => r.rows[0].answer);

    const answers = await Promise.all([
      record("rejected", null, null),
      record("confirmed", String(E), { input_units: U, output_ms: D }),
    ]);

    expect([...answers].sort()).toEqual(["recorded", "stale"]);
    const j = await job(jobId);
    const b = await budget();
    if (answers[0] === "recorded") {
      await expectRefunded(org, jobId, hold, { reason: "PROVIDER_REJECTED" });
      expect(b).toEqual(b0);
    } else {
      expect(j.status).toBe("RECONCILING");
      expect(big(b.committed_micro_usd)).toBe(big(b0.committed_micro_usd) + E);
    }
    expect(big(b1.reserved_micro_usd) - big(b.reserved_micro_usd)).toBe(E);
  });
});
