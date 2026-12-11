import type { Pool } from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inspectStorageInventory } from "../../../src/modules/jobs/storage-inventory.js";
import type { OpenInventoryStore } from "../../../src/modules/jobs/storage-inventory.js";
import { purgeWorkspaceStorage } from "../../../src/modules/jobs/verified-purge.js";
import type { OpenPurgeStore } from "../../../src/modules/jobs/verified-purge.js";
import { createFakePool } from "../helpers/fake-pool.js";
import type { FakePool, QueryCall } from "../helpers/fake-pool.js";
import { settle } from "../helpers/worker.helpers.js";
import {
  A1,
  A2,
  J1,
  J2,
  ORG,
  fnRow,
  freezeClock,
  isStoreEntry,
  makeStore,
  sends,
  unmockAll,
} from "../helpers/worker-dlq.helpers.js";
import type { Listed } from "../helpers/worker-dlq.helpers.js";

// v2 dialogue checkpoints (attempts/{attempt}/calls/NNN.wav) in verified purge
// and the storage inventory.

const T0 = 1796817601000; // 2026-12-09 12:00:01 UTC
const DEADLINE = T0 + 115000;
const OLD = new Date("2026-12-09T09:55:00Z");
const YOUNG = new Date("2026-12-09T11:30:00Z");

const PFX1 = `org/${ORG}/jobs/${J1}/attempts/`;
const PFX2 = `org/${ORG}/jobs/${J2}/attempts/`;
const obj = (key: string, modified = OLD, bytes = 4844): Listed => ({
  key,
  bytes,
  modified,
});
const S0 = obj(`${PFX1}${A1}/calls/000.wav`);
const S1 = obj(`${PFX1}${A1}/calls/001.wav`);
const S99 = obj(`${PFX1}${A1}/calls/099.wav`);
const W1 = obj(`${PFX1}${A1}/original.wav`, OLD, 16044);
const M1 = obj(`${PFX1}${A1}/manifest.json`, OLD, 9000);

const text = (c: QueryCall) => c.text ?? "";
const isBegin = (c: QueryCall) => /begin_storage_cleanup/i.test(text(c));
const isFinish = (c: QueryCall) => /finish_storage_cleanup/i.test(text(c));

beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
afterEach(() => {
  vi.useRealTimers();
  unmockAll();
});

// ------------------------------------------------------------ verified purge

const SQL_FNS =
  /advance_project_purge|advance_asset_purge|begin_storage_cleanup|finish_storage_cleanup|finish_project_purge/i;
const isScan = (table: string) => (c: QueryCall) =>
  !isStoreEntry(c) &&
  /^\s*select\b/i.test(text(c)) &&
  !SQL_FNS.test(text(c)) &&
  /\bfrom\s+([a-z_]+)/i.exec(text(c))?.[1]?.toLowerCase() === table;

function arrangePurge(
  lists: Record<string, Listed[][]>,
  jobs = [{ id: J1, org_id: ORG }],
) {
  freezeClock(T0);
  const fake = createFakePool();
  fake.respond(isScan("projects"), []);
  fake.respond(isScan("assets"), []);
  fake.respond(isScan("jobs"), jobs);
  fake.respond(/advance_/i, []);
  fake.respond(isBegin, (c) => [
    fnRow(c, "begin_storage_cleanup", "erase", ["mode"]),
  ]);
  fake.respond(isFinish, (c) => [
    fnRow(c, "finish_storage_cleanup", true, ["finished"]),
  ]);
  const { store, openStore } = makeStore(fake.calls, { lists });
  return { fake, store, openStore };
}
const purge = (h: ReturnType<typeof arrangePurge>) =>
  purgeWorkspaceStorage(
    h.fake.pool as unknown as Pool,
    h.openStore as unknown as OpenPurgeStore,
    5,
    DEADLINE,
  );

describe("Verified purge of dialogue checkpoints", () => {
  it("DS-01 erases a job prefix holding checkpoints, the final WAV and a v2 manifest", async () => {
    const h = arrangePurge({ [PFX1]: [[S0, S1, S99, M1, W1], []] });

    const result = await purge(h);

    const removed = h.store.remove.mock.calls.map((args) => args[0]);
    expect(removed).toEqual([S0.key, S1.key, S99.key, M1.key, W1.key]);
    const finish = h.fake.calls.find(isFinish);
    expect(sends(finish, J1)).toBe(true);
    expect(sends(finish, "erase")).toBe(true);
    expect(result.cleaned).toBe(1);
    expect(result.deferred).toBe(0);
  });

  it("DS-02 erases a failed job that only left checkpoints", async () => {
    const h = arrangePurge({ [PFX1]: [[S0, S1], []] });

    const result = await purge(h);

    expect(h.store.remove).toHaveBeenCalledWith(S0.key);
    expect(h.store.remove).toHaveBeenCalledWith(S1.key);
    expect(h.fake.calls.filter(isFinish)).toHaveLength(1);
    expect(result.cleaned).toBe(1);
  });

  it("DS-03 keeps v1 prefixes working unchanged", async () => {
    const v1w = obj(`${PFX2}${A2}/original.wav`, OLD, 16044);
    const v1m = obj(`${PFX2}${A2}/manifest.json`, OLD, 812);
    const h = arrangePurge({ [PFX2]: [[v1w, v1m], []] }, [
      { id: J2, org_id: ORG },
    ]);

    const result = await purge(h);

    expect(h.store.remove.mock.calls.map((args) => args[0])).toEqual([
      v1w.key,
      v1m.key,
    ]);
    expect(result.cleaned).toBe(1);
  });

  it.each([
    ["a short ordinal", `${A1}/calls/1.wav`],
    ["a four-digit ordinal", `${A1}/calls/0001.wav`],
    ["another extension", `${A1}/calls/000.mp3`],
    ["a nested checkpoint path", `${A1}/calls/x/000.wav`],
    ["checkpoints outside an attempt", `calls/000.wav`],
    ["another folder", `${A1}/other/file`],
    ["a non-ASCII digit", `${A1}/calls/00١.wav`],
  ])("DS-04 stops the job on %s", async (_label, rest) => {
    const odd = obj(`${PFX1}${rest}`);
    const h = arrangePurge({ [PFX1]: [[S0, odd], []] });

    const outcome = await settle(purge(h));

    expect(h.store.remove).not.toHaveBeenCalledWith(odd.key);
    expect(h.fake.calls.filter(isFinish)).toHaveLength(0);
    expect(outcome).toEqual({
      kind: "resolved",
      value: { projects: 0, assetsPending: 0, cleaned: 0, deferred: 1 },
    });
  });
});

// ------------------------------------------------------------ inventory

const isLookup = (c: QueryCall) => /jsonb_to_recordset/i.test(text(c));
type LookupRow = {
  key: string;
  id: string;
  org_id: string;
  terminal: boolean;
  kept: boolean;
};
const row = (o: Listed, terminal: boolean, kept: boolean): LookupRow => ({
  key: o.key,
  id: J1,
  org_id: ORG,
  terminal,
  kept,
});

function arrangeInventory(
  objects: Listed[],
  lookup: LookupRow[],
  opts: {
    verifyFails?: Error;
    removeFails?: Record<string, Error>;
    lists?: Record<string, Listed[][]>;
  } = {},
) {
  freezeClock(T0);
  const fake: FakePool = createFakePool();
  fake.respond(/^\s*insert\b/i, []);
  fake.respond((c) => /^\s*update\s+storage_inventory/i.test(text(c)), {
    rows: [],
    rowCount: 1,
  });
  fake.respond(
    (c) =>
      /^\s*select\b/i.test(text(c)) &&
      /storage_inventory/i.test(text(c)) &&
      /revision/i.test(text(c)),
    [{ revision: "r-1", state: {} }],
  );
  fake.respond(isLookup, lookup);
  fake.respond(
    (c) => /\bassets\b/i.test(text(c)) && /s3_key/i.test(text(c)),
    [],
  );
  fake.respond(isBegin, (c) => [
    fnRow(c, "begin_storage_cleanup", "orphan", ["mode"]),
  ]);
  fake.respond(isFinish, (c) => [
    fnRow(c, "finish_storage_cleanup", true, ["finished"]),
  ]);
  const { store, openStore } = makeStore(fake.calls, {
    pages: [{ objects }],
    lists: opts.lists,
    verifyFails: opts.verifyFails,
    removeFails: opts.removeFails,
  });
  return { fake, store, openStore };
}
const inspect = (h: ReturnType<typeof arrangeInventory>) =>
  inspectStorageInventory(
    h.fake.pool as unknown as Pool,
    h.openStore as unknown as OpenInventoryStore,
    5,
    DEADLINE,
  );
const lookupEntries = (h: ReturnType<typeof arrangeInventory>) =>
  JSON.parse(String(h.fake.calls.find(isLookup)?.values?.[0])) as {
    key: string;
    segment: boolean;
    attempt_id: string;
  }[];

describe("Storage inventory of dialogue checkpoints", () => {
  it("DS-10 asks the database about checkpoint keys as segments of their attempt", async () => {
    const h = arrangeInventory([S0, M1, W1], []);

    await inspect(h);

    expect(lookupEntries(h)).toEqual([
      { key: S0.key, org_id: ORG, job_id: J1, attempt_id: A1, segment: true },
      { key: M1.key, org_id: ORG, job_id: J1, attempt_id: A1, segment: false },
      { key: W1.key, org_id: ORG, job_id: J1, attempt_id: A1, segment: false },
    ]);
    // In-flight checkpoints are kept for any attempt; terminal ones wait for the lease.
    const sql = text(h.fake.calls.find(isLookup)!);
    expect(sql).toMatch(
      /WHEN entry\.segment THEN j\.status IN \('ACCEPTED','PROCESSING','RECONCILING'\)/,
    );
    expect(sql).toMatch(/lease_expires_at<=statement_timestamp\(\)/);
  });

  it("DS-11 leaves a live job's checkpoints alone and does not count them as orphans", async () => {
    const h = arrangeInventory(
      [S0, S1],
      [row(S0, false, true), row(S1, false, true)],
    );

    const result = await inspect(h);

    expect(h.store.remove).not.toHaveBeenCalled();
    expect(h.store.verifyUnversioned).not.toHaveBeenCalled();
    expect(h.fake.calls.filter(isBegin)).toHaveLength(0);
    expect(result.report?.orphans).toBe("0");
    expect(result.report?.objects).toBe("2");
  });

  it("DS-12 removes only an old leftover checkpoint of a completed job, without touching its kept clip or records", async () => {
    const youngS1 = { ...S1, modified: YOUNG };
    const h = arrangeInventory(
      [S0, youngS1, M1, W1],
      [
        row(S0, true, false),
        row(youngS1, true, false),
        row(M1, true, true),
        row(W1, true, true),
      ],
    );

    const result = await inspect(h);

    expect(h.store.verifyUnversioned).toHaveBeenCalledTimes(1);
    expect(h.store.remove.mock.calls.map((args) => args[0])).toEqual([S0.key]);
    expect(h.store.list).not.toHaveBeenCalled();
    expect(h.fake.calls.filter(isBegin)).toHaveLength(0);
    expect(h.fake.calls.filter(isFinish)).toHaveLength(0);
    expect(result.report?.orphans).toBe("2");
    expect(result.report?.objects).toBe("4");
  });

  it("DS-13 never removes checkpoints whose job is unknown or not yet settled", async () => {
    const h = arrangeInventory([S0], [row(S0, false, false)]);

    const result = await inspect(h);

    expect(h.store.remove).not.toHaveBeenCalled();
    expect(result.report?.orphans).toBe("1");
  });

  it("DS-14 removes no checkpoint when the bucket is versioned", async () => {
    const h = arrangeInventory(
      [S0, S1],
      [row(S0, true, false), row(S1, true, false)],
      { verifyFails: new Error("versioned") },
    );

    const result = await inspect(h);

    expect(h.store.verifyUnversioned).toHaveBeenCalledTimes(1);
    expect(h.store.remove).not.toHaveBeenCalled();
    expect(result.report?.orphans).toBe("2");
  });

  it("DS-15 keeps going after one checkpoint fails to delete", async () => {
    const h = arrangeInventory(
      [S0, S1],
      [row(S0, true, false), row(S1, true, false)],
      { removeFails: { [S0.key]: new Error("AccessDenied") } },
    );

    const outcome = await settle(inspect(h));

    expect(h.store.remove.mock.calls.map((args) => args[0])).toEqual([
      S0.key,
      S1.key,
    ]);
    expect(outcome.kind).toBe("resolved");
  });

  it("DS-16 counts a malformed checkpoint key as an orphan that is never cleaned", async () => {
    const odd = obj(`${PFX1}${A1}/calls/1.wav`);
    const h = arrangeInventory([odd], []);

    const result = await inspect(h);

    expect(lookupEntries(h)).toEqual([]);
    expect(h.store.remove).not.toHaveBeenCalled();
    expect(result.report?.orphans).toBe("1");
  });
});
