/* eslint-disable @typescript-eslint/no-explicit-any -- test fakes */
import { randomBytes } from "node:crypto";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../src/app.js";
import {
  approximateSpokenTokens,
  localDialogue,
} from "../../src/integrations/gemini/local-count.js";
import { tokenCountSettings } from "../../src/modules/pricing/token-counts.js";
import type { Phase2Dependencies } from "../../src/phase2/api.js";
import { createFakePool } from "./helpers/fake-pool.js";

// The router hands the dialogue fallback to the estimate counter only and
// tells the dispatch hook which admissions are dialogue. Admission internals
// and the counter are replaced so no database or network is needed; `real`
// keeps the real counter for tests that run it against the fake pool.
const hold = vi.hoisted(() => ({
  counts: undefined as any,
  real: undefined as any,
  admit: undefined as any,
  replay: undefined as any,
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
  hold.real = real.countDialogueTurns;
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
  hold.replay = v.fn(async () => undefined);
  return {
    ...real,
    replayDialogue: hold.replay,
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

function app(
  dispatch: Phase2Dependencies["dispatch"],
  dialogue: Phase2Dependencies["dialogue"] = {
    count: async () => 1,
    settings: tokenCountSettings.parse({ counterRevision: "test" }),
    fallback: approximateSpokenTokens,
    executionReady: true,
  },
) {
  const fake = createFakePool();
  fake.respond(/FROM users/, [
    { id: USER, org_id: ORG, is_active: true, email: null },
  ]);
  fake.respond(/memberships/, [{ role: "OWNER" }]);
  fake.respond(/tts_token_rate_limits/, [{ org_id: ORG }]);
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
    dialogue,
    dispatch,
  };
  return { http: request(createApp(() => {}, options)), fake };
}

beforeEach(() => {
  hold.counts.mockClear();
  hold.admit.mockClear();
  hold.replay.mockClear();
});

const noKey = () => localDialogue({ LOCAL_PHASE2: "true" })!;
const failing = (fallback = vi.fn(approximateSpokenTokens)) => ({
  count: vi.fn(async () => {
    throw new Error("counter unreachable");
  }),
  settings: tokenCountSettings.parse({ counterRevision: "test" }),
  fallback,
  executionReady: true,
});
const writes = (fake: ReturnType<typeof app>["fake"]) =>
  fake.find(/^\s*(INSERT|UPDATE)\b|\bDELETE FROM\b/i).map((call) => call.text);
const admitJob = (http: ReturnType<typeof app>["http"], key: string) =>
  http
    .post(`/v1/orgs/${ORG}/jobs`)
    .set("Idempotency-Key", key)
    .send({ ...body, max_authorized_credits: "1000" });

describe("local dialogue routes", () => {
  it("passes the approximation fallback to the estimate counter", async () => {
    const { http } = app(vi.fn());
    const res = await http.post(`/v1/orgs/${ORG}/estimates`).send(body);
    expect(res.status).toBe(200);
    expect(hold.counts).toHaveBeenCalledTimes(1);
    expect(hold.counts.mock.calls[0][6]).toBe(approximateSpokenTokens);
  });

  it("counts admission without the fallback and marks the dispatch as dialogue", async () => {
    const dispatch = vi.fn(async () => {});
    const { http, fake } = app(dispatch);
    const res = await http
      .post(`/v1/orgs/${ORG}/jobs`)
      .set("Idempotency-Key", "dialogue-key-1")
      .send({ ...body, max_authorized_credits: "1000" });
    expect(res.status).toBe(202);
    expect(hold.counts.mock.calls[0][6]).toBeUndefined();
    expect(hold.counts.mock.calls[0][7]).toBeUndefined();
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

describe("dialogue admission requires real counts", () => {
  it("refuses a job in no-key mode before counting, holding or storing the key", async () => {
    const dispatch = vi.fn(async () => {});
    const { http, fake } = app(dispatch, noKey());
    const res = await admitJob(http, "dialogue-key-3");
    expect(res.status).toBe(503);
    expect(res.body.error).toMatchObject({
      code: "TOKEN_COUNT_UNAVAILABLE",
      message:
        "Could not count this script's speech exactly. Try again shortly.",
    });
    expect(hold.replay).toHaveBeenCalledTimes(1);
    expect(hold.counts).not.toHaveBeenCalled();
    expect(hold.admit).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
    expect(writes(fake)).toEqual([]);
  });

  it("still replays an admitted job in no-key mode", async () => {
    hold.replay.mockResolvedValueOnce({
      newlyAccepted: false,
      response: { job_id: JOB, status: "ACCEPTED" },
    });
    const dispatch = vi.fn(async () => {});
    const { http } = app(dispatch, noKey());
    const res = await admitJob(http, "dialogue-key-4");
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ job_id: JOB, status: "ACCEPTED" });
    expect(hold.counts).not.toHaveBeenCalled();
    expect(hold.admit).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("answers 503 without approximating when the counter fails at admission", async () => {
    hold.counts.mockImplementationOnce(hold.real);
    const dialogue = failing();
    const dispatch = vi.fn(async () => {});
    const { http, fake } = app(dispatch, dialogue);
    const res = await admitJob(http, "dialogue-key-5");
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe("TOKEN_COUNT_UNAVAILABLE");
    expect(dialogue.count).toHaveBeenCalled();
    expect(dialogue.fallback).not.toHaveBeenCalled();
    expect(hold.admit).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
    // Only the counter's own rate-limit claim is written; no count is cached.
    expect(writes(fake)).toEqual([
      expect.stringContaining("tts_token_rate_limits"),
    ]);
  });

  it("admits with real counts from the counter", async () => {
    hold.counts.mockImplementationOnce(hold.real);
    const dialogue = {
      count: vi.fn(async () => 12),
      settings: tokenCountSettings.parse({ counterRevision: "test" }),
      fallback: vi.fn(approximateSpokenTokens),
      executionReady: true,
    };
    const dispatch = vi.fn(async () => {});
    const { http } = app(dispatch, dialogue);
    const res = await admitJob(http, "dialogue-key-6");
    expect(res.status).toBe(202);
    expect(dialogue.count).toHaveBeenCalledTimes(2);
    expect(dialogue.fallback).not.toHaveBeenCalled();
    expect(hold.admit).toHaveBeenCalledTimes(1);
    expect(hold.admit.mock.calls[0][5]).toEqual([12, 12]);
    expect(dispatch).toHaveBeenCalledTimes(1);
  });
});

describe("dialogue estimates may stay approximate", () => {
  it("quotes approximate counts in no-key mode", async () => {
    hold.counts.mockImplementationOnce(hold.real);
    const { http } = app(vi.fn(), noKey());
    const res = await http.post(`/v1/orgs/${ORG}/estimates`).send(body);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      estimated_credits: expect.any(String),
      max_credits: expect.any(String),
    });
  });

  it("quotes with the fallback when the counter fails", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    hold.counts.mockImplementationOnce(hold.real);
    const dialogue = failing();
    const { http } = app(vi.fn(), dialogue);
    const res = await http.post(`/v1/orgs/${ORG}/estimates`).send(body);
    expect(res.status).toBe(200);
    expect(res.body.max_credits).toEqual(expect.any(String));
    expect(dialogue.fallback).toHaveBeenCalledTimes(2);
    log.mockRestore();
  });
});
