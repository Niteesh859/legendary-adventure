import type { Pool } from "pg";
import { dispatchDialogueWake } from "./dialogue-dispatch.js";
import {
  dispatchAcceptedJob,
  type DispatchTarget,
  type SendGeneration,
} from "./dispatch.js";

export type AdmittedKind = "dialogue" | "legacy";

/**
 * Sends the first queue message for a newly admitted job. Dialogue (schema 2)
 * jobs are woken through claim_dialogue_wake, which applies the Gemini pause
 * switch and the dispatch cooldown; every other job keeps the original
 * claim_mock_dispatch path, which only claims schema 1 jobs.
 */
export function dispatchAdmittedJob(
  pool: Pool,
  target: DispatchTarget,
  send: SendGeneration,
  cooldown: number,
  kind: AdmittedKind = "legacy",
) {
  return kind === "dialogue"
    ? dispatchDialogueWake(pool, target.job_id, send, cooldown)
    : dispatchAcceptedJob(pool, target, send, cooldown);
}
