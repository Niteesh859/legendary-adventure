import http from "node:http";
import https from "node:https";
import type { Pool } from "pg";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  clip,
  closeServers,
  ownerPool,
  project,
  runtimePool,
  serveApp,
  tenant,
  type Tenant,
} from "../helpers/api-fixtures.js";

let OWNER: Pool;
let pool: Pool;
let signer: ReturnType<typeof vi.fn<(key: string) => Promise<string>>>;

// Point 1: probed through the export only. With these variables and no Lambda
// environment, signWav answers 503 "File signer unavailable"; with
// AWS_LAMBDA_FUNCTION_NAME set it takes the AWS branch and signs with the fake
// keys. The cases target the AWS branch, so the Lambda marker is set here.
const ENV: Record<string, string | undefined> = {
  AWS_LAMBDA_FUNCTION_NAME: "it-sign-wav",
  S3_BUCKET_NAME: "it-assets",
  AWS_REGION: "ap-southeast-2",
  AWS_ACCESS_KEY_ID: "AKIAITFAKE000000",
  AWS_SECRET_ACCESS_KEY: "it-fake-secret",
  AWS_SESSION_TOKEN: undefined,
  AWS_PROFILE: undefined,
  LOCAL_PHASE2: undefined,
};
const saved: Record<string, string | undefined> = {};

function setEnv(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

beforeAll(async () => {
  for (const [name, value] of Object.entries(ENV)) {
    saved[name] = process.env[name];
    setEnv(name, value);
  }
  OWNER = await ownerPool();
  pool = runtimePool();
  const { signWav } = await import("../../../src/phase2/wav.js");
  signer = vi.fn(signWav);
});
afterEach(async () => {
  await closeServers();
  signer.mockClear();
});
afterAll(async () => {
  for (const [name, value] of Object.entries(saved)) setEnv(name, value);
  await pool?.end();
  await OWNER?.end();
});

/** Counts node http/https requests during the act; the test's own fetch does not use them. */
function netGuard() {
  const httpsSpy = vi.spyOn(https, "request");
  const httpSpy = vi.spyOn(http, "request");
  return {
    calls: () => httpsSpy.mock.calls.length + httpSpy.mock.calls.length,
    restore: () => {
      httpsSpy.mockRestore();
      httpSpy.mockRestore();
    },
  };
}

async function baseline() {
  const A = await tenant(OWNER);
  const P = await project(OWNER, A, { status: "ACTIVE" });
  const C = await clip(OWNER, A, { project: P });
  const app = await serveApp(pool, A.sub, { signWav: signer });
  return { A, P, C, app };
}

const urlPath = (t: Tenant, id: string) =>
  "/v1/orgs/" + t.org + "/assets/" + id + "/url";

describe("signWav through the asset URL route", () => {
  it("SW-01 an eligible clip gets a private five-minute link and S3 is not called", async () => {
    const { A, C, app } = await baseline();
    const guard = netGuard();
    let res;
    let t0 = 0;
    let t1 = 0;
    let outbound = -1;
    try {
      t0 = Date.now();
      res = await app.call("GET", urlPath(A, C.id));
      t1 = Date.now();
      outbound = guard.calls();
    } finally {
      guard.restore();
    }

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const url = new URL(res.body.url);
    // The bucket is named in the URL (virtual-hosted host or path-style path).
    expect(url.hostname + url.pathname).toContain("it-assets");
    expect(decodeURIComponent(url.pathname).endsWith(C.key)).toBe(true);
    expect(url.searchParams.get("X-Amz-Expires")).toBe("300");
    expect(url.searchParams.get("X-Amz-Signature")).toBeTruthy();
    expect(
      url.searchParams.get("X-Amz-Credential")?.startsWith("AKIAITFAKE000000"),
    ).toBe(true);
    const expires = Date.parse(res.body.expires_at);
    expect(expires).toBeGreaterThanOrEqual(t0 + 300_000);
    expect(expires).toBeLessThanOrEqual(t1 + 300_000);
    expect(signer).toHaveBeenCalledTimes(1);
    expect(signer).toHaveBeenCalledWith(C.key);
    expect(outbound).toBe(0);
  });

  it("SW-02 a clip in the bin gets no link", async () => {
    const { A, C, app } = await baseline();
    await OWNER.query(
      `update assets set deletion_status = 'TRASHED', deletion_requested_at = now(),
         purge_after = now() + interval '15 days' where id = $1`,
      [C.id],
    );

    const res = await app.call("GET", urlPath(A, C.id));

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
    expect(signer).not.toHaveBeenCalled();
  });

  it("SW-03 a clip in a trashed project gets no link", async () => {
    const { A, P, C, app } = await baseline();
    await OWNER.query(
      `update projects set status = 'TRASHED', prior_status = 'ACTIVE',
         trashed_at = now(), purge_after = now() + interval '15 days' where id = $1`,
      [P],
    );

    const res = await app.call("GET", urlPath(A, C.id));

    expect(res.status).toBe(404);
    expect(signer).not.toHaveBeenCalled();
  });

  it("SW-05 a key that is not the canonical one is never signed", async () => {
    const { A, P, app } = await baseline();
    const B = await tenant(OWNER);
    const other = await clip(OWNER, A, {
      project: P,
      keyFor: ({ org, job, attempt }) =>
        `org/${org}/jobs/${job}/attempts/${attempt}/other.wav`,
    });
    const foreign = await clip(OWNER, A, {
      project: P,
      keyFor: ({ job, attempt }) =>
        `org/${B.org}/jobs/${job}/attempts/${attempt}/original.wav`,
    });

    const r1 = await app.call("GET", urlPath(A, other.id));
    const r2 = await app.call("GET", urlPath(A, foreign.id));

    expect(r1.status).toBe(404);
    expect(r2.status).toBe(404);
    expect(signer).not.toHaveBeenCalled();
  });

  it("SW-07 another org's clip gets no link", async () => {
    const { A, app } = await baseline();
    const B = await tenant(OWNER);
    const theirs = await clip(OWNER, B, { project: null });

    const res = await app.call("GET", urlPath(A, theirs.id));

    expect(res.status).toBe(404);
    expect(signer).not.toHaveBeenCalled();
  });

  it("SW-08 no signer configuration means 503", async () => {
    const { A, C, app } = await baseline();
    const before = process.env.S3_BUCKET_NAME;
    delete process.env.S3_BUCKET_NAME;
    const guard = netGuard();
    try {
      const res = await app.call("GET", urlPath(A, C.id));
      const outbound = guard.calls();

      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe("UNAVAILABLE");
      expect(res.body.error.message).toBe("File signer unavailable");
      expect(outbound).toBe(0);
    } finally {
      guard.restore();
      setEnv("S3_BUCKET_NAME", before);
    }
  });
});
