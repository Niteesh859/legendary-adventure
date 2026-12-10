import { randomUUID } from "node:crypto";
import net from "node:net";
import type { AddressInfo } from "node:net";
import type { Pool, PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createPool, transaction } from "../../../src/database/client.js";
import {
  RUNTIME_URL,
  barrier,
  ownerPool,
  within,
} from "../helpers/api-fixtures.js";

let OWNER: Pool;
const pools: Pool[] = [];
const servers: net.Server[] = [];

function pool(url = RUNTIME_URL) {
  const p = createPool(url);
  pools.push(p);
  return p;
}

async function endPool(p: Pool) {
  const i = pools.indexOf(p);
  if (i >= 0) pools.splice(i, 1);
  await p.end().catch(() => {});
}

async function countByTag(tag: string) {
  return (
    await OWNER.query<{ n: number }>(
      "select count(*)::int as n from it_scratch.tx_probe where tag = $1",
      [tag],
    )
  ).rows[0].n;
}

async function silentServer() {
  const sockets = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve()),
  );
  servers.push(server);
  (server as net.Server & { sockets?: Set<net.Socket> }).sockets = sockets;
  return (server.address() as AddressInfo).port;
}

const badDbUrl = () =>
  RUNTIME_URL.replace(
    /\/film_local$/,
    "/it_missing_" + randomUUID().slice(0, 8),
  );

/** V's callback: inserts one row under TAG and returns { id }. */
function insertV(tag: string, note: string | null = null) {
  return async (client: PoolClient) => {
    const id = randomUUID();
    await client.query(
      "insert into it_scratch.tx_probe (id, tag, note) values ($1, $2, $3)",
      [id, tag, note],
    );
    return { id };
  };
}

beforeAll(async () => {
  OWNER = await ownerPool();
  await OWNER.query("drop schema if exists it_scratch cascade");
  await OWNER.query("create schema it_scratch");
  await OWNER.query(`create table it_scratch.tx_probe (
      id   uuid primary key,
      tag  uuid not null,
      note text,
      constraint tx_probe_note_uq unique (note) deferrable initially deferred
    )`);
  await OWNER.query("grant usage on schema it_scratch to film_runtime");
  await OWNER.query(
    "grant select, insert on it_scratch.tx_probe to film_runtime",
  );
});

afterAll(async () => {
  for (const p of [...pools]) await endPool(p);
  for (const s of servers) {
    for (const socket of (s as net.Server & { sockets?: Set<net.Socket> })
      .sockets ?? [])
      socket.destroy();
    await new Promise<void>((resolve) => s.close(() => resolve()));
  }
  await OWNER?.query("drop schema if exists it_scratch cascade");
  await OWNER?.end();
});

describe("createPool", () => {
  it("CP-01 reaches the database as the restricted role", async () => {
    const p = pool();
    const result = await p.query("select 1 as n, current_user as u");
    expect(result.rows).toEqual([{ n: 1, u: "film_runtime" }]);
    await endPool(p);
  });

  it("CP-02 cancels a statement longer than 5 s (slow)", async () => {
    const p = pool();
    const start = Date.now();
    const error = await p.query("select pg_sleep(6)").then(
      () => undefined,
      (e: unknown) => e as { code?: string; message: string },
    );
    const elapsed = Date.now() - start;
    expect(error).toBeDefined();
    expect(elapsed).toBeGreaterThanOrEqual(4500);
    expect(elapsed).toBeLessThanOrEqual(5900);
    // Point 2: a server-side statement_timeout fails with SQLSTATE 57014.
    expect(error?.code).toBe("57014");
    const after = await p.query("select 1 as n");
    expect(after.rows[0].n).toBe(1);
    await endPool(p);
  }, 15_000);

  it("CP-03 never opens a fifth connection", async () => {
    const p = pool();
    const settled: { i: number; client: PoolClient }[] = [];
    const four = barrier();
    const tracked = Array.from({ length: 5 }, (_, i) =>
      p.connect().then((client) => {
        settled.push({ i, client });
        if (settled.length === 4) four.open();
        return { i, client };
      }),
    );
    await within(four.promise, 2000);
    // Bounded wait: show that the fifth does not resolve.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(settled.length).toBe(4);
    expect(p.totalCount).toBe(4);
    expect(p.waitingCount).toBe(1);
    const pendingIndex = [0, 1, 2, 3, 4].find(
      (i) => !settled.some((s) => s.i === i),
    )!;
    const held = [...settled];
    held[0].client.release();
    const fifth = await within(tracked[pendingIndex], 2000);
    for (const s of held.slice(1)) s.client.release();
    fifth.client.release();
    await endPool(p);
  });

  it("CP-04 an unreachable database fails in about 3 s", async () => {
    const port = await silentServer();
    const p = pool(
      `postgres://film_runtime:film_runtime@127.0.0.1:${port}/film_local`,
    );
    const start = Date.now();
    const error = await p.query("select 1").then(
      () => undefined,
      (e: unknown) => e,
    );
    const elapsed = Date.now() - start;
    expect(error).toBeDefined();
    expect(elapsed).toBeGreaterThanOrEqual(2500);
    expect(elapsed).toBeLessThanOrEqual(4000);
    await endPool(p);
  }, 15_000);
});

describe("transaction", () => {
  it("TX-01 commits the work and returns the value", async () => {
    const TAG = randomUUID();
    const p = pool();
    let expected: { id: string } | undefined;
    const run = async (client: PoolClient) => {
      expected = await insertV(TAG)(client);
      return expected;
    };
    const result = await transaction(p, run);
    expect(result).toEqual(expected);
    expect(await countByTag(TAG)).toBe(1);
    await endPool(p);
  });

  it("TX-02 rolls back when the callback throws and passes the error unchanged", async () => {
    const TAG = randomUUID();
    const p = pool();
    const boom = new Error("boom");
    const error = await transaction(p, async (client) => {
      await insertV(TAG)(client);
      throw boom;
    }).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBe(boom);
    expect(await countByTag(TAG)).toBe(0);
    await endPool(p);
  });

  it("TX-03 a SQL error rolls back the statements before it", async () => {
    const TAG = randomUUID();
    const p = pool();
    const error = await transaction(p, async (client) => {
      const id = randomUUID();
      await client.query(
        "insert into it_scratch.tx_probe (id, tag, note) values ($1, $2, null)",
        [id, TAG],
      );
      await client.query(
        "insert into it_scratch.tx_probe (id, tag, note) values ($1, $2, null)",
        [id, TAG],
      );
      return { id };
    }).then(
      () => undefined,
      (e: unknown) => e as { code?: string },
    );
    expect(error?.code).toBe("23505");
    expect(await countByTag(TAG)).toBe(0);
    await endPool(p);
  });

  it("TX-04 uncommitted work is invisible to other sessions", async () => {
    const TAG = randomUUID();
    const p = pool();
    const one = barrier();
    const two = barrier();
    const call = transaction(p, async (client) => {
      const value = await insertV(TAG)(client);
      one.open();
      await two.promise;
      return value;
    });
    await one.promise;
    const during = await countByTag(TAG);
    two.open();
    await call;
    expect(during).toBe(0);
    expect(await countByTag(TAG)).toBe(1);
    await endPool(p);
  });

  it("TX-05 a failure raised at COMMIT leaves nothing behind", async () => {
    const TAG = randomUUID();
    const note = "it-note-" + randomUUID();
    const p = pool();
    const error = await transaction(p, async (client) => {
      await insertV(TAG, note)(client);
      await insertV(TAG, note)(client);
      return "done";
    }).then(
      () => undefined,
      (e: unknown) =>
        e as { code?: string; constraint?: string; message: string },
    );
    expect(error?.code).toBe("23505");
    expect(`${error?.constraint ?? ""} ${error?.message ?? ""}`).toContain(
      "tx_probe_note_uq",
    );
    expect(await countByTag(TAG)).toBe(0);
    const next = await transaction(p, insertV(TAG));
    expect(next.id).toBeTypeOf("string");
    await endPool(p);
  });

  it("TX-08 the client goes back to the pool after a rollback", async () => {
    const TAG = randomUUID();
    const p = pool();
    for (let i = 0; i < 8; i += 1) {
      const boom = new Error("boom");
      await expect(
        transaction(p, async (client) => {
          await insertV(TAG)(client);
          throw boom;
        }),
      ).rejects.toBe(boom);
    }
    const ninth = await within(transaction(p, insertV(TAG)), 2000);
    expect(ninth.id).toBeTypeOf("string");
    expect(p.idleCount).toBe(p.totalCount);
    await endPool(p);
  });

  it("TX-09 a connection whose ROLLBACK fails is thrown away", async () => {
    const TAG = randomUUID();
    const p = pool();
    const fired: unknown[] = [];
    const onException = (e: unknown) =>
      fired.push({ event: "uncaughtException", e });
    const onRejection = (e: unknown) =>
      fired.push({ event: "unhandledRejection", e });
    process.on("uncaughtException", onException);
    process.on("unhandledRejection", onRejection);
    try {
      let killedPid: number | undefined;
      const error = await transaction(p, async (client) => {
        killedPid = (
          await client.query<{ pid: number }>("select pg_backend_pid() as pid")
        ).rows[0].pid;
        await OWNER.query("select pg_terminate_backend($1)", [killedPid]);
        await client.query("select 1");
        return "unreachable";
      }).then(
        () => undefined,
        (e: unknown) => e ?? new Error("rejected with nothing"),
      );
      expect(error).toBeDefined();
      expect(p.totalCount).toBe(0);
      const next = await transaction(p, async (client) => {
        const value = await insertV(TAG)(client);
        const pid = (
          await client.query<{ pid: number }>("select pg_backend_pid() as pid")
        ).rows[0].pid;
        return { ...value, pid };
      });
      expect(next.pid).not.toBe(killedPid);
      // Let any late socket error surface before checking the process events.
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(fired).toEqual([]);
    } finally {
      process.off("uncaughtException", onException);
      process.off("unhandledRejection", onRejection);
      await endPool(p);
    }
  });

  it("TX-11 five simultaneous transactions share four connections", async () => {
    const TAG = randomUUID();
    const p = pool();
    const shared = barrier();
    const events: string[] = [];
    const pids: number[] = [];
    let started = 0;
    let inFlight = 0;
    let maxInFlight = 0;
    const run = async (client: PoolClient) => {
      started += 1;
      const me = started;
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      events.push(`start${me}`);
      pids.push(
        (await client.query<{ pid: number }>("select pg_backend_pid() as pid"))
          .rows[0].pid,
      );
      if (started === 4) shared.open();
      await shared.promise;
      const value = await insertV(TAG)(client);
      inFlight -= 1;
      events.push(`finish${me}`);
      return value;
    };
    const all = Promise.all(
      Array.from({ length: 5 }, () => transaction(p, run)),
    );
    const results = await within(all, 2000);
    expect(results).toHaveLength(5);
    expect(maxInFlight).toBeLessThanOrEqual(4);
    expect(events.indexOf("start5")).toBeGreaterThan(
      events.findIndex((e) => e.startsWith("finish")),
    );
    expect(await countByTag(TAG)).toBe(5);
    expect(new Set(pids).size).toBeLessThanOrEqual(4);
    await endPool(p);
  });

  it("TX-12 with no connection the callback never runs", async () => {
    const p = pool(badDbUrl());
    const run = vi.fn(async () => "never");
    const error = await transaction(p, run).then(
      () => undefined,
      (e: unknown) => e as { code?: string },
    );
    expect(error?.code).toBe("3D000");
    expect(run).toHaveBeenCalledTimes(0);
    await endPool(p);
  });
});
