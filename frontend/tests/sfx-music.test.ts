// Sound effects and Music in the UI (docs/plans/phase-8-sfx-music.md, API contract): catalog gating, the pure
// rules in lib/audio.ts, the request bodies the hosted adapter (lib/backend.ts) sends, the mock API's flow, and
// the production catalog passing sfx and bgm through from the backend.
// The production workspace is configured here (as in production-workspace.test.ts); the mock API does not depend
// on the mode, so it is driven directly.
import assert from "node:assert/strict";
import test from "node:test";

process.env.NEXT_PUBLIC_AUTH_MODE = "cognito";
process.env.NEXT_PUBLIC_API_URL = "https://prod-api.example.com";
process.env.NEXT_PUBLIC_PRODUCTION_WORKSPACE = "true";
process.env.NEXT_PUBLIC_PRODUCTION_ORIGIN = "https://film.example.com";

const audio = await import("../lib/audio");
const { serviceEnabled } = await import("../lib/catalog");
const { handle } = await import("../lib/backend");
const { localCatalog } = await import("../lib/gemini-tts");
const mock = await import("../lib/mock");

const ORG = "20000000-0000-4000-8000-000000000001";
const PROJECT = "30000000-0000-4000-8000-000000000001";
const RAVI = "10000000-0000-4000-8000-000000000002";
const RAVI_ORG = "20000000-0000-4000-8000-000000000002";
const SEED = "bytedance-seed/seed-audio-1-5";

const sfxService = (enabled = true) => ({
  service: "sfx",
  enabled,
  models: [
    {
      id: SEED,
      label: "Seed Audio 1.5",
      summary: "Sound effects from a description",
      billing_unit: "minute",
      credits_per_unit: "2200",
      limits: { prompt: { min: 3, max: 1000 }, max_output_ms: 30000 },
    },
  ],
});
const bgmService = (enabled = true) => ({
  service: "bgm",
  enabled,
  models: [
    {
      id: SEED,
      label: "Seed Audio 1.5",
      summary: "Music from a description",
      billing_unit: "minute",
      credits_per_unit: "2200",
      limits: { prompt: { min: 3, max: 1000 }, max_output_ms: 45000 },
    },
  ],
});

function onProductionOrigin(t: { after: (fn: () => void) => void }) {
  Object.defineProperty(globalThis, "location", {
    value: { protocol: "https:", origin: "https://film.example.com" },
    configurable: true,
  });
  t.after(() => Reflect.deleteProperty(globalThis, "location"));
}

type Sent = { path: string; method?: string; body?: any; headers?: any };

/** lib/backend.ts handle() with a fake backend that records each request and answers `reply`. */
async function hosted(
  method: string,
  path: string,
  body?: any,
  reply: (sent: Sent) => { status: number; data: any } = () => ({
    status: 200,
    data: {},
  }),
) {
  const sent: Sent[] = [];
  const res = await handle({
    method,
    path,
    headers: { Authorization: "Bearer t", "Idempotency-Key": "k-1" },
    body,
    fetchRaw: async (p, opts) => {
      const s = { path: p, ...opts };
      sent.push(s);
      return reply(s);
    },
  });
  return { res, sent };
}

// ---------------------------------------------------------------------------
// Catalog gating

test("pages: /sfx uses the sfx service and /music the backend's bgm", () => {
  assert.equal(audio.AUDIO_PAGES.sfx.service, "sfx");
  assert.equal(audio.AUDIO_PAGES.music.service, "bgm");
  assert.equal(audio.AUDIO_PAGES.sfx.clip, "Sound effect");
  assert.equal(audio.AUDIO_PAGES.music.clip, "Music");
});

test("gating: a page is available only when its catalog entry is enabled and has a model", () => {
  const on = { services: [sfxService(true), bgmService(true)] };
  assert.equal(serviceEnabled(on, "sfx"), true);
  assert.equal(serviceEnabled(on, "bgm"), true);
  const off = { services: [sfxService(false), bgmService(false)] };
  assert.equal(serviceEnabled(off, "sfx"), false);
  assert.equal(serviceEnabled(off, "bgm"), false);
  assert.equal(
    serviceEnabled({ services: [{ ...sfxService(true), models: [] }] }, "sfx"),
    false,
  );
  assert.equal(serviceEnabled({ services: [] }, "sfx"), false);
  assert.equal(serviceEnabled(null, "bgm"), false);
  // "music" is the route, not a service
  assert.equal(serviceEnabled(on, "music"), false);
});

// ---------------------------------------------------------------------------
// Pure rules

test("limits: from the catalog model; none without a price", () => {
  const sfx = audio.audioLimits(sfxService().models[0], audio.AUDIO_PAGES.sfx);
  assert.deepEqual(sfx, {
    creditsPerUnit: "2200",
    prompt: { min: 3, max: 1000 },
    maxOutputMs: 30000,
  });
  const bgm = audio.audioLimits(
    bgmService().models[0],
    audio.AUDIO_PAGES.music,
  );
  assert.equal(bgm?.maxOutputMs, 45000);
  // A limit the catalog leaves out falls back to the page's cut
  assert.equal(
    audio.audioLimits({ credits_per_unit: "2200" }, audio.AUDIO_PAGES.music)
      ?.maxOutputMs,
    45000,
  );
  assert.equal(audio.audioLimits(null), null);
  assert.equal(audio.audioLimits({ credits_per_unit: "x" }), null);
});

test("prompt: trimmed length within the catalog's min and max", () => {
  const limits = audio.audioLimits(sfxService().models[0])!;
  assert.equal(audio.promptLength("  rain  "), 4);
  assert.match(audio.promptProblem("", limits)!, /Describe/);
  assert.match(audio.promptProblem("  ab ", limits)!, /at least 3/);
  assert.equal(audio.promptProblem("rain", limits), null);
  assert.equal(audio.promptProblem("x".repeat(1000), limits), null);
  assert.match(
    audio.promptProblem("x".repeat(1001), limits)!,
    /1,000 characters or fewer/,
  );
});

test("request: service, trimmed prompt and the project only when there is one", () => {
  assert.deepEqual(audio.audioRequest("sfx", "  door creak ", PROJECT), {
    service: "sfx",
    prompt: "door creak",
    project_id: PROJECT,
  });
  assert.deepEqual(audio.audioRequest("bgm", "lo-fi", null), {
    service: "bgm",
    prompt: "lo-fi",
  });
});

const fmt = (n: number) => n.toLocaleString();

test("estimate line: the hold, its length, the per-minute price and the maximum; the catalog price before an estimate", () => {
  const limits = audio.audioLimits(sfxService().models[0])!;
  assert.equal(
    audio.audioEstimateLine(limits, {
      estimated_credits: "1100",
      maximum_credits: "13200",
      credits_per_minute: "2200",
      max_output_ms: 30000,
      provider_max_output_ms: 360000,
    }),
    `Reserves ${fmt(1100)} credits for 30 s. Longer clips are charged ${fmt(2200)} credits/min, up to ${fmt(13200)}.`,
  );
  const music = audio.audioLimits(
    bgmService().models[0],
    audio.AUDIO_PAGES.music,
  )!;
  assert.equal(
    audio.audioEstimateLine(music, {
      estimated_credits: "1650",
      maximum_credits: "13200",
      credits_per_minute: "2200",
      max_output_ms: 45000,
    }),
    `Reserves ${fmt(1650)} credits for 45 s. Longer clips are charged ${fmt(2200)} credits/min, up to ${fmt(13200)}.`,
  );
  // The held length falls back to the catalog's
  assert.match(
    audio.audioEstimateLine(music, {
      estimated_credits: "1650",
      maximum_credits: "13200",
    }),
    /for 45 s\./,
  );
  assert.equal(
    audio.audioEstimateLine(limits, null),
    `Charged ${fmt(2200)} credits/min of the clip.`,
  );
});

test("credits: short only when the balance is below the hold", () => {
  assert.equal(audio.shortOfCredits("1099", "1100"), true);
  assert.equal(audio.shortOfCredits("1100", "1100"), false);
  assert.equal(audio.shortOfCredits("99999999999999999999", "1100"), false);
  assert.equal(audio.shortOfCredits(undefined, "1100"), false);
  assert.equal(audio.shortOfCredits("10", null), false);
  // Below zero is short of any hold
  assert.equal(audio.shortOfCredits("-550", "1100"), true);
  assert.equal(audio.shortOfCredits(-1, "1100"), true);
});

test("credits: the hold, not the maximum, is what the balance must cover", () => {
  const est = {
    estimated_credits: "1100",
    maximum_credits: "13200",
  };
  // 5,000 covers the 1,100 hold though not the 13,200 maximum: the job can start
  assert.equal(audio.shortOfCredits("5000", est.estimated_credits), false);
  assert.equal(audio.shortOfCredits("1099", est.estimated_credits), true);
  assert.equal(
    audio.shortText(est.estimated_credits, "1099"),
    `Not enough credits. This needs ${fmt(1100)} to start, you have ${fmt(1099)}.`,
  );
  assert.equal(
    audio.shortText("1650", "-2100"),
    `Not enough credits. This needs ${fmt(1650)} to start, you have ${fmt(-2100)}.`,
  );
});

test("overage: told only when the charge is above the hold, with the extra and the held length", () => {
  assert.equal(
    audio.overageText(
      { reserved_credits: "1100", charged_credits: "1650" },
      30000,
    ),
    "This clip came out longer than the 30 s reserved, so 550 more credits were charged.",
  );
  assert.equal(
    audio.overageText(
      { reserved_credits: "1650", charged_credits: "4650" },
      45000,
    ),
    `This clip came out longer than the 45 s reserved, so ${fmt(3000)} more credits were charged.`,
  );
  // Equal, smaller or not charged yet: nothing extra to say
  assert.equal(
    audio.overageText(
      { reserved_credits: "1100", charged_credits: "1100" },
      30000,
    ),
    null,
  );
  assert.equal(
    audio.overageText(
      { reserved_credits: "1100", charged_credits: "400" },
      30000,
    ),
    null,
  );
  assert.equal(
    audio.overageText(
      { reserved_credits: "1100", charged_credits: null },
      30000,
    ),
    null,
  );
});

test("balance: below zero is recognised and keeps its sign when shown", () => {
  assert.equal(audio.balanceNegative("-550"), true);
  assert.equal(audio.balanceNegative("-99999999999999999999"), true);
  assert.equal(audio.balanceNegative(-1), true);
  assert.equal(audio.balanceNegative("0"), false);
  assert.equal(audio.balanceNegative("-0"), false);
  assert.equal(audio.balanceNegative("5070"), false);
  assert.equal(audio.balanceNegative(undefined), false);
  assert.equal(audio.balanceNegative("x"), false);
  assert.match(
    audio.shortText("1100", "-1234"),
    new RegExp(`you have ${fmt(-1234)}\\.$`),
  );
  assert.ok(fmt(-1234).startsWith("-"));
});

test("balance tooltip: the last extra-length charge and a balance below zero", () => {
  const overage = (service: string, credits = "550") => ({
    job_id: "j-1",
    service,
    credits,
    created_at: "2026-12-12T10:00:00.000Z",
  });
  const ABOVE =
    "A Sound effect clip came out longer than reserved, so 550 more credits were charged.";
  const BELOW = "Your balance is below zero; top up to keep generating.";
  assert.deepEqual(
    audio.balanceNotes({ available: "3000", last_overage: overage("sfx") }),
    [ABOVE],
  );
  assert.deepEqual(
    audio.balanceNotes({
      available: "-2100",
      last_overage: overage("bgm", "3000"),
    }),
    [
      `A Music clip came out longer than reserved, so ${fmt(3000)} more credits were charged.`,
      BELOW,
    ],
  );
  // Below zero without a recent extra charge (older than 30 days)
  assert.deepEqual(
    audio.balanceNotes({ available: "-10", last_overage: null }),
    [BELOW],
  );
  assert.deepEqual(
    audio.balanceNotes({ available: "3000", last_overage: null }),
    [],
  );
  assert.deepEqual(audio.balanceNotes({ available: "3000" }), []);
  assert.deepEqual(audio.balanceNotes(null), []);
});

test("paused: 503 PROVIDER_UNAVAILABLE shows the backend's message, else the fixed one", () => {
  assert.equal(
    audio.AUDIO_PAUSED,
    "Sound effects and Music are temporarily unavailable. Try again in 15 minutes or contact your admin.",
  );
  assert.equal(
    audio.audioPausedText({ message: "Paused for maintenance until 14:00." }),
    "Paused for maintenance until 14:00.",
  );
  assert.equal(audio.audioPausedText({ message: "" }), audio.AUDIO_PAUSED);
  assert.equal(
    audio.audioPausedText({ message: "Request failed with status 503." }),
    audio.AUDIO_PAUSED,
  );
  assert.equal(audio.audioPausedText(null), audio.AUDIO_PAUSED);
});

test("clip: the job's asset_id, else the listed asset with the job's id", () => {
  assert.equal(audio.jobClip({ id: "j1", asset_id: "a0" }, []), "a0");
  const items = [
    { id: "a1", job_id: "j0" },
    { id: "a2", job_id: "j1" },
  ];
  assert.equal(audio.jobClip({ id: "j1", asset_id: null }, items), "a2");
  assert.equal(audio.jobClip({ id: "j9" }, items), null);
});

// ---------------------------------------------------------------------------
// Hosted adapter (lib/backend.ts): request bodies and answers

test("hosted estimate: only the contract's fields; answer in the UI's shape", async () => {
  const { res, sent } = await hosted(
    "POST",
    `/v1/orgs/${ORG}/estimates`,
    {
      service: "sfx",
      prompt: "door creak",
      project_id: PROJECT,
      model: "ignored",
    },
    () => ({
      status: 200,
      data: {
        estimated_credits: "1100",
        max_credits: "13200",
        pricing_version: 1,
        credits_per_minute: "2200",
        max_output_ms: 30000,
        provider_max_output_ms: 360000,
      },
    }),
  );
  assert.equal(sent.length, 1);
  assert.equal(sent[0].path, `/v1/orgs/${ORG}/estimates`);
  assert.deepEqual(sent[0].body, {
    service: "sfx",
    prompt: "door creak",
    project_id: PROJECT,
  });
  assert.equal(sent[0].headers["Idempotency-Key"], undefined);
  assert.equal(res.status, 200);
  assert.deepEqual(res.data, {
    estimated_credits: "1100",
    maximum_credits: "13200",
    estimated_output_ms: null,
    credits_per_minute: "2200",
    max_output_ms: 30000,
    provider_max_output_ms: 360000,
  });
});

test("hosted job: the estimate body plus max_authorized_credits, with the Idempotency-Key", async () => {
  const { res, sent } = await hosted(
    "POST",
    `/v1/orgs/${ORG}/jobs`,
    { service: "bgm", prompt: "lo-fi beat", max_authorized_credits: 13200 },
    () => ({
      status: 202,
      data: {
        job_id: "j-1",
        status: "ACCEPTED",
        reserved_credits: "1650",
        service: "bgm",
      },
    }),
  );
  assert.deepEqual(sent[0].body, {
    service: "bgm",
    prompt: "lo-fi beat",
    max_authorized_credits: "13200",
  });
  assert.equal(sent[0].headers["Idempotency-Key"], "k-1");
  assert.equal(sent[0].headers.Authorization, "Bearer t");
  assert.equal(res.status, 202);
  assert.deepEqual(res.data, {
    job_id: "j-1",
    status: "ACCEPTED",
    reserved_credits: "1650",
    service: "bgm",
  });
});

test("hosted clips: the service filter is passed on and each clip keeps its job's service", async () => {
  const { res, sent } = await hosted(
    "GET",
    `/v1/orgs/${ORG}/assets?service=tts,sfx,bgm&limit=30`,
    undefined,
    () => ({
      status: 200,
      data: {
        items: [
          {
            id: "a-1",
            job_id: "j-1",
            service: "sfx",
            duration_ms: "6000",
            status: "ACTIVE",
          },
          { id: "a-2", job_id: "j-2", duration_ms: "1000", status: "ACTIVE" },
        ],
        next_cursor: null,
      },
    }),
  );
  assert.match(sent[0].path, /[?&]service=tts%2Csfx%2Cbgm(&|$)/);
  assert.deepEqual(
    res.data.items.map((clip: any) => clip.service),
    ["sfx", "tts"],
  );
});

test("hosted errors: SERVICE_DISABLED passes through, ACTIVE_JOB_LIMIT and INVALID_REQUEST are renamed", async () => {
  const body = {
    service: "sfx",
    prompt: "rain",
    max_authorized_credits: "1100",
  };
  const reply = (status: number, code: string) => () => ({
    status,
    data: { error: { code, message: code, request_id: "r-1" } },
  });
  const disabled = await hosted(
    "POST",
    `/v1/orgs/${ORG}/jobs`,
    body,
    reply(503, "SERVICE_DISABLED"),
  );
  assert.equal(disabled.res.status, 503);
  assert.equal(disabled.res.data.error.code, "SERVICE_DISABLED");
  const busy = await hosted(
    "POST",
    `/v1/orgs/${ORG}/jobs`,
    body,
    reply(409, "ACTIVE_JOB_LIMIT"),
  );
  assert.equal(busy.res.data.error.code, "ACTIVE_JOB_EXISTS");
  const broke = await hosted(
    "POST",
    `/v1/orgs/${ORG}/jobs`,
    body,
    reply(402, "INSUFFICIENT_CREDITS"),
  );
  assert.equal(broke.res.status, 402);
  assert.equal(broke.res.data.error.code, "INSUFFICIENT_CREDITS");
  const bad = await hosted(
    "POST",
    `/v1/orgs/${ORG}/estimates`,
    body,
    reply(400, "INVALID_REQUEST"),
  );
  assert.equal(bad.res.data.error.code, "VALIDATION_FAILED");
  assert.match(bad.res.data.error.message, /description/);
});

test("hosted errors: 503 PROVIDER_UNAVAILABLE keeps its code and the backend's message", async () => {
  const body = {
    service: "bgm",
    prompt: "calm piano",
    max_authorized_credits: "13200",
  };
  const paused = await hosted("POST", `/v1/orgs/${ORG}/jobs`, body, () => ({
    status: 503,
    data: {
      error: {
        code: "PROVIDER_UNAVAILABLE",
        message: audio.AUDIO_PAUSED,
        request_id: "r-2",
      },
    },
  }));
  assert.equal(paused.res.status, 503);
  assert.equal(paused.res.data.error.code, "PROVIDER_UNAVAILABLE");
  assert.equal(
    audio.audioPausedText(paused.res.data.error),
    audio.AUDIO_PAUSED,
  );
  // No message from the backend: the page's fixed text
  const bare = await hosted("POST", `/v1/orgs/${ORG}/jobs`, body, () => ({
    status: 503,
    data: { error: { code: "PROVIDER_UNAVAILABLE" } },
  }));
  assert.equal(bare.res.data.error.code, "PROVIDER_UNAVAILABLE");
  assert.equal(audio.audioPausedText(bare.res.data.error), audio.AUDIO_PAUSED);
});

test("hosted balance: a balance below zero and the last extra-length charge pass through", async () => {
  const balance = {
    available: "-2100",
    reserved: "0",
    last_overage: {
      job_id: "j-9",
      service: "bgm",
      credits: "3000",
      created_at: "2026-12-12T10:00:00.000Z",
    },
  };
  const { res, sent } = await hosted(
    "GET",
    `/v1/orgs/${ORG}/credits/balance`,
    undefined,
    () => ({ status: 200, data: balance }),
  );
  assert.equal(sent[0].path, `/v1/orgs/${ORG}/credits/balance`);
  assert.deepEqual(res.data, balance);
  assert.equal(audio.balanceNegative(res.data.available), true);
  assert.equal(audio.balanceNotes(res.data).length, 2);
});

// ---------------------------------------------------------------------------
// Production catalog

test("production catalog: sfx and bgm pass through from the backend, enabled or not", async (t) => {
  onProductionOrigin(t);
  const services = [
    { service: "tts", enabled: true, models: [{ id: "remote-tts" }] },
    sfxService(true),
    bgmService(false),
  ];
  const { res, sent } = await hosted(
    "GET",
    `/v1/orgs/${ORG}/catalog`,
    undefined,
    () => ({ status: 200, data: { services } }),
  );
  assert.deepEqual(
    sent.map((s) => s.path),
    [`/v1/orgs/${ORG}/catalog`],
  );
  assert.deepEqual(res.data.services, [
    localCatalog().services[0],
    sfxService(true),
    bgmService(false),
  ]);
  assert.equal(serviceEnabled(res.data, "sfx"), true);
  assert.equal(serviceEnabled(res.data, "bgm"), false);
});

// ---------------------------------------------------------------------------
// Mock API flow (local mock mode)

const realNow = Date.now;
let skew = 0;
Date.now = () => realNow() + skew;
const fresh = () => {
  skew = 0;
  mock.resetMock();
};
async function call(
  method: string,
  path: string,
  { body, key }: { body?: any; key?: string } = {},
) {
  const headers: Record<string, string> = { "x-dev-user": RAVI };
  if (key) headers["Idempotency-Key"] = key;
  return mock.handle({ method, path, headers, body });
}
const org = (path: string) => `/v1/orgs/${RAVI_ORG}${path}`;

test("mock catalog: sfx and bgm enabled with the contract's model and limits", async () => {
  fresh();
  const { data } = await call("GET", org("/catalog"));
  const sfx = data.services.find((s: any) => s.service === "sfx");
  const bgm = data.services.find((s: any) => s.service === "bgm");
  assert.deepEqual(sfx, sfxService(true));
  assert.deepEqual(bgm, bgmService(true));
  assert.equal(serviceEnabled(data, "sfx"), true);
});

test("mock estimate: the fixed hold per service and the provider's maximum; prompt limits checked", async () => {
  fresh();
  const sfx = await call("POST", org("/estimates"), {
    body: audio.audioRequest("sfx", "a door creaks open", null),
  });
  assert.equal(sfx.status, 200);
  assert.deepEqual(sfx.data, {
    estimated_credits: "1100",
    maximum_credits: "13200",
    estimated_output_ms: null,
    credits_per_minute: "2200",
    max_output_ms: 30000,
    provider_max_output_ms: 360000,
  });
  const bgm = await call("POST", org("/estimates"), {
    body: audio.audioRequest("bgm", "calm lo-fi", null),
  });
  assert.equal(bgm.data.estimated_credits, "1650");
  assert.equal(bgm.data.maximum_credits, "13200");
  assert.equal(bgm.data.max_output_ms, 45000);
  assert.equal(bgm.data.provider_max_output_ms, 360000);
  const short = await call("POST", org("/estimates"), {
    body: audio.audioRequest("sfx", "ab", null),
  });
  assert.equal(short.status, 400);
  assert.equal(short.data.error.code, "VALIDATION_FAILED");
});

test("mock job: one WAV clip titled for the service, charged on its length, in the clip library", async () => {
  fresh();
  const body = audio.audioRequest(
    "sfx",
    "thunder rolling in the distance",
    null,
  );
  const est = (await call("POST", org("/estimates"), { body })).data;
  const noKey = await call("POST", org("/jobs"), {
    body: { ...body, max_authorized_credits: est.maximum_credits },
  });
  assert.equal(noKey.status, 400);
  const low = await call("POST", org("/jobs"), {
    body: { ...body, max_authorized_credits: "1000" },
    key: "sfx-low",
  });
  assert.equal(low.data.error.code, "AUTHORIZATION_TOO_LOW");
  // Authorizing only the hold is too low: the job may cost up to the maximum
  const holdOnly = await call("POST", org("/jobs"), {
    body: { ...body, max_authorized_credits: est.estimated_credits },
    key: "sfx-hold",
  });
  assert.equal(holdOnly.data.error.code, "AUTHORIZATION_TOO_LOW");
  assert.equal(holdOnly.data.error.details.required, "13200");
  // 5,070 available covers the hold, not the maximum: accepted, holding 1,100
  const before = (await call("GET", org("/credits/balance"))).data;
  assert.ok(Number(before.available) < 13200);
  const accepted = await call("POST", org("/jobs"), {
    body: { ...body, max_authorized_credits: est.maximum_credits },
    key: "sfx-1",
  });
  assert.equal(accepted.status, 202);
  assert.equal(accepted.data.service, "sfx");
  assert.equal(accepted.data.reserved_credits, "1100");
  // The same key and body give the same job
  const again = await call("POST", org("/jobs"), {
    body: { ...body, max_authorized_credits: est.maximum_credits },
    key: "sfx-1",
  });
  assert.equal(again.data.job_id, accepted.data.job_id);

  skew += 60_000;
  const job = (await call("GET", org(`/jobs/${accepted.data.job_id}`))).data;
  assert.equal(job.status, "COMPLETED");
  assert.equal(job.service, "sfx");
  assert.ok(Number(job.charged_credits) >= 1);
  assert.ok(Number(job.charged_credits) <= 1100);

  const { data: list } = await call("GET", org("/assets?service=tts,sfx,bgm"));
  const clipId = audio.jobClip({ id: job.id }, list.items);
  assert.equal(clipId, job.asset_id);
  const clip = list.items.find((a: any) => a.id === clipId);
  assert.equal(clip.title, "Sound effect");
  assert.equal(clip.service, "sfx");
  assert.equal(clip.summary, "thunder rolling in the distance");
  assert.ok(clip.duration_ms > 0 && clip.duration_ms <= 30000);
  // Not among the Speak page's takes
  const { data: takes } = await call("GET", org("/assets?service=tts"));
  assert.ok(!takes.items.some((a: any) => a.id === clipId));
});

test("mock job: music in a project; 'fail' in the prompt fails it and returns the credits", async () => {
  fresh();
  const { data: projects } = await call("GET", org("/projects"));
  const project = projects.items.find((p: any) => !p.is_archived)?.id ?? null;
  const body = audio.audioRequest("bgm", "this should fail", project);
  const res = await call("POST", org("/jobs"), {
    body: { ...body, max_authorized_credits: "13200" },
    key: "bgm-fail",
  });
  assert.equal(res.status, 202);
  skew += 60_000;
  const job = (await call("GET", org(`/jobs/${res.data.job_id}`))).data;
  assert.equal(job.status, "FAILED");
  assert.equal(job.project_id, project);
  assert.equal(job.charged_credits, null);
  const { data: ledger } = await call("GET", org("/credits/ledger?limit=100"));
  const mine = ledger.items.filter((e: any) => e.job_id === job.id);
  assert.deepEqual(mine.map((e: any) => e.kind).sort(), ["RELEASE", "RESERVE"]);
  assert.equal(
    mine.reduce((n: number, e: any) => n + Number(e.available_delta), 0),
    0,
  );
});

test("mock job: 'overage' makes a clip longer than the hold; the extra is charged and reported", async () => {
  fresh();
  const body = audio.audioRequest("sfx", "overage: a long storm", null);
  const est = (await call("POST", org("/estimates"), { body })).data;
  const res = await call("POST", org("/jobs"), {
    body: { ...body, max_authorized_credits: est.maximum_credits },
    key: "sfx-long",
  });
  assert.equal(res.status, 202);
  assert.equal(res.data.reserved_credits, "1100");
  skew += 60_000;
  const job = (await call("GET", org(`/jobs/${res.data.job_id}`))).data;
  assert.equal(job.status, "COMPLETED");
  assert.ok(Number(job.charged_credits) > 1100);
  assert.ok(Number(job.charged_credits) <= 13200);
  const extra = Number(job.charged_credits) - 1100;
  assert.equal(
    audio.overageText(job, 30000),
    `This clip came out longer than the 30 s reserved, so ${fmt(extra)} more credits were charged.`,
  );
  const { data: list } = await call("GET", org("/assets?service=sfx"));
  const clip = list.items.find((a: any) => a.id === job.asset_id);
  assert.ok(clip.duration_ms > 30000);
  const { data: ledger } = await call("GET", org("/credits/ledger?limit=100"));
  const mine = ledger.items.filter((e: any) => e.job_id === job.id);
  assert.deepEqual(mine.map((e: any) => e.kind).sort(), [
    "OVERAGE",
    "RESERVE",
    "SETTLE",
  ]);
  assert.equal(
    mine.reduce((n: number, e: any) => n + Number(e.available_delta), 0),
    -Number(job.charged_credits),
  );
  const { data: balance } = await call("GET", org("/credits/balance"));
  assert.deepEqual(balance.last_overage, {
    job_id: job.id,
    service: "sfx",
    credits: String(extra),
    created_at: balance.last_overage.created_at,
  });
});

test("mock job: extra charges the org cannot cover take the balance below zero", async () => {
  fresh();
  const start = Number(
    (await call("GET", org("/credits/balance"))).data.available,
  );
  const body = audio.audioRequest("bgm", "overage: an epic score", null);
  const est = (await call("POST", org("/estimates"), { body })).data;
  const ids: string[] = [];
  for (const key of ["bgm-long-1", "bgm-long-2"]) {
    const res = await call("POST", org("/jobs"), {
      body: { ...body, max_authorized_credits: est.maximum_credits },
      key,
    });
    assert.equal(res.status, 202);
    ids.push(res.data.job_id);
  }
  skew += 60_000;
  let charged = 0;
  for (const id of ids) {
    const job = (await call("GET", org(`/jobs/${id}`))).data;
    assert.equal(job.status, "COMPLETED");
    charged += Number(job.charged_credits);
  }
  const { data: balance } = await call("GET", org("/credits/balance"));
  // These two jobs took `charged` from the balance (other seeded jobs may also settle meanwhile)
  const { data: ledger } = await call("GET", org("/credits/ledger?limit=100"));
  assert.equal(
    ledger.items
      .filter((e: any) => ids.includes(e.job_id))
      .reduce((n: number, e: any) => n + Number(e.available_delta), 0),
    -charged,
  );
  assert.ok(start - charged < 0);
  assert.ok(Number(balance.available) < 0);
  assert.match(balance.available, /^-\d+$/);
  assert.equal(balance.last_overage.service, "bgm");
  assert.deepEqual(audio.balanceNotes(balance), [
    `A Music clip came out longer than reserved, so ${fmt(Number(balance.last_overage.credits))} more credits were charged.`,
    "Your balance is below zero; top up to keep generating.",
  ]);
  // Below zero, the next job is refused: the hold is not covered
  assert.equal(
    audio.shortOfCredits(balance.available, est.estimated_credits),
    true,
  );
  const refused = await call("POST", org("/jobs"), {
    body: { ...body, max_authorized_credits: est.maximum_credits },
    key: "bgm-long-3",
  });
  assert.equal(refused.status, 402);
  assert.equal(refused.data.error.code, "INSUFFICIENT_CREDITS");
  assert.equal(refused.data.error.details.required, "1650");
});

test("mock job: 'paused' is refused with 503 PROVIDER_UNAVAILABLE and its message", async () => {
  fresh();
  const body = audio.audioRequest("sfx", "paused rain", null);
  const res = await call("POST", org("/jobs"), {
    body: { ...body, max_authorized_credits: "13200" },
    key: "sfx-paused",
  });
  assert.equal(res.status, 503);
  assert.equal(res.data.error.code, "PROVIDER_UNAVAILABLE");
  assert.equal(audio.audioPausedText(res.data.error), audio.AUDIO_PAUSED);
});
