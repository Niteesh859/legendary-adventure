import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  mockProvider,
  processMockGeneration,
} from "../../../src/modules/jobs/mock-execution.js";
import { processMockOutput } from "../../../src/modules/jobs/mock-output.js";
import { inspectStorageInventory } from "../../../src/modules/jobs/storage-inventory.js";
import {
  admitMock,
  age,
  assetsOf,
  attempt,
  execSettings,
  job,
  makeOrg,
  memStore,
  outputKeys,
  owner,
  runtime,
  scripted,
  toReconciling,
  usePools,
  type MemStore,
} from "./fixtures.js";

usePools();

type Answer = Awaited<ReturnType<typeof inspectStorageInventory>>;
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000);

let saved: { revision: string; state: unknown } | undefined;

beforeEach(async () => {
  saved = (
    await owner.query(
      "SELECT revision,state FROM storage_inventory WHERE id='workspace'",
    )
  ).rows[0];
  await owner.query(
    "UPDATE storage_inventory SET state='{}' WHERE id='workspace'",
  );
});

afterEach(async () => {
  if (saved)
    await owner.query(
      "UPDATE storage_inventory SET revision=$1,state=$2 WHERE id='workspace'",
      [saved.revision, saved.state],
    );
  else await owner.query("DELETE FROM storage_inventory WHERE id='workspace'");
});

async function inventoryRow() {
  return (
    await owner.query<{ revision: string; state: Record<string, unknown> }>(
      "SELECT revision,state FROM storage_inventory WHERE id='workspace'",
    )
  ).rows[0];
}

/** Calls the inspection until an answer is complete, at most 10 times. */
async function pass(store: MemStore) {
  const answers: Answer[] = [];
  for (let i = 0; i < 10; i++) {
    const answer = await inspectStorageInventory(
      runtime,
      async () => store,
      1000,
    );
    answers.push(answer);
    if (answer.complete) break;
  }
  return answers;
}

/** Baseline V: a FAILED job J with attempt A and no asset, finished 2 hours ago, and two old files under J and A. */
async function baseline(store: MemStore, modified = hoursAgo(2)) {
  const org = await makeOrg(10);
  const { jobId } = await admitMock(org);
  await processMockGeneration(
    runtime,
    jobId,
    scripted({ kind: "rejected" }),
    execSettings(),
    async () => {},
    () => {},
  );
  const j = await job(jobId);
  expect(j.status).toBe("FAILED");
  await age(jobId, "finished_at", "2 hours");
  const keys = outputKeys(org.orgId, jobId, j.current_attempt_id!);
  store.seed(keys.wav, Buffer.alloc(16_044), {
    contentType: "audio/wav",
    modified,
  });
  store.seed(keys.manifest, Buffer.alloc(812), {
    contentType: "application/json",
    modified,
  });
  return { org, jobId, A: j.current_attempt_id!, keys };
}

/** A completed clip whose files are copied into `store` with the given modified time. */
async function completedClip(store: MemStore, modified = hoursAgo(2)) {
  const org = await makeOrg(10);
  const { jobId } = await admitMock(org);
  const own = memStore();
  await processMockGeneration(
    runtime,
    jobId,
    mockProvider,
    execSettings(),
    (j, a, wav) =>
      processMockOutput(runtime, async () => own, j, 180, a, wav).then(
        () => {},
      ),
    () => {},
  );
  const j = await job(jobId);
  expect(j.status).toBe("COMPLETED");
  const keys = outputKeys(org.orgId, jobId, j.current_attempt_id!);
  for (const [key, o] of own.objects)
    store.seed(key, o.bytes, { contentType: o.contentType, modified });
  return { org, jobId, A: j.current_attempt_id!, keys };
}

describe.sequential(
  "inspectStorageInventory (serial: the inventory row is a singleton)",
  () => {
    it("SI-01 one full pass counts the bucket, deletes the old orphans of a finished job, and saves the report", async () => {
      const store = memStore();
      const { jobId, keys } = await baseline(store);
      const before = await inventoryRow();

      const answers = await pass(store);

      const last = answers[answers.length - 1];
      expect(last.complete).toBe(true);
      expect(last.report).toMatchObject({
        objects: "2",
        bytes: "16856",
        orphans: "2",
      });
      expect(last.report?.completed_at).toBeTruthy();
      expect(store.objects.has(keys.wav)).toBe(false);
      expect(store.objects.has(keys.manifest)).toBe(false);
      const j = await job(jobId);
      expect(j.storage_cleared_at).not.toBeNull();
      expect(j.normalized_input).not.toBeNull();
      const after = await inventoryRow();
      expect(after.revision).not.toBe(before?.revision);
      expect(after.state.latest).toMatchObject({
        objects: "2",
        bytes: "16856",
        orphans: "2",
      });
    });

    it("SI-02 orphans inside the one-hour grace are counted but kept", async () => {
      const store = memStore();
      const { jobId, keys } = await baseline(
        store,
        new Date(Date.now() - 30 * 60_000),
      );

      const answers = await pass(store);

      const last = answers[answers.length - 1];
      expect(last.report?.orphans).toBe("2");
      expect(store.objects.has(keys.wav)).toBe(true);
      expect(store.objects.has(keys.manifest)).toBe(true);
      expect((await job(jobId)).storage_cleared_at).toBeNull();
    });

    it("SI-03 files that a live attempt or a kept asset owns are not orphans and are never deleted", async () => {
      const store = memStore();
      const orgR = await makeOrg(10);
      const r = await admitMock(orgR);
      const { attemptId: rA } = await toReconciling(r.jobId, mockProvider);
      const rKeys = outputKeys(orgR.orgId, r.jobId, rA);
      store.seed(rKeys.wav, Buffer.alloc(16_044), { modified: hoursAgo(2) });
      store.seed(rKeys.manifest, Buffer.alloc(812), { modified: hoursAgo(2) });
      const c = await completedClip(store);
      const rBefore = { job: await job(r.jobId), attempt: await attempt(rA) };
      const cBefore = {
        job: await job(c.jobId),
        attempt: await attempt(c.A),
        assets: await assetsOf(c.jobId),
      };

      const answers = await pass(store);

      const last = answers[answers.length - 1];
      expect(last.report).toMatchObject({ objects: "4", orphans: "0" });
      expect(store.calls.remove).toEqual([]);
      expect(store.objects.size).toBe(4);
      expect({ job: await job(r.jobId), attempt: await attempt(rA) }).toEqual(
        rBefore,
      );
      expect({
        job: await job(c.jobId),
        attempt: await attempt(c.A),
        assets: await assetsOf(c.jobId),
      }).toEqual(cBefore);
    });

    it("SI-04 two inspections at once: only one saves", async () => {
      const store = memStore();
      const { jobId, keys } = await baseline(store);
      const before = await inventoryRow();
      let arrived = 0;
      let releaseAll!: () => void;
      const bothArrived = new Promise<void>(
        (resolve) => (releaseAll = resolve),
      );
      store.hook("page", "*", async (fallthrough) => {
        arrived++;
        if (arrived === 2) releaseAll();
        if (arrived <= 2) {
          let timer: NodeJS.Timeout | undefined;
          await Promise.race([
            bothArrived,
            new Promise((resolve) => (timer = setTimeout(resolve, 2000))),
          ]);
          clearTimeout(timer);
        }
        return fallthrough();
      });

      const answers = await Promise.all([
        inspectStorageInventory(runtime, async () => store, 1000),
        inspectStorageInventory(runtime, async () => store, 1000),
      ]);

      expect(arrived).toBeGreaterThanOrEqual(2);
      const saved = answers.filter((a) => a.report !== undefined);
      const refused = answers.filter((a) => a.report === undefined);
      expect(saved).toHaveLength(1);
      expect(refused).toEqual([{ complete: false }]);
      expect((await inventoryRow()).revision).not.toBe(before?.revision);
      expect(store.calls.remove.filter((k) => k === keys.wav)).toHaveLength(1);
      expect(
        store.calls.remove.filter((k) => k === keys.manifest),
      ).toHaveLength(1);
      expect((await job(jobId)).storage_cleared_at).not.toBeNull();
    });

    it("SI-05 a kept mock clip with its WAV missing is a retained mismatch", async () => {
      const store = memStore();
      const c = await completedClip(store);
      const first = await pass(store);
      await owner.query(
        "UPDATE storage_inventory SET state='{}' WHERE id='workspace'",
      );
      store.objects.delete(c.keys.wav);

      const second = await pass(store);

      const m1 = BigInt(first[first.length - 1].report!.retained_mismatches);
      const m2 = BigInt(second[second.length - 1].report!.retained_mismatches);
      expect(m2 - m1).toBe(1n);
    });

    it("SI-11 a job whose storage was cleaned in the last hour is not cleaned again", async () => {
      const store = memStore();
      const { jobId, keys } = await baseline(store);
      await age(jobId, "storage_cleared_at", "10 minutes");
      const cleared = (await job(jobId)).storage_cleared_at;

      await pass(store);

      expect(store.objects.has(keys.wav)).toBe(true);
      expect(store.objects.has(keys.manifest)).toBe(true);
      expect((await job(jobId)).storage_cleared_at).toEqual(cleared);
    });
  },
);
