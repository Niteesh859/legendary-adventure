import { afterEach, describe, expect, it } from "vitest";
import { repairAcceptedJobs } from "../../../src/modules/jobs/dispatch.js";
import {
  admitMock,
  age,
  ahead,
  dbNow,
  expectHeld,
  expectRefunded,
  gate,
  job,
  ledger,
  makeOrg,
  near,
  owner,
  parkLeftovers,
  reservation,
  runtime,
  settlesWithin,
  setClock,
  usePools,
  wallet,
  withProvider,
  type Org,
} from "./fixtures.js";

usePools();
afterEach(parkLeftovers);

/** The queue fake: records the ids it is given; per job id it can reject or wait. */
function sender() {
  const ids: string[] = [];
  const behaviour = new Map<string, () => Promise<void>>();
  const send = async (jobId: string) => {
    ids.push(jobId);
    const b = behaviour.get(jobId);
    if (b) await b();
  };
  return Object.assign(send, {
    ids,
    on(jobId: string, b: () => Promise<void>) {
      behaviour.set(jobId, b);
    },
    count(jobId: string) {
      return ids.filter((id) => id === jobId).length;
    },
  });
}

/**
 * Baseline V: makeOrg(10), admitMock, then dispatch_retry_after set to null.
 *
 * Shared database: the resend scan takes the earliest dispatch_deadline first
 * and is global, and the API suite keeps many waiting jobs with deadlines about
 * 30 minutes ahead. So, in the spirit of the "aged rows" rule, the case's job
 * gets the earliest in-time deadline (1 minute ahead) so that the batch of 5
 * reaches it. The job is still waiting and in time.
 */
async function baseline(): Promise<{ org: Org; jobId: string; hold: number }> {
  const org = await makeOrg(10);
  const { jobId, hold } = await admitMock(org);
  await setClock(jobId, "dispatch_retry_after", null);
  await ahead(jobId, "dispatch_deadline", "1 minute");
  return { org, jobId, hold };
}

async function overdue(jobId: string) {
  await age(jobId, "dispatch_deadline", "3650 days");
}

async function inSixty() {
  return new Date((await dbNow()).getTime() + 60_000);
}

describe.sequential("repairAcceptedJobs and the dispatch SQL functions", () => {
  it("DP-01 sends a waiting job once and records the send", async () => {
    const { org, jobId, hold } = await baseline();
    const send = sender();

    const result = await repairAcceptedJobs(runtime, send, 60, 5, Infinity);

    expect(send.count(jobId)).toBe(1);
    const j = await job(jobId);
    near(j.last_dispatch_at, await dbNow());
    near(
      j.dispatch_retry_after,
      new Date(j.last_dispatch_at!.getTime() + 60_000),
    );
    expect(j.status).toBe("ACCEPTED");
    expect(await wallet(org.orgId)).toEqual({
      available: String(10 - hold),
      reserved: String(hold),
    });
    expect((await reservation(jobId)).status).toBe("RESERVED");
    expect((await ledger(jobId)).map((r) => r.kind)).toEqual(["RESERVE"]);
    expect(result.sent).toBeGreaterThanOrEqual(1);
  });

  it("DP-02 commits the cooldown claim before the send and holds no lock during it", async () => {
    const { jobId } = await baseline();
    const send = sender();
    const g = gate();
    send.on(jobId, async () => {
      g.enter();
      await g.release;
    });

    const run = repairAcceptedJobs(runtime, send, 60, 5, Infinity);
    await g.entered;
    const during = await job(jobId);
    const expectedRetry = await inSixty();
    const client = await owner.connect();
    let locked: unknown;
    try {
      await client.query("BEGIN");
      locked = (
        await client.query(
          "SELECT id FROM jobs WHERE id=$1 FOR UPDATE NOWAIT",
          [jobId],
        )
      ).rows;
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
    g.open();
    await run;

    near(during.dispatch_retry_after, expectedRetry);
    expect(during.last_dispatch_at).toBeNull();
    expect(locked).toEqual([{ id: jobId }]);
    expect((await job(jobId)).last_dispatch_at).not.toBeNull();
  });

  it("DP-03 two overlapping runs expire an overdue job once", async () => {
    const { org, jobId, hold } = await baseline();
    await overdue(jobId);

    const results = await Promise.allSettled([
      repairAcceptedJobs(runtime, undefined, 60, 5),
      repairAcceptedJobs(runtime, undefined, 60, 5),
    ]);

    expect(results.map((r) => r.status)).toEqual(["fulfilled", "fulfilled"]);
    await expectRefunded(org, jobId, hold, {
      internal: "DISPATCH_DEADLINE_EXCEEDED",
      cleared: true,
    });
  });

  it("DP-04 a run passes over a job that another session holds locked", async () => {
    const { org, jobId, hold } = await baseline();
    await overdue(jobId);
    const client = await owner.connect();
    let resolvedWhileLocked: boolean;
    let run: Promise<unknown>;
    try {
      await client.query("BEGIN");
      await client.query("SELECT id FROM jobs WHERE id=$1 FOR UPDATE", [jobId]);

      run = repairAcceptedJobs(runtime, undefined, 60, 5);
      resolvedWhileLocked = await settlesWithin(run, 2000);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
    await run.catch(() => {});

    expect(resolvedWhileLocked).toBe(true);
    await expectHeld(org, jobId, hold);
    await repairAcceptedJobs(runtime, undefined, 60, 5);
    expect((await job(jobId)).status).toBe("FAILED");
  });

  it("DP-05 with sending paused, an overdue job is still closed and refunded", async () => {
    const { org, jobId, hold } = await baseline();
    await overdue(jobId);
    const send = sender();

    const result = await repairAcceptedJobs(runtime, undefined, 60, 5);

    await expectRefunded(org, jobId, hold, {
      internal: "DISPATCH_DEADLINE_EXCEEDED",
      reason: "DISPATCH_DEADLINE_EXCEEDED",
      cleared: true,
    });
    expect(result.expired).toBeGreaterThanOrEqual(1);
    expect(result.sent).toBe(0);
    expect(send.ids).toEqual([]);
  });

  it("DP-06 a second run inside the cooldown leaves the job alone", async () => {
    const { jobId } = await baseline();
    const send = sender();
    await repairAcceptedJobs(runtime, send, 60, 5, Infinity);
    const first = await job(jobId);

    await repairAcceptedJobs(runtime, send, 60, 5, Infinity);

    expect(send.count(jobId)).toBe(1);
    const second = await job(jobId);
    expect(second.dispatch_retry_after).toEqual(first.dispatch_retry_after);
    expect(second.last_dispatch_at).toEqual(first.last_dispatch_at);
  });

  it("DP-07 a failed send defers the job and keeps its cooldown", async () => {
    const { org, jobId, hold } = await baseline();
    const send = sender();
    send.on(jobId, async () => {
      throw new Error("queue down");
    });

    const result = await repairAcceptedJobs(runtime, send, 60, 5, Infinity);
    const expectedRetry = await inSixty();

    expect(result.deferred).toBeGreaterThanOrEqual(1);
    const j = await job(jobId);
    expect(j.status).toBe("ACCEPTED");
    near(j.dispatch_retry_after, expectedRetry);
    expect(j.last_dispatch_at).toBeNull();
    await expectHeld(org, jobId, hold);
    await repairAcceptedJobs(runtime, send, 60, 5, Infinity);
    expect(send.count(jobId)).toBe(1);
  });

  it("DP-08 a worker that claims the job during the send makes the record step refuse", async () => {
    const { jobId } = await baseline();
    const send = sender();
    const g = gate();
    send.on(jobId, async () => {
      g.enter();
      await g.release;
    });

    const run = repairAcceptedJobs(runtime, send, 60, 5, Infinity);
    await g.entered;
    const ticket = (await job(jobId)).dispatch_retry_after;
    const { rows } = await runtime.query<{ attempt_id: string; token: string }>(
      "SELECT * FROM claim_mock_execution($1,$2)",
      [jobId, 180],
    );
    g.open();
    const result = await run;

    expect(result.sent).toBeGreaterThanOrEqual(1);
    expect(send.count(jobId)).toBe(1);
    const j = await job(jobId);
    expect(j.status).toBe("PROCESSING");
    expect(j.current_attempt_id).toBe(rows[0].attempt_id);
    expect(j.execution_token).toBe(rows[0].token);
    expect(j.last_dispatch_at).toBeNull();
    expect(j.dispatch_retry_after).toEqual(ticket);
  });

  it("DP-09 a paused provider's waiting job is not sent (serial)", async () => {
    const { org, jobId, hold } = await baseline();
    const send = sender();

    await withProvider("mock", false, () =>
      repairAcceptedJobs(runtime, send, 60, 5, Infinity),
    );

    expect(send.count(jobId)).toBe(0);
    const j = await job(jobId);
    expect(j.status).toBe("ACCEPTED");
    expect(j.dispatch_retry_after).toBeNull();
    await expectHeld(org, jobId, hold);
  });

  it("DP-10 an error on one job rolls back only that job, and the run goes on", async () => {
    const a = await baseline();
    const b = await baseline();
    await overdue(a.jobId);
    await overdue(b.jobId);
    let outcome: PromiseSettledResult<unknown>;
    try {
      await owner.query(
        "UPDATE credit_accounts SET reserved=0 WHERE org_id=$1",
        [a.org.orgId],
      );

      [outcome] = await Promise.allSettled([
        repairAcceptedJobs(runtime, undefined, 60, 5),
      ]);

      expect((await job(a.jobId)).status).toBe("ACCEPTED");
      expect((await reservation(a.jobId)).status).toBe("RESERVED");
      expect(
        (await ledger(a.jobId)).filter((r) => r.kind === "RELEASE"),
      ).toEqual([]);
    } finally {
      await owner.query(
        "UPDATE credit_accounts SET reserved=$2 WHERE org_id=$1",
        [a.org.orgId, a.hold],
      );
    }
    expect(outcome.status).toBe("rejected");
    expect((outcome as PromiseRejectedResult).reason).toMatchObject({
      message: "Dispatch maintenance database operation failed",
    });
    await expectRefunded(b.org, b.jobId, b.hold, { cleared: true });
  });
});
