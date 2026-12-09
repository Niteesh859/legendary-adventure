import { readFile } from "node:fs/promises";
import type { Pool } from "pg";

export async function grantLocalRuntime(pool: Pool) {
  const statements = await readFile(
    new URL("./runtime-grants.sql", import.meta.url),
    "utf8",
  );
  await pool.query(statements);
}
