import { createPool } from "../src/database/client.js";

export async function disposablePool() {
  const pool = createPool(
    "postgres://film_local:film_local@127.0.0.1:55433/film_local",
  );
  try {
    const result = await pool.query(
      "SELECT 1 FROM film_local_control.disposable WHERE current_database() = 'film_local' AND current_user = 'film_local' AND name = 'filmassets1b_database'",
    );
    if (result.rowCount !== 1)
      throw new Error("Disposable database marker missing");
    return pool;
  } catch (error) {
    await pool.end();
    throw error;
  }
}
