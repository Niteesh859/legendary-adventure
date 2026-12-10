import type { Pool } from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inspectStorageInventory } from "../../../src/modules/jobs/storage-inventory.js";
import type { OpenInventoryStore } from "../../../src/modules/jobs/storage-inventory.js";
import { createFakePool } from "../helpers/fake-pool.js";
import type { FakePool, QueryCall } from "../helpers/fake-pool.js";
import { SCHED, settle, spyConsole } from "../helpers/worker.helpers.js";
import {
  A1,
  A2,
  A3,
  AS1,
  ENV_L_MAINT,
  J1,
  J2,
  J3,
  ORG,
  fnRow,
  freezeClock,
  loadHandoff,
  makeStore,
  sends,
  setWorkerEnv,
  unmockAll,
} from "../helpers/worker-dlq.helpers.js";
import type { Listed } from "../helpers/worker-dlq.helpers.js";

// Function 36: Clean up stray files (storage inventory and orphan sweep).

const T0 = 1796817601000; // 2026-12-09 12:00:01 UTC
const DEADLINE = T0 + 115000;
const AT_0955 = new Date("2026-12-09T09:55:00Z");
const AT_1130 = new Date("2026-12-09T11:30:00Z");

const PFX2 = `org/${ORG}/jobs/${J2}/attempts/`;
const PFX3 = `org/${ORG}/jobs/${J3}/attempts/`;
const W2: Listed = {
  key: `${PFX2}${A2}/original.wav`,
  bytes: 16044,
  modified: AT_0955,
};
const M2: Listed = {
  key: `${PFX2}${A2}/manifest.json`,
  bytes: 812,
  modified: AT_0955,
};
const W3: Listed = {
  key: `${PFX3}${A3}/original.wav`,
  bytes: 16044,
  modified: AT_0955,
};
const M3: Listed = {
  key: `${PFX3}${A3}/manifest.json`,
  bytes: 812,
  modified: AT_0955,
};

const REPORT_V = {
  objects: "2",
  bytes: "16856",
  orphans: "2",
  retained_mismatches: "0",
  completed_at: "2026-12-09T12:00:01.000Z",
};

// ------------------------------------------------------------ statement matchers
const text = (c: QueryCall) => c.text ?? "";
const isInsertRow = (c: QueryCall) =>
  /^\s*insert\b/i.test(text(c)) && /storage_inventory/i.test(text(c));
const isUpdateRow = (c: QueryCall) =>
  /^\s*update\s+storage_inventory/i.test(text(c));
const isReadRow = (c: QueryCall) =>
  /^\s*select\b/i.test(text(c)) &&
  /storage_inventory/i.test(text(c)) &&
  /revision/i.test(text(c)) &&
  !isUpdateRow(c) &&
  !isInsertRow(c);
const isLookup = (c: QueryCall) => /jsonb_to_recordset/i.test(text(c));
const isKeptScan = (c: QueryCall) =>
  /^\s*(with|select)\b/i.test(text(c)) &&
  /\bassets\b/i.test(text(c)) &&
  /s3_key/i.test(text(c)) &&
  !isLookup(c) &&
  !/storage_inventory/i.test(text(c));
const isBegin = (c: QueryCall) => /begin_storage_cleanup/i.test(text(c));
const isFinish = (c: QueryCall) => /finish_storage_cleanup/i.test(text(c));

type LookupRow = {
  key: string;
  id: string;
  org_id: string;
  terminal: boolean;
  kept: boolean;
};
const owned = (
  objs: Listed[],
  job: string,
  terminal = true,
  kept = false,
): LookupRow[] =>
  objs.map((o) => ({ key: o.key, id: job, org_id: ORG, terminal, kept }));

beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
afterEach(() => {
  vi.useRealTimers();
  unmockAll();
});

type Arrange = {
  pages?: ({ objects: Listed[]; next?: string } | Error)[];
  lookup?: LookupRow[];
  kept?: { id: string; s3_key: string; bytes: string }[];
  lists?: Record<string, Listed[][]>;
  removeFails?: Record<string, Error>;
  updateRowCount?: number;
};

function arrange(opts: Arrange = {}) {
  freezeClock(T0);
  const fake: FakePool = createFakePool();
  const state: { current: unknown } = { current: {} };
  fake.respond(isInsertRow, []);
  fake.respond(isReadRow, () => [{ revision: "r-1", state: state.current }]);
  fake.respond(isKeptScan, opts.kept ?? []);
  fake.respond(isLookup, opts.lookup ?? owned([W2, M2], J2));
  fake.respond(isBegin, (c) => [
    fnRow(c, "begin_storage_cleanup", "orphan", ["mode"]),
  ]);
  fake.respond(isFinish, (c) => [
    fnRow(c, "finish_storage_cleanup", true, ["finished"]),
  ]);
  fake.respond(isUpdateRow, { rows: [], rowCount: opts.updateRowCount ?? 1 });
  const { store, openStore } = makeStore(fake.calls, {
    pages: opts.pages ?? [{ objects: [W2, M2] }],
    lists: opts.lists ?? { [PFX2]: [[W2, M2], []] },
    removeFails: opts.removeFails,
  });
  return { fake, store, openStore, state };
}
const asPool = (fake: FakePool) => fake.pool as unknown as Pool;
const asOpen = (open: unknown) => open as OpenInventoryStore;
const run = (h: ReturnType<typeof arrange>) =>
  inspectStorageInventory(asPool(h.fake), asOpen(h.openStore), 5, DEADLINE);

/** The saved state among an UPDATE's values: the object (or JSON text of one) the code sends. */
function savedState(
  c: QueryCall | undefined,
): Record<string, unknown> | undefined {
  for (const v of c?.values ?? []) {
    let parsed: unknown = v;
    if (typeof v === "string") {
      try {
        parsed = JSON.parse(v);
      } catch {
        continue;
      }
    }
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
      return parsed as Record<string, unknown>;
  }
  return undefined;
}

describe("Clean up stray files", () => {
  it("CS-01 counts a full one-page pass and removes a refunded job's leftovers (worked example)", async () => {
    const h = arrange();

    const result = await run(h);

    expect(h.store.page).toHaveBeenCalledTimes(1);
    expect(h.store.page).toHaveBeenCalledWith(undefined, 5);
    const begin = h.fake.calls.find(isBegin);
    expect(sends(begin, J2)).toBe(true);
    expect(
      h.fake.calls.some(
        (c) => (isBegin(c) || isFinish(c)) && sends(c, "erase"),
      ),
    ).toBe(false);
    expect(h.store.verifyUnversioned).toHaveBeenCalledTimes(1);
    expect(h.store.remove).toHaveBeenCalledWith(W2.key);
    expect(h.store.remove).toHaveBeenCalledWith(M2.key);
    const finish = h.fake.calls.find(isFinish);
    expect(sends(finish, J2)).toBe(true);
    expect(sends(finish, "orphan")).toBe(true);
    const update = h.fake.calls.find(isUpdateRow);
    expect(sends(update, "r-1")).toBe(true);
    expect(savedState(update)?.latest).toEqual(REPORT_V);
    expect(result).toEqual({ complete: true, report: REPORT_V });
    // begin_storage_cleanup(p_job uuid) takes only the job id and answers
    // the mode (migration 0012); orphan reaches it as its answer, then is
    // passed on to finish_storage_cleanup (checked above).
    expect(begin?.values, "begin_storage_cleanup values").toEqual([J2]);
  });

  it("CS-02 continues the next run after the last key of the page", async () => {
    const h = arrange({
      pages: [{ objects: [W2, M2], next: M2.key }, { objects: [] }],
      lists: { [PFX2]: [[W2, M2], []] },
    });
    const first = await run(h);
    h.state.current = savedState(h.fake.calls.find(isUpdateRow));
    h.store.page.mockClear();

    await run(h);

    expect(first.complete).toBe(false);
    expect(h.store.page).toHaveBeenCalled();
    expect(h.store.page.mock.calls[0][0]).toBe(M2.key);
    expect(h.store.page.mock.calls[0][1]).toBe(5);
  });

  it("CS-03 does not count a file a live or kept job owns as an orphan", async () => {
    const h = arrange({ lookup: owned([W2, M2], J2, false, true) });

    const result = await run(h);

    expect(h.fake.calls.filter(isBegin)).toHaveLength(0);
    expect(h.store.remove).not.toHaveBeenCalled();
    expect(result.report?.orphans).toBe("0");
    expect(result.report?.objects).toBe("2");
    expect(result.report?.bytes).toBe("16856");
  });

  it("CS-04 does not touch leftovers younger than one hour", async () => {
    const young = [
      { ...W2, modified: AT_1130 },
      { ...M2, modified: AT_1130 },
    ];
    const h = arrange({
      pages: [{ objects: young }],
      lookup: owned(young, J2),
      lists: { [PFX2]: [young, []] },
    });

    const result = await run(h);

    expect(h.fake.calls.filter(isBegin)).toHaveLength(0);
    expect(h.store.remove).not.toHaveBeenCalled();
    expect(result.report?.orphans).toBe("2");
  });

  it("CS-06 counts a key of any other shape as an orphan but never cleans it", async () => {
    const other: Listed = {
      key: `org/${ORG}/notes.txt`,
      bytes: 10,
      modified: new Date("2026-12-09T09:00:00Z"),
    };
    const h = arrange({ pages: [{ objects: [other] }], lookup: [] });

    const result = await run(h);

    expect(h.fake.calls.filter(isBegin)).toHaveLength(0);
    expect(h.store.remove).not.toHaveBeenCalled();
    expect(result.report?.objects).toBe("1");
    expect(result.report?.bytes).toBe("10");
    expect(result.report?.orphans).toBe("1");
  });

  it("CS-07 cleans at most one job per page", async () => {
    const h = arrange({
      pages: [{ objects: [W2, M2, W3, M3] }],
      lookup: [...owned([W2, M2], J2), ...owned([W3, M3], J3)],
      lists: { [PFX2]: [[W2, M2], []], [PFX3]: [[W3, M3], []] },
    });

    const result = await run(h);

    const begins = h.fake.calls.filter(isBegin);
    expect(begins).toHaveLength(1);
    expect(sends(begins[0], J2)).toBe(true);
    const removed = h.store.remove.mock.calls.map((args) => args[0]);
    expect(
      removed.some((key) => key.startsWith(`org/${ORG}/jobs/${J3}/`)),
    ).toBe(false);
    expect(result.report?.orphans).toBe("4");
  });

  it("CS-09 ignores a cleanup failure", async () => {
    const h = arrange({ removeFails: { [W2.key]: new Error("AccessDenied") } });

    const outcome = await settle(run(h));

    expect(h.fake.calls.filter(isFinish)).toHaveLength(0);
    expect(outcome).toEqual({
      kind: "resolved",
      value: { complete: true, report: REPORT_V },
    });
  });

  it("CS-11 counts a kept clip missing its manifest as a retained mismatch", async () => {
    const prefix = `org/${ORG}/jobs/${J1}/attempts/${A1}/`;
    const wav: Listed = {
      key: `${prefix}original.wav`,
      bytes: 16044,
      modified: AT_0955,
    };
    const h = arrange({
      kept: [{ id: AS1, s3_key: wav.key, bytes: "16044" }],
      lists: { [PFX2]: [[W2, M2], []], [prefix]: [[wav]] },
    });

    const result = await run(h);

    expect(h.store.list).toHaveBeenCalledWith(prefix, 3);
    expect(result.report?.retained_mismatches).toBe("1");
  });

  it("CS-14 finds nothing wrong with a kept clip that has both files", async () => {
    const prefix = `org/${ORG}/jobs/${J1}/attempts/${A1}/`;
    const wav: Listed = {
      key: `${prefix}original.wav`,
      bytes: 16044,
      modified: AT_0955,
    };
    const manifest: Listed = {
      key: `${prefix}manifest.json`,
      bytes: 812,
      modified: AT_0955,
    };
    const h = arrange({
      kept: [{ id: AS1, s3_key: wav.key, bytes: "16044" }],
      lists: { [PFX2]: [[W2, M2], []], [prefix]: [[wav, manifest]] },
    });

    const result = await run(h);

    expect(result.report?.retained_mismatches).toBe("0");
  });

  it("CS-15 answers incomplete when another run saved first", async () => {
    const h = arrange({ updateRowCount: 0 });

    const result = await run(h);

    expect(result.complete).toBe(false);
    expect(result.report ?? null).toBeNull();
  });

  it("CS-16 fails the step on an S3 page error", async () => {
    const h = arrange({ pages: [new Error("SlowDown")] });

    const outcome = await settle(run(h));

    expect(outcome.kind).toBe("rejected");
    expect(h.fake.calls.filter(isUpdateRow)).toHaveLength(0);
    expect(h.fake.calls.filter(isBegin)).toHaveLength(0);
  });

  it("CS-21 hands the page size in and the inventory out to the summary line", async () => {
    setWorkerEnv({ ...ENV_L_MAINT, DISPATCH_MAINTENANCE_BATCH: "3" });
    freezeClock(1796817600000);
    const consoleSpy = spyConsole();
    const POOL = createFakePool().pool;
    const inventory = { complete: false };
    const h = await loadHandoff(POOL, { inventory });

    const outcome = await settle(h.run({ ...SCHED }, {}));

    expect(h.steps.inspectStorageInventory).toHaveBeenCalledTimes(1);
    const args = h.steps.inspectStorageInventory.mock.calls[0];
    expect(args[0]).toBe(POOL);
    expect(typeof args[1]).toBe("function");
    expect(args[2]).toBe(3);
    expect(typeof args[3]).toBe("number");
    const summaries = consoleSpy.summaryLines();
    expect(summaries).toHaveLength(1);
    expect(summaries[0].inventory).toEqual({ complete: false });
    expect(outcome.kind).toBe("resolved");
    expect(
      (outcome as { value: Record<string, unknown> }).value.inventory,
    ).toEqual(inventory);
  });

  it("CS-25 deletes only files older than one hour inside a job's prefix", async () => {
    const youngM2 = { ...M2, modified: AT_1130 };
    const h = arrange({ lists: { [PFX2]: [[W2, youngM2], [youngM2]] } });

    const outcome = await settle(run(h));

    const removed = h.store.remove.mock.calls.map((args) => args[0]);
    expect(removed).toEqual([W2.key]);
    expect(h.fake.calls.filter(isFinish)).toHaveLength(0);
    expect(outcome.kind).toBe("resolved");
  });
});
