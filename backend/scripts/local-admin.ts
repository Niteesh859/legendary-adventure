import { z } from "zod";
import { transaction } from "../src/database/client.js";
import { disposablePool } from "./local-target.js";

const userId = z.uuid().parse(process.argv[2]);
const pool = await disposablePool();
try {
  await transaction(pool, async (db) => {
    const result = await db.query(
      "SELECT 1 FROM users WHERE id=$1 AND is_active FOR UPDATE",
      [userId],
    );
    if (!result.rowCount) throw new Error("Active local user required");
    const inserted = await db.query(
      "INSERT INTO platform_admins(user_id) VALUES ($1) ON CONFLICT DO NOTHING RETURNING user_id",
      [userId],
    );
    if (inserted.rowCount)
      await db.query(
        "INSERT INTO admin_audit(actor_user_id,action,target_type,target_id,reason) VALUES ($1::uuid,'ADMIN_BOOTSTRAP','user',$1::uuid::text,'Local operator bootstrap')",
        [userId],
      );
  });
} finally {
  await pool.end();
}
