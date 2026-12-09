import type { Pool } from "pg";
import { z } from "zod";
import {
  cleanJobStorage,
  orphanGraceMs,
  type PurgeStore,
} from "./verified-purge.js";

type ListedObject = Awaited<ReturnType<PurgeStore["list"]>>[number];
export type InventoryStore = PurgeStore & {
  page(
    next: string | undefined,
    limit: number,
  ): Promise<{ objects: ListedObject[]; next?: string }>;
};
export type OpenInventoryStore = () => Promise<InventoryStore>;
const uuid = "[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}";
const outputPath = new RegExp(
  `^org/(${uuid})/jobs/(${uuid})/attempts/(${uuid})/(original\\.wav|manifest\\.json)$`,
);
const count = z.string().regex(/^\d+$/);
const totals = z.object({
  objects: count.default("0"),
  bytes: count.default("0"),
  orphans: count.default("0"),
  retained_mismatches: count.default("0"),
});
const scanState = totals.extend({
  token: z.string().optional(),
  lastAsset: z.uuid().optional(),
  objectsDone: z.boolean().default(false),
  assetsDone: z.boolean().default(false),
  latest: totals.extend({ completed_at: z.iso.datetime() }).optional(),
});

export async function inspectStorageInventory(
  pool: Pool,
  openStore: OpenInventoryStore,
  pageSize = 10,
  deadline = Infinity,
) {
  await pool.query(
    "INSERT INTO storage_inventory(id) VALUES ('workspace') ON CONFLICT DO NOTHING",
  );
  const { revision, state } = (
    await pool.query<{ revision: string; state: unknown }>(
      "SELECT revision,state FROM storage_inventory WHERE id='workspace'",
    )
  ).rows[0];
  const scan = scanState.parse(state);
  const store = await openStore();
  let cleaned = false;
  let safeToDelete: boolean | undefined;
  const tried = new Set<string>();

  if (!scan.objectsDone && Date.now() < deadline) {
    const page = await store.page(scan.token, pageSize);
    const parsed = page.objects.flatMap((object) => {
      const match = outputPath.exec(object.key);
      return match
        ? [
            {
              key: object.key,
              org_id: match[1],
              job_id: match[2],
              attempt_id: match[3],
            },
          ]
        : [];
    });
    const observed = await pool.query<{
      key: string;
      kept: boolean;
      terminal: boolean;
      id: string;
      org_id: string;
    }>(
      `SELECT entry.key, j.id, j.org_id, coalesce(j.status IN ('COMPLETED','FAILED'),false) AS terminal,
          coalesce((j.status IN ('PROCESSING','RECONCILING') AND j.current_attempt_id=a.id)
          OR (asset.attempt_id=a.id AND asset.deletion_status<>'DELETED'),false) AS kept
       FROM jsonb_to_recordset($1) AS entry(key text,org_id uuid,job_id uuid,attempt_id uuid)
       LEFT JOIN jobs j ON j.id=entry.job_id AND j.org_id=entry.org_id
       LEFT JOIN job_attempts a ON a.id=entry.attempt_id AND a.job_id=j.id
       LEFT JOIN assets asset ON asset.job_id=j.id AND asset.org_id=j.org_id`,
      [JSON.stringify(parsed)],
    );
    const rows = new Map(observed.rows.map((row) => [row.key, row]));
    let bytes = BigInt(scan.bytes);
    let orphans = BigInt(scan.orphans);
    for (const object of page.objects) {
      bytes += BigInt(object.bytes);
      const row = rows.get(object.key);
      if (row?.kept) continue;
      orphans++;

      // S3 objects are the durable evidence for retry. Scan one known terminal
      // prefix to completion per page. Failed candidates leave other work eligible.
      if (
        !cleaned &&
        row?.terminal &&
        !tried.has(row.id) &&
        safeToDelete !== false &&
        Date.now() < deadline &&
        object.modified.getTime() <= Date.now() - orphanGraceMs
      ) {
        tried.add(row.id);
        if (safeToDelete === undefined) {
          try {
            await store.verifyUnversioned();
            safeToDelete = true;
          } catch {
            safeToDelete = false;
          }
        }
        if (safeToDelete) {
          try {
            cleaned = await cleanJobStorage(
              pool,
              store,
              row,
              "orphan",
              deadline,
            );
          } catch {
            // An inventory observation survives a failed cleanup.
          }
        }
      }
    }
    scan.objects = (
      BigInt(scan.objects) + BigInt(page.objects.length)
    ).toString();
    scan.bytes = bytes.toString();
    scan.orphans = orphans.toString();
    scan.token = page.next;
    scan.objectsDone = !page.next;
  }

  if (!scan.assetsDone && Date.now() < deadline) {
    const retained = await pool.query<{
      id: string;
      s3_key: string;
      bytes: string;
    }>(
      `SELECT a.id,a.s3_key,a.bytes::text FROM assets a JOIN jobs j ON j.id=a.job_id AND j.org_id=a.org_id
       WHERE a.media_type='audio' AND a.deletion_status IN ('ACTIVE','TRASHED')
         AND ($1::uuid IS NULL OR a.id>$1)
         AND j.billing_details->>'provider'='mock' AND j.billing_details->>'schema_version'='1'
       ORDER BY a.id LIMIT $2`,
      [scan.lastAsset ?? null, pageSize],
    );
    for (const asset of retained.rows) {
      if (Date.now() >= deadline) break;
      const prefix = asset.s3_key.slice(0, -"original.wav".length);
      const objects = outputPath.test(asset.s3_key)
        ? await store.list(prefix, 3)
        : [];
      if (
        !objects.some(
          (object) =>
            object.key === asset.s3_key && String(object.bytes) === asset.bytes,
        ) ||
        !objects.some(
          (object) =>
            object.key === prefix + "manifest.json" && object.bytes > 0,
        )
      )
        scan.retained_mismatches = (
          BigInt(scan.retained_mismatches) + 1n
        ).toString();
      scan.lastAsset = asset.id;
    }
    scan.assetsDone =
      retained.rows.length < pageSize &&
      (retained.rows.length === 0 ||
        scan.lastAsset === retained.rows.at(-1)?.id);
  }

  const complete = scan.objectsDone && scan.assetsDone;
  if (complete)
    scan.latest = {
      ...totals.parse(scan),
      completed_at: new Date().toISOString(),
    };
  const newState = complete ? { latest: scan.latest } : scan;
  const updated = await pool.query(
    "UPDATE storage_inventory SET revision=gen_random_uuid(), state=$2 WHERE id='workspace' AND revision=$1",
    [revision, newState],
  );
  if (!updated.rowCount) return { complete: false, report: undefined };
  return { complete, report: scan.latest };
}
