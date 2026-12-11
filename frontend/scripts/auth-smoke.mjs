import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";

const { PLAYWRIGHT_MODULE, CHROMIUM_PATH, NEXT_PUBLIC_DEV_TTS_PREVIEW } =
  process.env;
const preview = NEXT_PUBLIC_DEV_TTS_PREVIEW === "true";
assert.ok(
  PLAYWRIGHT_MODULE,
  "Set PLAYWRIGHT_MODULE to an installed playwright-core entry point.",
);
const { chromium } = await import(pathToFileURL(PLAYWRIGHT_MODULE).href);

const origin = process.env.SMOKE_FRONTEND_ORIGIN ?? "http://localhost:3000";
assert.match(origin, /^http:\/\/localhost:\d+$/);
const login = "https://login.fixture.test";
const org = "10000000-0000-4000-8000-000000000001";
const project = "10000000-0000-4000-8000-000000000002";
const job = "10000000-0000-4000-8000-000000000003";
const asset = "10000000-0000-4000-8000-000000000004";
const nextJob = "10000000-0000-4000-8000-000000000006";
const nextAsset = "10000000-0000-4000-8000-000000000007";
const created_at = "2026-12-10T01:00:00.000Z";
const scope = "openid email profile film-assets/access";
const workspace = "/v1/orgs/" + org;
const projectList = workspace + "/projects";
const jobList = workspace + "/jobs";
const assetList = workspace + "/assets";
const wavPath = "/fixture/original.wav";
const wav = Buffer.alloc(32044);
wav.write("RIFF", 0);
wav.writeUInt32LE(wav.length - 8, 4);
wav.write("WAVEfmt ", 8);
wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20);
wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(16000, 24);
wav.writeUInt32LE(32000, 28);
wav.writeUInt16LE(2, 32);
wav.writeUInt16LE(16, 34);
wav.write("data", 36);
wav.writeUInt32LE(wav.length - 44, 40);
const walletBalance = "9007199254740993";
const fixtures = {
  "/v1/me": {
    id: "10000000-0000-4000-8000-000000000005",
    org_id: org,
    email: "fixture@example.test",
  },
  "/v1/orgs": { items: [{ id: org, name: "Fixture Studio", role: "OWNER" }] },
  [jobList]: {
    items: [
      {
        id: job,
        project_id: project,
        service: "tts",
        status: "COMPLETED",
        reserved_credits: "3",
        charged_credits: "2",
        safe_error_code: null,
        created_at,
      },
    ],
    next_cursor: job,
  },
  [assetList]: {
    items: [
      {
        id: asset,
        project_id: project,
        job_id: job,
        status: "ACTIVE",
        title: "Fixture Clip",
        media_type: "audio",
        duration_ms: "1000",
        bytes: "32044",
        created_at,
        trashed_at: null,
        purge_after: null,
      },
    ],
    next_cursor: asset,
  },
  [workspace + "/credits/balance"]: { available: walletBalance, reserved: "3" },
  [assetList + "/" + asset + "/url"]: {
    url: "http://127.0.0.1:4101" + wavPath,
    expires_at: "2026-12-10T01:05:00.000Z",
  },
};
fixtures[jobList + "/" + job] = fixtures[jobList].items[0];
const archivedProjects = Array.from({ length: 1000 }, (_, index) => ({
  id: `10000000-0000-4000-8000-${String(index + 100).padStart(12, "0")}`,
  name: `Archived project ${index + 1}`,
  status: "ARCHIVED",
  created_at,
  trashed_at: null,
  purge_after: null,
}));
const lastProject = {
  ...archivedProjects[0],
  id: project,
  name: "Fixture Project",
  status: "ACTIVE",
};
const allProjects = [...archivedProjects, lastProject];
const requests = [];
const submissions = [];
const queuedJob = "10000000-0000-4000-8000-000000000099";
const issued = new Set();
let denyOrigin = false;
let denyAccess = false;
const server = createServer(async (req, res) => {
  const { pathname: path, searchParams } = new URL(req.url, origin);
  const { method, headers } = req;
  requests.push({ method, path });
  if (!denyOrigin && headers.origin === origin) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Authorization, Content-Type, Idempotency-Key",
    );
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Max-Age", "0");
  }
  if (method === "OPTIONS") return res.writeHead(204).end();
  if (path === wavPath) {
    if (headers.authorization) return res.writeHead(400).end();
    return res.writeHead(200, { "Content-Type": "audio/wav" }).end(wav);
  }
  if (denyAccess || !issued.has(headers.authorization?.slice(7))) {
    return res
      .writeHead(401, { "Content-Type": "application/json" })
      .end('{"message":"Unauthorized"}');
  }
  if (method === "POST") {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    submissions.push({ path, body, key: headers["idempotency-key"] });
    if (path === workspace + "/estimates") {
      return res.writeHead(200, { "Content-Type": "application/json" }).end(
        JSON.stringify({
          estimated_credits: "2",
          max_credits: "3",
          pricing_version: 1,
        }),
      );
    }
    if (path === jobList) {
      return res.writeHead(202, { "Content-Type": "application/json" }).end(
        JSON.stringify({
          job_id: queuedJob,
          status: "ACCEPTED",
          reserved_credits: "3",
        }),
      );
    }
    return res.writeHead(405).end();
  }
  let data = fixtures[path];
  if (path === jobList + "/" + queuedJob) {
    data = { ...fixtures[jobList].items[0], id: queuedJob, status: "ACCEPTED" };
  }
  if (path === projectList) {
    const cursor = searchParams.get("cursor");
    const start = cursor
      ? allProjects.findIndex(({ id }) => id === cursor) + 1
      : 0;
    const limit = Number(searchParams.get("limit") ?? "30");
    const items = allProjects.slice(start, start + limit);
    data = {
      items,
      next_cursor: start + limit < allProjects.length ? items.at(-1).id : null,
    };
  }
  if (path === assetList && searchParams.get("project_id") === "unfiled") {
    data = { items: [], next_cursor: null };
  } else if (path === assetList && searchParams.get("cursor") === asset) {
    data = {
      items: [
        {
          ...fixtures[assetList].items[0],
          id: nextAsset,
          title: "Second Clip",
        },
      ],
      next_cursor: null,
    };
  } else if (path === jobList && searchParams.get("cursor") === job) {
    data = {
      items: [{ ...fixtures[jobList].items[0], id: nextJob, status: "FAILED" }],
      next_cursor: null,
    };
  }
  res
    .writeHead(data ? 200 : 404, { "Content-Type": "application/json" })
    .end(JSON.stringify(data ?? {}));
});
await new Promise((resolve) => server.listen(4101, "127.0.0.1", resolve));
let browser;
try {
  browser = await chromium.launch({
    executablePath: CHROMIUM_PATH,
    headless: true,
  });
  const page = await browser.newPage();
  const pageErrors = [];
  page.on("pageerror", () => pageErrors.push("uncaught browser error"));
  let challenge, nonce;
  let rejectRefresh = false,
    rejectCallback = false,
    refreshes = 0,
    exchanges = 0,
    logouts = 0;
  const sessionJwt = (claims) =>
    [
      "eyJhbGciOiJSUzI1NiJ9",
      Buffer.from(JSON.stringify(claims)).toString("base64url"),
      "fixture",
    ].join(".");
  await page.route(login + "/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/oauth2/authorize") {
      const query = url.searchParams;
      assert.equal(query.get("client_id"), "fixture-client");
      assert.equal(query.get("redirect_uri"), origin + "/auth/callback");
      assert.equal(query.get("response_type"), "code");
      assert.equal(query.get("scope"), scope);
      assert.equal(query.get("code_challenge_method"), "S256");
      challenge = query.get("code_challenge");
      nonce = query.get("nonce");
      assert.ok(challenge && query.get("state"));
      const callback = new URL(query.get("redirect_uri"));
      callback.searchParams.set(
        "state",
        rejectCallback ? "wrong-state" : query.get("state"),
      );
      callback.searchParams.set("code", "fixture-code");
      return route.fulfill({
        status: 302,
        headers: { Location: callback.href },
      });
    }
    if (url.pathname === "/logout") {
      assert.equal(url.searchParams.get("client_id"), "fixture-client");
      assert.equal(url.searchParams.get("logout_uri"), origin);
      logouts++;
      return route.fulfill({ status: 302, headers: { Location: origin } });
    }
    assert.equal(url.pathname, "/oauth2/token");
    const headers = { "Access-Control-Allow-Origin": origin };
    const body = new URLSearchParams(route.request().postData());
    assert.equal(body.get("client_id"), "fixture-client");
    assert.equal(body.has("client_secret"), false);
    if (body.get("grant_type") === "authorization_code") {
      exchanges++;
      assert.equal(body.get("code"), "fixture-code");
      assert.equal(body.get("redirect_uri"), origin + "/auth/callback");
      assert.equal(
        createHash("sha256")
          .update(body.get("code_verifier"))
          .digest("base64url"),
        challenge,
      );
    } else {
      assert.equal(body.get("grant_type"), "refresh_token");
      assert.equal(body.get("refresh_token"), "fixture-refresh");
      refreshes++;
      if (rejectRefresh)
        return route.fulfill({
          status: 400,
          headers,
          json: { error: "invalid_grant" },
        });
    }
    const now = Math.floor(Date.now() / 1000);
    const access = sessionJwt({
      exp: now + 3600,
      token_use: "access",
      seq: exchanges + refreshes,
    });
    issued.add(access);
    return route.fulfill({
      headers,
      json: {
        access_token: access,
        id_token: sessionJwt({
          sub: "fixture-sub",
          aud: "fixture-client",
          iat: now,
          exp: now + 3600,
          iss: "https://cognito-idp.ap-southeast-2.amazonaws.com/ap-southeast-2_mock",
          ...(nonce ? { nonce } : {}),
        }),
        refresh_token: "fixture-refresh",
        scope,
        token_type: "Bearer",
        expires_in: 3600,
      },
    });
  });
  const signIn = page.getByRole("button", { name: "Sign in with email" });
  const signedIn = () =>
    page.getByRole("heading", { name: "Speak", exact: true }).waitFor();
  const expire = () =>
    page.evaluate(() => {
      const key = Object.keys(sessionStorage).find((name) =>
        name.startsWith("oidc.user:"),
      );
      const user = JSON.parse(sessionStorage.getItem(key));
      user.expires_at = Math.floor(Date.now() / 1000) - 60;
      sessionStorage.setItem(key, JSON.stringify(user));
    });

  await page.goto(origin + "/settings/jobs");
  await signIn.waitFor();
  assert.equal(requests.length, 0);
  rejectCallback = true;
  await signIn.click();
  await page.getByRole("heading", { name: "Sign-in failed" }).waitFor();
  assert.equal(new URL(page.url()).search, "");
  assert.equal(exchanges, 0);
  await page.getByRole("button", { name: "Try again" }).click();
  rejectCallback = false;
  await signIn.click();
  await signedIn();
  assert.equal(new URL(page.url()).pathname, "/speak");
  assert.equal(new URL(page.url()).search, "");
  assert.equal(exchanges, 1);
  const generate = page.locator("#speak-submit");
  if (preview) {
    await page
      .getByRole("textbox", { name: "Block 1 text" })
      .fill("Sydney sound check.");
    await page.getByText("About 2 credits", { exact: true }).waitFor();
    await generate.click();
    await page
      .getByText("Reserve up to 3 credits.", { exact: false })
      .waitFor();
    await page.getByRole("button", { name: "Queue job", exact: true }).click();
    await page.getByText(`Dev job ID: ${queuedJob}`, { exact: true }).waitFor();
    const jobs = submissions.filter(({ path }) => path === jobList);
    assert.equal(jobs.length, 1);
    assert.match(jobs[0].key, /^[a-f0-9-]{36}$/i);
    for (const submission of submissions) {
      assert.deepEqual(submission.body.input, {
        text: "Sydney sound check.",
        voice_id: "Kore",
      });
      assert.equal(submission.body.model, "gemini-3.8-flash-tts");
    }
    assert.equal(jobs[0].body.max_authorized_credits, "3");
  } else {
    assert.ok(await generate.isDisabled());
  }

  await page.goto(origin + "/settings/account");
  await page.getByText("fixture@example.test", { exact: true }).waitFor();

  await page.goto(origin + "/clips");
  await page
    .locator("#page-clips")
    .getByText("Fixture Clip", { exact: true })
    .waitFor();
  await page
    .getByRole("navigation", { name: "Projects" })
    .getByText("Fixture Project", { exact: true })
    .waitFor();
  assert.equal(
    await page
      .getByRole("button", { name: "New project", exact: true })
      .count(),
    0,
  );
  assert.equal(
    await page.locator('summary[aria-label="Clip actions"]').count(),
    0,
  );
  assert.equal(
    await page.getByRole("button", { name: "MP3", exact: true }).count(),
    0,
  );
  const downloadEvent = page.waitForEvent("download");
  await page
    .locator("#page-clips")
    .getByRole("button", { name: "WAV", exact: true })
    .click();
  const download = await downloadEvent;
  assert.equal(await download.failure(), null);
  const bytes = [];
  for await (const chunk of await download.createReadStream())
    bytes.push(chunk);
  assert.deepEqual(Buffer.concat(bytes), wav);
  await page
    .locator("#page-clips")
    .getByRole("button", { name: "Load more" })
    .click();
  await page
    .locator("#page-clips")
    .getByText("Second Clip", { exact: true })
    .waitFor();
  await page
    .getByRole("navigation", { name: "Projects" })
    .getByRole("link", { name: "No project", exact: true })
    .click();
  await page.getByText("Every clip is in a project").waitFor();

  await page.goto(origin + "/settings/jobs");
  await page
    .locator("#page-settings")
    .getByRole("button", { name: "Load more" })
    .click();
  await page.getByRole("button", { name: /Failed Speech/ }).waitFor();
  await page.getByRole("button", { name: /Done Speech/ }).click();
  await page
    .getByRole("dialog", { name: "Job" })
    .getByText("2 credits", { exact: true })
    .waitFor();
  await page.goto(origin + "/settings/credits");
  const formattedBalance = BigInt(walletBalance).toLocaleString("en-US");
  await page
    .locator("dd")
    .getByText(formattedBalance, { exact: true })
    .waitFor();
  await page
    .locator("#credits-balance")
    .getByText(formattedBalance, { exact: true })
    .waitFor();
  assert.ok(
    requests.filter((r) => r.path === projectList && r.method === "GET")
      .length >= 11,
  );
  for (const path of Object.keys(fixtures))
    assert.ok(requests.some((r) => r.path === path && r.method === "GET"));
  assert.equal(exchanges, 1);

  await expire();
  await page.goto(origin);
  await signedIn();
  assert.equal(refreshes, 1);

  // Run the CORS probe without Playwright routing, so the browser sends its own preflight.
  const corsPage = await browser.newPage();
  await corsPage.goto(origin);
  const probe = () =>
    corsPage.evaluate(
      async ({ url, token }) => {
        try {
          return (
            await fetch(url, { headers: { Authorization: `Bearer ${token}` } })
          ).status;
        } catch {
          return "blocked";
        }
      },
      { url: "http://127.0.0.1:4101/v1/me", token: [...issued].at(-1) },
    );
  const allowedRequests = requests.length;
  assert.equal(await probe(), 200);
  assert.deepEqual(requests.slice(allowedRequests), [
    { method: "OPTIONS", path: "/v1/me" },
    { method: "GET", path: "/v1/me" },
  ]);
  denyOrigin = true;
  assert.equal(await probe(), "blocked");
  denyOrigin = false;
  await corsPage.close();

  denyAccess = true;
  await page.goto(origin);
  await signIn.waitFor();
  assert.equal(refreshes, 2);
  denyAccess = false;

  await signIn.click();
  await signedIn();
  rejectRefresh = true;
  await expire();
  const requestsBefore = requests.length;
  await page.goto(origin);
  await signIn.waitFor();
  assert.equal(refreshes, 3);
  assert.equal(requests.length, requestsBefore);

  rejectRefresh = false;
  await signIn.click();
  await signedIn();
  await page.goto(origin + "/settings/account");
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await signIn.waitFor();
  assert.equal(logouts, 1);
  assert.equal(
    await page.evaluate(() =>
      Object.keys(sessionStorage).some((key) => key.startsWith("oidc.user:")),
    ),
    false,
  );
  assert.deepEqual(pageErrors, []);
  assert.deepEqual(
    [...new Set(requests.map((r) => r.method))].sort(),
    preview ? ["GET", "OPTIONS", "POST"] : ["GET", "OPTIONS"],
  );
  if (preview)
    console.log(
      "PASS localhost Gemini estimate, confirmed job admission and selected-job handoff",
    );
  console.log(
    "PASS signed-out, callback state and S256 PKCE, workspace reads, project/job/asset pagination, job detail, unfiled asset filter, WAV delivery, exact bigint credits, restore, refresh, missing CORS, bare API 401, failed refresh, logout and workspace method restrictions",
  );
} finally {
  await browser?.close();
  server.close();
}
