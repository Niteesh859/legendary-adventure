import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { disposablePool } from "./local-target.js";
import { grantLocalRuntime } from "./local-runtime-grants.js";

const pool = await disposablePool();
try {
  await migrate(drizzle(pool), {
    migrationsFolder: fileURLToPath(new URL("../drizzle/", import.meta.url)),
  });
  await grantLocalRuntime(pool);
} finally {
  await pool.end();
}
