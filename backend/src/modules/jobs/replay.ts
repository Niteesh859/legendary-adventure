import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { ApiError } from "../../common/api-error.js";
import type { AdmissionRequest } from "./contracts.js";

export type DigestKeys = { current: number; keys: ReadonlyMap<number, Buffer> };
export type JobIdentity = { org: string; user: string; key: string };

export const admissionSettings = z.object({
  JOB_DISPATCH_DEADLINE_MINUTES: z.coerce
    .number()
    .int()
    .min(1)
    .max(1440)
    .default(30),
  MAX_RECONCILING_JOBS_PER_ORG: z.coerce
    .number()
    .int()
    .min(1)
    .max(100)
    .default(2),
});
export type AdmissionSettings = z.infer<typeof admissionSettings>;

export function requestDigest(
  keys: DigestKeys,
  version: number,
  identity: JobIdentity,
  request: AdmissionRequest,
) {
  const key = keys.keys.get(version);
  if (!key || key.length < 32)
    throw new ApiError(
      503,
      "REPLAY_KEY_UNAVAILABLE",
      "Request verification is unavailable",
    );
  const canonical = JSON.stringify([
    "film-assets.job-admission.v1",
    identity.org,
    identity.user,
    identity.key,
    request.project_id ?? null,
    request.service,
    request.model,
    request.input.text,
    request.input.voice_id,
    request.input.style ?? null,
    request.max_authorized_credits,
  ]);
  return createHmac("sha256", key).update(canonical).digest("hex");
}

export function equalDigest(stored: string, calculated: string) {
  return (
    /^[a-f0-9]{64}$/.test(stored) &&
    /^[a-f0-9]{64}$/.test(calculated) &&
    timingSafeEqual(Buffer.from(stored, "hex"), Buffer.from(calculated, "hex"))
  );
}
