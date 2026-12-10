import { describe, expect, it } from "vitest";
import {
  mockProvider,
  processMockGeneration,
} from "../../../src/modules/jobs/mock-execution.js";
import { processMockOutput } from "../../../src/modules/jobs/mock-output.js";
import { purgeWorkspaceStorage } from "../../../src/modules/jobs/verified-purge.js";
import {
  admitMock,
  asset,
  assetsOf,
  attempt,
  drain,
  execSettings,
  gate,
  job,
  ledger,
  makeOrg,
  makeProject,
  memStore,
  outputKeys,
  owner,
  reservation,
  runtime,
  usePools,
  wallet,
  type MemStore,
  type Org,
} from "./fixtures.js";

usePools();

/** A clip taken through generation, storage and settlement on `store`, with a snapshot of its money rows. */
async function completedClip(
  org: Org,
  store: MemStore,
  opts: { projectId?: string } = {},
) {
  const { jobId } = await admitMock(org, { projectId: opts.projectId });
  await processMockGeneration(
    runtime,
    jobId,
    mockProvider,
    execSettings(),
    (j, a, wav) =>
      processMockOutput(runtime, async () => store, j, 180, a, wav).then(
        () => {},
      ),
    () => {},
  );
  const j = await job(jobId);
  expect(j.status).toBe("COMPLETED");
  const A = j.current_attempt_id!;
  const [X] = await assetsOf(jobId);
  return {
    jobId,
    A,
    X: X.id,
    keys: outputKeys(org.orgId, jobId, A),
    snapshot: await money(org, jobId, A),
  };
}

async function money(org: Org, jobId: string, A: string) {
  const j = await job(jobId);
  const at = await attempt(A);
  return {
    status: j.status,
    charged_credits: j.charged_credits,
    request_digest: j.request_digest,
    wallet: await wallet(org.orgId),
    reservation: await reservation(jobId),
    ledger: await ledger(jobId),
    usage: at.usage,
    actual: at.actual_cost_micro_usd,
    cost_status: at.cost_status,
  };
}

async function trashAsset(X: string, purgeAfter: string, project?: string) {
  await owner.query(
    `UPDATE assets SET deletion_status='TRASHED', deletion_requested_at=now() - interval '16 days',
       purge_after=${purgeAfter}, trashed_by_project=$2 WHERE id=$1`,
    [X, project ?? null],
  );
}

async function trashProject(P: string, purgeAfter: string) {
  await owner.query(
    `UPDATE projects SET status='TRASHED', prior_status='ACTIVE', trashed_at=now() - interval '16 days',
       purge_after=${purgeAfter} WHERE id=$1`,
    [P],
  );
}

const purge = (store: MemStore) =>
  purgeWorkspaceStorage(runtime, async () => store, 5);

const sum = (
  results: { [k: string]: number }[],
  field: "projects" | "assetsPending" | "cleaned" | "deferred",
) => results.reduce((n, r) => n + r[field], 0);

describe("purgeWorkspaceStorage", () => {
  it("VP-01 purges due trash: the files are deleted and checked, then the asset is tombstoned and the input erased", async () => {
    const org = await makeOrg(10);
    const store = memStore();
    const clip = await completedClip(org, store);
    await trashAsset(clip.X, "now() - interval '1 day'");

    const results = await drain(
      () => purge(store),
      async () => (await asset(clip.X)).deletion_status === "DELETED",
    );

    expect(
      [...store.objects.keys()].filter((k) => k.startsWith(clip.keys.prefix)),
    ).toEqual([]);
    const x = await asset(clip.X);
    expect(x).toMatchObject({
      deletion_status: "DELETED",
      title: null,
      details: {},
      s3_key: null,
      mime_type: null,
      bytes: null,
      checksum_sha256: null,
      trashed_by_project: null,
    });
    expect(x.deleted_at).not.toBeNull();
    expect(await attempt(clip.A)).toMatchObject({
      result_s3_key: null,
      manifest_s3_key: null,
    });
    const j = await job(clip.jobId);
    expect(j.normalized_input).toBeNull();
    expect(j.storage_cleared_at).not.toBeNull();
    expect(await money(org, clip.jobId, clip.A)).toEqual(clip.snapshot);
    expect(sum(results, "assetsPending")).toBeGreaterThanOrEqual(1);
    expect(sum(results, "cleaned")).toBeGreaterThanOrEqual(1);
  });

  it("VP-02 trash still inside its 15 days is not touched", async () => {
    const org = await makeOrg(10);
    const store = memStore();
    const clip = await completedClip(org, store);
    await trashAsset(clip.X, "now() + interval '1 minute'");

    await purge(store);

    expect((await asset(clip.X)).deletion_status).toBe("TRASHED");
    expect(store.objects.has(clip.keys.wav)).toBe(true);
    expect(store.objects.has(clip.keys.manifest)).toBe(true);
    expect(
      store.calls.remove.filter((k) => k.startsWith(clip.keys.prefix)),
    ).toEqual([]);
  });

  it("VP-03 a versioned bucket defers deletion", async () => {
    const org = await makeOrg(10);
    const store = memStore();
    const clip = await completedClip(org, store);
    await trashAsset(clip.X, "now() - interval '1 day'");
    store.fail("verifyUnversioned", "*", new Error("bucket is versioned"));

    const settled: PromiseSettledResult<Awaited<ReturnType<typeof purge>>>[] =
      [];
    for (let i = 0; i < 3; i++)
      settled.push(...(await Promise.allSettled([purge(store)])));

    expect(settled.map((r) => r.status)).toEqual([
      "fulfilled",
      "fulfilled",
      "fulfilled",
    ]);
    const runs = settled
      .filter((r) => r.status === "fulfilled")
      .map((r) => r.value);
    const x = await asset(clip.X);
    expect(x.deletion_status).toBe("PURGE_PENDING");
    expect(store.objects.has(clip.keys.wav)).toBe(true);
    expect(store.objects.has(clip.keys.manifest)).toBe(true);
    expect((await job(clip.jobId)).normalized_input).not.toBeNull();
    expect(sum(runs, "deferred")).toBeGreaterThanOrEqual(1);
  });

  it("VP-04 a prefix that is not empty after deletion keeps the asset from being tombstoned", async () => {
    const org = await makeOrg(10);
    const store = memStore();
    const clip = await completedClip(org, store);
    await trashAsset(clip.X, "now() - interval '1 day'");
    store.hook("remove", clip.keys.manifest, async () => {});

    const runs = [await purge(store), await purge(store), await purge(store)];

    expect((await asset(clip.X)).deletion_status).toBe("PURGE_PENDING");
    const j = await job(clip.jobId);
    expect(j.normalized_input).not.toBeNull();
    expect(j.storage_cleared_at).toBeNull();
    expect(store.objects.has(clip.keys.wav)).toBe(false);
    expect(store.objects.has(clip.keys.manifest)).toBe(true);
    expect(sum(runs, "deferred")).toBeGreaterThanOrEqual(1);
  });

  it("VP-06 a due project is purged to DELETED, together with its asset and its job", async () => {
    const org = await makeOrg(10);
    const store = memStore();
    const P = await makeProject(org);
    const clip = await completedClip(org, store, { projectId: P });
    await trashProject(P, "now() - interval '1 day'");
    await trashAsset(clip.X, "now() - interval '1 day'", P);

    const results = await drain(
      () => purge(store),
      async () =>
        (await owner.query("SELECT status FROM projects WHERE id=$1", [P]))
          .rows[0].status === "DELETED",
    );

    const p = (
      await owner.query(
        "SELECT status,deleted_at,name,description,prior_status FROM projects WHERE id=$1",
        [P],
      )
    ).rows[0];
    expect(p).toMatchObject({
      status: "DELETED",
      name: null,
      description: null,
      prior_status: null,
    });
    expect(p.deleted_at).not.toBeNull();
    expect((await asset(clip.X)).deletion_status).toBe("DELETED");
    expect((await job(clip.jobId)).normalized_input).toBeNull();
    expect(await money(org, clip.jobId, clip.A)).toEqual(clip.snapshot);
    expect(sum(results, "projects")).toBeGreaterThanOrEqual(1);
  });

  it("VP-08 input that a kept asset needs survives a project purge", async () => {
    const org = await makeOrg(10);
    const store = memStore();
    const P = await makeProject(org);
    const Q = await makeProject(org);
    const clip = await completedClip(org, store, { projectId: P });
    await owner.query("UPDATE assets SET project_id=$2 WHERE id=$1", [
      clip.X,
      Q,
    ]);
    await trashProject(P, "now() - interval '1 day'");

    await drain(
      () => purge(store),
      async () =>
        (await owner.query("SELECT status FROM projects WHERE id=$1", [P]))
          .rows[0].status === "DELETED",
    );

    const x = await asset(clip.X);
    expect(x.deletion_status).toBe("ACTIVE");
    expect(x.project_id).toBe(Q);
    expect(store.objects.has(clip.keys.wav)).toBe(true);
    expect(store.objects.has(clip.keys.manifest)).toBe(true);
    const j = await job(clip.jobId);
    expect(j.normalized_input).not.toBeNull();
    expect(j.storage_cleared_at).toBeNull();
    expect(
      (await owner.query("SELECT status FROM projects WHERE id=$1", [P]))
        .rows[0].status,
    ).toBe("DELETED");
  });

  it("VP-10 two purge runs at once tombstone the asset and neither fails", async () => {
    const org = await makeOrg(10);
    const store = memStore();
    const clip = await completedClip(org, store);
    // ACTIVE cannot go straight to PURGE_PENDING: trash it first, then advance.
    await trashAsset(clip.X, "now() - interval '1 day'");
    await owner.query(
      "UPDATE assets SET deletion_status='PURGE_PENDING' WHERE id=$1",
      [clip.X],
    );
    const ledgerBefore = await ledger(clip.jobId);
    const g = gate();
    store.gate("remove", clip.keys.wav, g);

    const first = purge(store);
    const firstEntered = await Promise.race([
      g.entered.then(() => true),
      first.then(
        () => false,
        () => false,
      ),
    ]);
    const second = purge(store);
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
    const results = await Promise.allSettled([first, second]);

    expect(firstEntered).toBe(true);
    expect(results.map((r) => r.status)).toEqual(["fulfilled", "fulfilled"]);
    expect((await asset(clip.X)).deletion_status).toBe("DELETED");
    expect(store.objects.has(clip.keys.wav)).toBe(false);
    expect(store.objects.has(clip.keys.manifest)).toBe(false);
    expect(await ledger(clip.jobId)).toEqual(ledgerBefore);
    const cleaned = results
      .filter((r) => r.status === "fulfilled")
      .reduce(
        (n, r) =>
          n +
          (r as PromiseFulfilledResult<Awaited<ReturnType<typeof purge>>>).value
            .cleaned,
        0,
      );
    console.info(
      `VP-10 recorded: cleaned total over the two runs = ${cleaned}`,
    );
  });
});
