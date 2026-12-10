import { GetBucketVersioningCommand } from "@aws-sdk/client-s3";
import type { Pool } from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { s3OutputStore } from "../../../src/integrations/aws/local-output-store.js";
import { purgeWorkspaceStorage } from "../../../src/modules/jobs/verified-purge.js";
import type { OpenPurgeStore } from "../../../src/modules/jobs/verified-purge.js";
import { createFakePool } from "../helpers/fake-pool.js";
import type { FakePool, QueryCall } from "../helpers/fake-pool.js";
import { expectValues } from "../helpers/worker-maintenance.helpers.js";
import { SCHED, settle, spyConsole } from "../helpers/worker.helpers.js";
import {
  A1,
  A2,
  AS1,
  ENV_L_MAINT,
  J1,
  J2,
  ORG,
  P1,
  fnRow,
  freezeClock,
  isStoreEntry,
  loadHandoff,
  makeStore,
  sends,
  setWorkerEnv,
  storeOp,
  unmockAll,
} from "../helpers/worker-dlq.helpers.js";
import type { Listed } from "../helpers/worker-dlq.helpers.js";

// Function 35: Delete files (verified purge).

const T0 = 1796818500000; // 2026-12-09 12:15:00 UTC
const DEADLINE = T0 + 115000;
const OLD = new Date("2026-11-24T12:00:00Z");

const PFX1 = `org/${ORG}/jobs/${J1}/attempts/`;
const PFX2 = `org/${ORG}/jobs/${J2}/attempts/`;
const W1: Listed = {
  key: `${PFX1}${A1}/original.wav`,
  bytes: 16044,
  modified: OLD,
};
const M1: Listed = {
  key: `${PFX1}${A1}/manifest.json`,
  bytes: 812,
  modified: OLD,
};
const W2: Listed = {
  key: `${PFX2}${A2}/original.wav`,
  bytes: 16044,
  modified: OLD,
};
const M2: Listed = {
  key: `${PFX2}${A2}/manifest.json`,
  bytes: 812,
  modified: OLD,
};

// ------------------------------------------------------------ statement matchers
const SQL_FNS =
  /advance_project_purge|advance_asset_purge|begin_storage_cleanup|finish_storage_cleanup|finish_project_purge/i;
const text = (c: QueryCall) => c.text ?? "";
const mainTable = (c: QueryCall) =>
  /\bfrom\s+([a-z_]+)/i.exec(text(c))?.[1]?.toLowerCase();
const isSelect = (c: QueryCall) =>
  !isStoreEntry(c) &&
  /^\s*(with|select)\b/i.test(text(c)) &&
  !SQL_FNS.test(text(c));
const isProjectScan = (c: QueryCall) =>
  isSelect(c) &&
  mainTable(c) === "projects" &&
  /trashed/i.test(text(c)) &&
  !/purge_pending/i.test(text(c));
const isAssetScan = (c: QueryCall) =>
  isSelect(c) && mainTable(c) === "assets" && /trashed/i.test(text(c));
const isJobScan = (c: QueryCall) => isSelect(c) && mainTable(c) === "jobs";
const isFinishScan = (c: QueryCall) =>
  isSelect(c) && mainTable(c) === "projects" && /purge_pending/i.test(text(c));
const named = (fn: string) => (c: QueryCall) =>
  new RegExp(fn, "i").test(text(c));
const isAdvanceProject = named("advance_project_purge");
const isAdvanceAsset = named("advance_asset_purge");
const isBegin = named("begin_storage_cleanup");
const isFinishCleanup = named("finish_storage_cleanup");
const isFinishProject = named("finish_project_purge");

beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
afterEach(() => {
  vi.useRealTimers();
  unmockAll();
});

type Rows = { id: string; org_id: string }[];
type Arrange = {
  projects?: Rows;
  assets?: Rows;
  jobs?: Rows;
  finish?: Rows;
  lists?: Record<string, Listed[][]>;
  removeFails?: Record<string, Error>;
  verifyFails?: Error;
  setup?: (fake: FakePool) => void;
};

function arrange(opts: Arrange = {}) {
  freezeClock(T0);
  const fake = createFakePool();
  fake.respond(isProjectScan, opts.projects ?? []);
  fake.respond(isAssetScan, opts.assets ?? [{ id: AS1, org_id: ORG }]);
  fake.respond(isJobScan, opts.jobs ?? [{ id: J1, org_id: ORG }]);
  fake.respond(isFinishScan, opts.finish ?? []);
  fake.respond(isAdvanceProject, []);
  fake.respond(isAdvanceAsset, (c) => [
    fnRow(c, "advance_asset_purge", true, ["advanced"]),
  ]);
  fake.respond(isBegin, (c) => [
    fnRow(c, "begin_storage_cleanup", "erase", ["mode"]),
  ]);
  fake.respond(isFinishCleanup, (c) => [
    fnRow(c, "finish_storage_cleanup", true, ["finished"]),
  ]);
  fake.respond(isFinishProject, (c) => [
    fnRow(c, "finish_project_purge", true, ["finished"]),
  ]);
  opts.setup?.(fake);
  const { store, openStore } = makeStore(fake.calls, {
    lists: opts.lists ?? { [PFX1]: [[W1, M1], []] },
    removeFails: opts.removeFails,
    verifyFails: opts.verifyFails,
  });
  return { fake, store, openStore };
}
const asPool = (fake: FakePool) => fake.pool as unknown as Pool;
const asOpen = (open: unknown) => open as OpenPurgeStore;
const run = (h: ReturnType<typeof arrange>) =>
  purgeWorkspaceStorage(asPool(h.fake), asOpen(h.openStore), 5, DEADLINE);

describe("Delete files", () => {
  it("DE-01 advances a due clip, deletes and checks its files, then erases it (worked example)", async () => {
    const h = arrange();

    const result = await run(h);

    expectValues(h.fake.calls.find(isAdvanceAsset), [ORG, AS1]);
    expect(sends(h.fake.calls.find(isBegin), J1)).toBe(true);
    const log = h.fake.calls;
    const verifies = log.filter((c) => storeOp(c) === "verifyUnversioned");
    expect(verifies).toHaveLength(1);
    const lists = log
      .map((c, i) => ({ c, i }))
      .filter(({ c }) => storeOp(c) === "list" && c.values?.[0] === PFX1);
    expect(lists.length).toBeGreaterThanOrEqual(2);
    expect(lists[0].c.values).toEqual([PFX1, 10]);
    const removeAt = (key: string) =>
      log.findIndex((c) => storeOp(c) === "remove" && c.values?.[0] === key);
    const finishAt = log.findIndex(isFinishCleanup);
    const verifyAt = log.indexOf(verifies[0]);
    expect(removeAt(W1.key)).toBeGreaterThan(lists[0].i);
    expect(removeAt(M1.key)).toBeGreaterThan(lists[0].i);
    const secondList = lists.find(
      ({ i }) => i > Math.max(removeAt(W1.key), removeAt(M1.key)),
    );
    expect(secondList, "list after the deletes").toBeDefined();
    expect(verifyAt).toBeLessThan(lists[0].i);
    expect(finishAt).toBeGreaterThan(secondList!.i);
    expect(sends(log[finishAt], J1)).toBe(true);
    expect(sends(log[finishAt], "erase")).toBe(true);
    expect(result).toEqual({
      projects: 0,
      assetsPending: 1,
      cleaned: 1,
      deferred: 0,
    });
  });

  it("DE-02 moves a due trashed project on without counting it yet", async () => {
    const h = arrange({ projects: [{ id: P1, org_id: ORG }] });

    const result = await run(h);

    const advances = h.fake.calls.filter(isAdvanceProject);
    expect(advances).toHaveLength(1);
    expectValues(advances[0], [ORG, P1]);
    const assetScanAt = h.fake.calls.findIndex(isAssetScan);
    expect(assetScanAt).toBeGreaterThanOrEqual(0);
    expect(h.fake.calls.indexOf(advances[0])).toBeLessThan(assetScanAt);
    expect(result.projects).toBe(0);
  });

  it("DE-03 stops every deletion when the bucket is versioned", async () => {
    const h = arrange({
      jobs: [
        { id: J1, org_id: ORG },
        { id: J2, org_id: ORG },
      ],
      lists: { [PFX1]: [[W1, M1], []], [PFX2]: [[W2, M2], []] },
      verifyFails: new Error(
        "Physical deletion requires an unversioned bucket",
      ),
    });

    const outcome = await settle(run(h));

    expect(h.store.remove).not.toHaveBeenCalled();
    expect(h.fake.calls.filter(isFinishCleanup)).toHaveLength(0);
    expect(outcome).toEqual({
      kind: "resolved",
      value: { projects: 0, assetsPending: 1, cleaned: 0, deferred: 2 },
    });
  });

  it("DE-04 treats a suspended versioning state as versioned", async () => {
    const sent: unknown[] = [];
    const client = {
      send: vi.fn(async (command: unknown) => {
        sent.push(command);
        return command instanceof GetBucketVersioningCommand
          ? { Status: "Suspended" }
          : {};
      }),
    };
    const store = s3OutputStore(client as never, "film-assets-dev-audio");

    const outcome = await settle(store.verifyUnversioned());

    expect(outcome.kind).toBe("rejected");
    expect((outcome as { error: Error }).error.message).toBe(
      "Physical deletion requires an unversioned bucket",
    );
    const versioning = sent.filter(
      (c) => c instanceof GetBucketVersioningCommand,
    );
    expect(versioning).toHaveLength(1);
    expect((versioning[0] as GetBucketVersioningCommand).input.Bucket).toBe(
      "film-assets-dev-audio",
    );
  });

  it("DE-05 passes a bucket that never had versioning", async () => {
    const sent: unknown[] = [];
    const client = {
      send: vi.fn(async (command: unknown) => {
        sent.push(command);
        return {};
      }),
    };
    const store = s3OutputStore(client as never, "film-assets-dev-audio");

    const outcome = await settle(store.verifyUnversioned());

    expect(outcome.kind).toBe("resolved");
    expect(sent).toHaveLength(1);
    expect(sent[0]).toBeInstanceOf(GetBucketVersioningCommand);
  });

  it("DE-07 deletes nothing when the database refuses the cleanup", async () => {
    const h = arrange({
      setup: (fake) =>
        fake.respond(isBegin, (c) => [
          fnRow(c, "begin_storage_cleanup", null, ["mode"]),
        ]),
    });

    const result = await run(h);

    expect(h.store.list).not.toHaveBeenCalled();
    expect(h.store.remove).not.toHaveBeenCalled();
    expect(h.fake.calls.filter(isFinishCleanup)).toHaveLength(0);
    expect(result).toEqual({
      projects: 0,
      assetsPending: 1,
      cleaned: 0,
      deferred: 1,
    });
  });

  it("DE-08 stops the job when an unexpected key is under its prefix", async () => {
    const notes: Listed = {
      key: `${PFX1}${A1}/notes.txt`,
      bytes: 10,
      modified: OLD,
    };
    const h = arrange({ lists: { [PFX1]: [[W1, notes], []] } });

    const outcome = await settle(run(h));

    expect(h.store.remove).not.toHaveBeenCalledWith(notes.key);
    expect(h.fake.calls.filter(isFinishCleanup)).toHaveLength(0);
    expect(outcome.kind).toBe("resolved");
    const value = (outcome as { value: Record<string, number> }).value;
    expect(value.cleaned).toBe(0);
    expect(value.deferred).toBe(1);
  });

  it("DE-09 does not erase when files are still there after deleting", async () => {
    const h = arrange({ lists: { [PFX1]: [[W1, M1], [M1]] } });

    const result = await run(h);

    expect(h.store.remove).toHaveBeenCalledWith(W1.key);
    expect(h.store.remove).toHaveBeenCalledWith(M1.key);
    expect(h.fake.calls.filter(isFinishCleanup)).toHaveLength(0);
    expect(result.cleaned).toBe(0);
    expect(result.deferred).toBe(1);
  });

  it("DE-11 stops between jobs when the budget runs out", async () => {
    const h = arrange({
      jobs: [
        { id: J1, org_id: ORG },
        { id: J2, org_id: ORG },
      ],
      lists: { [PFX1]: [[W1, M1], []], [PFX2]: [[W2, M2], []] },
      setup: (fake) =>
        fake.respond(isFinishCleanup, (c) => {
          if (sends(c, J1)) vi.setSystemTime(DEADLINE + 1);
          return [fnRow(c, "finish_storage_cleanup", true, ["finished"])];
        }),
    });

    const result = await run(h);

    const begins = h.fake.calls.filter(isBegin);
    expect(begins).toHaveLength(1);
    expect(sends(begins[0], J1)).toBe(true);
    const storeCalls = h.fake.calls.filter(isStoreEntry);
    expect(
      storeCalls.some((c) =>
        (c.values ?? []).some(
          (v) => typeof v === "string" && v.startsWith(PFX2),
        ),
      ),
    ).toBe(false);
    expect(result.cleaned).toBe(1);
  });

  it("DE-12 goes on to the next job after a delete error on one", async () => {
    const h = arrange({
      jobs: [
        { id: J1, org_id: ORG },
        { id: J2, org_id: ORG },
      ],
      lists: { [PFX1]: [[W1, M1], []], [PFX2]: [[W2, M2], []] },
      removeFails: { [W1.key]: new Error("AccessDenied") },
    });

    const outcome = await settle(run(h));

    const finishes = h.fake.calls.filter(isFinishCleanup);
    expect(finishes.some((c) => sends(c, J1))).toBe(false);
    expect(finishes.filter((c) => sends(c, J2))).toHaveLength(1);
    expect(outcome).toEqual({
      kind: "resolved",
      value: { projects: 0, assetsPending: 1, cleaned: 1, deferred: 1 },
    });
  });

  it("DE-13 fails the step when an advance fails", async () => {
    const h = arrange({
      setup: (fake) => fake.respond(isAdvanceAsset, new Error("advance-boom")),
    });

    const outcome = await settle(run(h));

    expect(outcome.kind).toBe("rejected");
    expect(h.fake.calls.filter(isBegin)).toHaveLength(0);
    expect(h.store.remove).not.toHaveBeenCalled();
    expect(h.fake.calls.filter(isFinishCleanup)).toHaveLength(0);
  });

  it("DE-14 closes an emptied purge-pending project", async () => {
    const h = arrange({ finish: [{ id: P1, org_id: ORG }] });

    const result = await run(h);

    const closes = h.fake.calls.filter(isFinishProject);
    expect(closes).toHaveLength(1);
    expectValues(closes[0], [ORG, P1]);
    const lastCleanup = h.fake.calls.map(isFinishCleanup).lastIndexOf(true);
    expect(lastCleanup).toBeGreaterThanOrEqual(0);
    expect(h.fake.calls.indexOf(closes[0])).toBeGreaterThan(lastCleanup);
    expect(result.projects).toBe(1);
  });

  it("DE-22 hands the group size in and the purge counts out to the summary line", async () => {
    setWorkerEnv({ ...ENV_L_MAINT, DISPATCH_MAINTENANCE_BATCH: "3" });
    freezeClock(1796817600000);
    const consoleSpy = spyConsole();
    const POOL = createFakePool().pool;
    const purge = { projects: 1, assetsPending: 2, cleaned: 1, deferred: 1 };
    const h = await loadHandoff(POOL, { purge });

    const outcome = await settle(h.run({ ...SCHED }, {}));

    expect(h.steps.purgeWorkspaceStorage).toHaveBeenCalledTimes(1);
    const args = h.steps.purgeWorkspaceStorage.mock.calls[0];
    expect(args[0]).toBe(POOL);
    expect(typeof args[1]).toBe("function");
    expect(args[2]).toBe(3);
    expect(typeof args[3]).toBe("number");
    const summaries = consoleSpy.summaryLines();
    expect(summaries).toHaveLength(1);
    expect(summaries[0].purge).toEqual({
      projects: 1,
      assetsPending: 2,
      cleaned: 1,
      deferred: 1,
    });
    expect(outcome.kind).toBe("resolved");
    expect((outcome as { value: Record<string, unknown> }).value.purge).toEqual(
      purge,
    );
  });
});
