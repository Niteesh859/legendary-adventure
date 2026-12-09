import type { PoolClient } from "pg";
import { ApiError } from "../../common/api-error.js";

export async function manualCreditGrant(
  db: PoolClient,
  input: {
    org: string;
    actor: string;
    key: string;
    credits: string;
    reason: string;
    requestId: string;
  },
) {
  const { org, actor, key, credits, reason, requestId } = input;
  const target = (
    await db.query<{ is_active: boolean }>(
      "SELECT is_active FROM organizations WHERE id=$1 AND kind='PERSONAL' FOR UPDATE",
      [org],
    )
  ).rows[0];
  if (!target) throw new ApiError(404, "NOT_FOUND", "Resource not found");

  const admin = await db.query(
    `SELECT 1 FROM platform_admins a JOIN users u ON a.user_id=u.id
     WHERE u.id=$1 AND u.is_active AND a.is_active FOR SHARE OF u`,
    [actor],
  );
  if (!admin.rowCount) throw new ApiError(403, "FORBIDDEN", "Access denied");

  const prior = (
    await db.query<{ grant_id: string; credits: string; reason: string }>(
      `SELECT l.id::text AS grant_id,l.available_delta::text AS credits,a.reason
     FROM credit_ledger l JOIN admin_audit a
       ON a.target_type='credit_grant' AND a.target_id=l.id::text AND a.action='CREDIT_GRANT'
     WHERE l.org_id=$1 AND l.actor_user_id=$2 AND l.operation_key=$3`,
      [org, actor, "manual-grant:" + org + ":" + actor + ":" + key],
    )
  ).rows[0];
  if (prior) {
    if (prior.credits !== credits || prior.reason !== reason)
      throw new ApiError(
        409,
        "IDEMPOTENCY_CONFLICT",
        "Key already used for a different grant",
      );
    return { grant_id: prior.grant_id, credits: prior.credits };
  }

  if (!target.is_active)
    throw new ApiError(
      409,
      "ORGANIZATION_INACTIVE",
      "Organization must be active",
    );
  const { grant_id } = (
    await db.query<{ grant_id: string | null }>(
      "SELECT record_manual_credit_grant($1,$2,$3,$4,$5,$6)::text AS grant_id",
      [org, actor, credits, key, reason, requestId],
    )
  ).rows[0];
  if (!grant_id)
    throw new ApiError(
      409,
      "CREDIT_LIMIT",
      "Grant exceeds the credit account limit",
    );
  return { grant_id, credits };
}
