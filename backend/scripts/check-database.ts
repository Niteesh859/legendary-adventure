import { readFile } from "node:fs/promises";
import { parseEnv } from "node:util";
import { Client } from "pg";

async function checkDatabase() {
  const env = parseEnv(
    await readFile(new URL("../.env", import.meta.url), "utf8"),
  );
  const connectionString = env.DATABASE_URL_POOLED || env.DATABASE_URL;
  if (!connectionString) throw new Error("missing-url");

  const url = new URL(connectionString);
  if (
    !["postgresql:", "postgres:"].includes(url.protocol) ||
    !url.hostname.endsWith(".neon.tech")
  ) {
    throw new Error("invalid-neon-url");
  }
  url.searchParams.set("sslmode", "verify-full");
  const client = new Client({
    connectionString: url.toString(),
    connectionTimeoutMillis: 15000,
    query_timeout: 5000,
  });
  try {
    await client.connect();
    await client.query("SELECT 1");
    console.log("Neon connection verified.");
  } finally {
    await client.end();
  }
}

checkDatabase().catch((error: unknown) => {
  const code =
    error instanceof Error && "code" in error ? String(error.code) : "";
  const reason = /^[A-Z0-9_]{2,40}$/.test(code) ? ` (${code})` : "";
  console.error(
    `Neon connection check failed${reason}. Check backend/.env and database connectivity.`,
  );
  process.exitCode = 1;
});
