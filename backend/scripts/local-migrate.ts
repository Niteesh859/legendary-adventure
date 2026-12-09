import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { disposablePool } from "./local-target.js";

const pool = await disposablePool();
try {
  await migrate(drizzle(pool), {
    migrationsFolder: fileURLToPath(new URL("../drizzle/", import.meta.url)),
  });
  await pool.query(`
    GRANT SELECT ON users, organizations, memberships, platform_admins, credit_accounts, jobs, projects, assets TO film_runtime;
    GRANT INSERT ON users, organizations, memberships, credit_accounts, projects TO film_runtime;
    GRANT SELECT, INSERT ON admin_audit TO film_runtime;
    GRANT USAGE ON SEQUENCE admin_audit_id_seq TO film_runtime;
    GRANT SELECT ON pricing_rules, pricing_rule_ledger, credit_reservations, credit_ledger, provider_controls TO film_runtime;
    GRANT INSERT ON jobs TO film_runtime;
    GRANT EXECUTE ON FUNCTION lock_mock_provider(), reserve_job_credits(uuid, uuid),
      record_manual_credit_grant(uuid, uuid, bigint, text, text, uuid) TO film_runtime;
    GRANT EXECUTE ON FUNCTION claim_mock_dispatch(uuid, uuid, integer),
      record_mock_dispatch(uuid, uuid, timestamptz, integer),
      expire_mock_admission(uuid, uuid) TO film_runtime;
    GRANT UPDATE (is_active) ON users TO film_runtime;
    GRANT UPDATE ON organizations, projects, assets TO film_runtime;
  `);
} finally {
  await pool.end();
}
