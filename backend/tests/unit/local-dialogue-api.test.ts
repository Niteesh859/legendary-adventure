/* eslint-disable @typescript-eslint/no-explicit-any -- test fakes */
import { randomBytes } from "node:crypto";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../src/app.js";
import { approximateSpokenTokens } from "../../src/integrations/gemini/local-count.js";
import { tokenCountSettings } from "../../src/modules/pricing/token-counts.js";
import type { Phase2Dependencies } from "../../src/phase2/api.js";
import { createFakePool } from "./helpers/fake-pool.js";

// The router hands the dialogue fallback to the counter and tells the
// dispatch hook which admissions are dialogue. Admission internals and the
// counter are replaced so no database or network is needed.
const hold = vi.hoisted(() => ({
  counts: undefined as any,
  admit: undefined as any,
}));
vi.mock("../../src/modules/pricing/token-counts.js", async (importOriginal) => {
  const real =
    await importOriginal<
      typeof import("../../src/modules/pricing/token-counts.js")
    >();
  const { vi: v } = await import("vitest");
  hold.counts = v.fn(async (_p: any, _o: any, req: any) =>
    req.input.turns.map(() => 10),
  );
  return { ...real, countDialogueTurns: hold.counts };
});
vi.mock("../../src/modules/jobs/admission.js", async (importOriginal) => {
  const real =
    await importOriginal<
      typeof import("../../src/modules/jobs/admission.js")
    >();
  const { vi: v } = await import("vitest");
  const { localDialoguePolicy } = await import(
    "../../scripts/local-dialogue-pricing.js"
  );
  const { dialoguePricing } = await import(
    "../../src/modules/pricing/dialogue-estimate.js"
  );
  const policy = localDialoguePolicy();
  const price = {
    id: "40000000-0000-4000-8000-000000000009",
    policy: dialoguePricing.parse({
      version: 1,
      voices: policy.voices,
      gemini: policy.gemini,
      limits: policy.limits,
    }),
  };
  hold.admit = v.fn(async () => ({
    newlyAccepted: true,
    response: { job_id: JOB, status: "ACCEPTED" },
  }));
  return {
    ...real,
    replayDialogue: v.fn(async () => undefined),
    requireActiveProject: v.fn(async () => undefined),
    readDialoguePrice: v.fn(async () => price),
    recheckDialoguePrice: v.fn(async () => price),
    admitDialogueJob: hold.admit,
  };
});

const JOB = "50000000-0000-4000-8000-000000000101";
const ORG = "20000000-0000-4000-8000-000000000002";
const USER = "10000000-0000-4000-8000-000000000002";
const claims = {
  iss: "http://127.0.0.1:5001",
  sub: "local-owner",
  client_id: "film-local",
  scope: "film-assets/access",
  token_use: "access",
};
const body = {
  schema_version: 2,
  service: "tts",
  model: "gemini-3.8-flash-tts",
  input: {
    speakers: [
      { id: "host", voice_id: "Kore" },
      { id: "guest", voice_id: "Puck" },
    ],
    turns: [
      { speaker: "host", text: "Welcome back." },
      { speaker: "guest", text: "Glad to be here." },
    ],
  },
};

function app(dispatch: Phase2Dependencies["dispatch"]) {
  const fake = createFakePool();
  fake.respond(/FROM users/, [
    { id: USER, org_id: ORG, is_active: true, email: null },
  ]);
  fake.respond(/memberships/, [{ role: "OWNER" }]);
  const options: Phase2Dependencies = {
    pool: fake.pool as any,
    issuer: claims.iss,
    clientId: claims.client_id,
    scope: claims.scope,
    currentClaims: () => claims,
    admission: async () => ({
      settings: {
        JOB_DISPATCH_DEADLINE_MINUTES: 30,
        MAX_RECONCILING_JOBS_PER_ORG: 2,
      },
      digests: { current: 1, keys: new Map([[1, randomBytes(32)]]) },
    }),
    dialogue: {
      count: async () => 1,
      settings: tokenCountSettings.parse({ counterRevision: "test" }),
      fallback: approximateSpokenTokens,
      executionReady: true,
    },
    dispatch,
  };
  return { http: request(createApp(() => {}, options)), fake };
}

beforeEach(() => {
  hold.counts.mockClear();
  hold.admit.mockClear();
});

describe("local dialogue routes", () => {
  it("passes the approximation fallback to the estimate counter", async () => {
    const { http } = app(vi.fn());
    const res = await http.post(`/v1/orgs/${ORG}/estimates`).send(body);
    expect(res.status).toBe(200);
    expect(hold.counts).toHaveBeenCalledTimes(1);
    expect(hold.counts.mock.calls[0][6]).toBe(approximateSpokenTokens);
  });

  it("passes the fallback to admission counting and marks the dispatch as dialogue", async () => {
    const dispatch = vi.fn(async () => {});
    const { http, fake } = app(dispatch);
    const res = await http
      .post(`/v1/orgs/${ORG}/jobs`)
      .set("Idempotency-Key", "dialogue-key-1")
      .send({ ...body, max_authorized_credits: "1000" });
    expect(res.status).toBe(202);
    expect(hold.counts.mock.calls[0][6]).toBe(approximateSpokenTokens);
    expect(hold.admit).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledExactlyOnceWith(
      fake.pool,
      ORG,
      JOB,
      "dialogue",
    );
  });

  it("still answers 202 when the dialogue dispatch is deferred", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const { http } = app(async () => {
      throw new Error("Generation send deferred");
    });
    const res = await http
      .post(`/v1/orgs/${ORG}/jobs`)
      .set("Idempotency-Key", "dialogue-key-2")
      .send({ ...body, max_authorized_credits: "1000" });
    expect(res.status).toBe(202);
    expect(log).toHaveBeenCalledWith(
      JSON.stringify({ event: "job_dispatch_deferred", job_id: JOB }),
    );
    log.mockRestore();
  });
});
