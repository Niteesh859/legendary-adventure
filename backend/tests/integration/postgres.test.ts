import { Client } from "pg";
import { it, expect } from "vitest";

it("queries the isolated Compose database", async () => {
  const client = new Client({
    host: "127.0.0.1",
    port: 55432,
    user: "film_local",
    password: "film_local",
    database: "film_local",
    ssl: false,
    connectionTimeoutMillis: 3000,
  });
  try {
    await client.connect();
    expect(
      (await client.query("SELECT current_database() AS db")).rows,
    ).toEqual([{ db: "film_local" }]);
  } finally {
    await client.end();
  }
});
