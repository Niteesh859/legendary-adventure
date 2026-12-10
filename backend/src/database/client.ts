import pg, { type PoolClient } from "pg";

export function createPool(connectionString: string, allowExitOnIdle = false) {
  return new pg.Pool({
    connectionString,
    allowExitOnIdle,
    max: 4,
    connectionTimeoutMillis: 3_000,
    statement_timeout: 5_000,
  });
}

export async function transaction<T>(
  pool: pg.Pool,
  run: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  let discard = false;
  // A checked-out client has no pool listener; a lost connection must not
  // surface as an uncaught error. The failing query still rejects.
  // Optional calls: minimal client stand-ins may not be event emitters.
  const onError = () => {
    discard = true;
  };
  client.on?.("error", onError);
  try {
    await client.query("BEGIN");
    const result = await run(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      discard = true;
    }
    throw error;
  } finally {
    client.release(discard);
    client.off?.("error", onError);
  }
}
