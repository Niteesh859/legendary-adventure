/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars -- test fakes and spec-shaped fixtures */
/**
 * Function 11: Assets (spec lines 1107-1243), Build cases only.
 *
 * Route cases build createApp + the phase2 router with a fake pg pool, a
 * link-signer spy, an admission loader that returns nothing and a dispatcher
 * spy (helpers/assets.helpers.ts), and drive it with API Gateway v2 events.
 * signWav cases call the real export of backend/src/phase2/wav.ts; only the
 * credentials-file read is redirected to a temp file, and every network path
 * (S3Client.send, fetch, http/https.request) is spied.
 *
 * Row form (spec Setup): "If the SQL already makes the output names (status,
 * trashed_at, duration_ms as text, bytes as text), the fake returns the out
 * rows of the baseline. If the code maps a raw row, the fake returns the raw
 * rows and the code must produce the out rows." The fake picks the form from
 * the statement it is handed (rowsFor below); the expected output is always
 * the out row.
 */
import {
  afterAll,
  afterEach,
  beforeEach,
  expect,
  test,
  vi,
  type MockInstance,
} from "vitest";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { S3Client } from "@aws-sdk/client-s3";
import { ApiError } from "../../../src/common/api-error.js";
import { signWav } from "../../../src/phase2/wav.js";
import {
  createFakePool,
  type FakePool,
  type QueryCall,
} from "../helpers/fake-pool.js";
import {
  ID,
  comparedValues,
  makesOutputNames,
  norm,
  selectedColumns,
  phase2Caller,
  sent,
  sentWord,
  setClause,
  type SignerSpy,
} from "../helpers/assets.helpers.js";
import type { ApiResponse } from "../helpers/apigw.js";

// Reset spies and stubbed env before each test (the unit-test package ran
// with restoreMocks and unstubEnvs switched on).
beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

// wav.ts reads the emulator credentials from a fixed path; point it at a temp file.
const creds = vi.hoisted(() => ({ path: "" }));
vi.mock("node:fs/promises", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs/promises")>();
  const readFile = ((file: unknown, ...rest: unknown[]) =>
    (real.readFile as any)(
      file === "/emulator-home/.aws/emulator/9297/emulator_credentials"
        ? creds.path
        : file,
      ...rest,
    )) as typeof real.readFile;
  return { ...real, default: { ...real, readFile }, readFile };
});

// ---- Baseline (V) ----
const { USER, ORG, OTHER_ORG, P1, P2, A1, A3, J1, J2, J3, ATT1 } = ID;
const KEY1 = `org/${ORG}/jobs/${J1}/attempts/${ATT1}/original.wav`;
const SIGNED = "https://signer.test/film-local-assets/link-1";
const NOW = "2026-12-09T12:00:00.000Z";

const A1out = {
  id: A1,
  job_id: J1,
  project_id: P1,
  title: "Fixture 1",
  media_type: "audio",
  bytes: "4320000",
  duration_ms: "90000",
  status: "ACTIVE",
  created_at: "2026-11-15T10:00:20.000000Z",
  trashed_at: null,
  purge_after: null,
};
const A3out = {
  id: A3,
  job_id: J3,
  project_id: null,
  title: "Voicemail intro",
  media_type: "audio",
  bytes: "960000",
  duration_ms: "20000",
  status: "ACTIVE",
  created_at: "2026-12-08T09:30:00.000000Z",
  trashed_at: null,
  purge_after: null,
};
const ELEVEN_FIELDS = Object.keys(A1out).sort();
type OutRow = Record<keyof typeof A1out, string | null>;

/** Raw form of an out row (spec: A1raw / A3raw). */
function raw(out: OutRow) {
  return {
    id: out.id,
    org_id: ORG,
    job_id: out.job_id,
    project_id: out.project_id,
    title: out.title,
    media_type: out.media_type,
    bytes: out.bytes,
    details: { duration_ms: Number(out.duration_ms) },
    deletion_status: out.status,
    deletion_requested_at: out.trashed_at,
    purge_after: out.purge_after,
    created_at: out.created_at,
  };
}

/** Answer with the out rows or the raw rows, by the statement's form (spec Setup, Row form). */
function rowsFor(outs: OutRow[], extra: Record<string, unknown> = {}) {
  return (c: QueryCall) => {
    // Like Postgres, an extra column comes back only if the SELECT names it.
    const named = new Set(selectedColumns(c));
    const kept = Object.fromEntries(
      Object.entries(extra).filter(([column]) => named.has(column)),
    );
    return (makesOutputNames(c) ? outs : outs.map(raw)).map((row) => ({
      ...row,
      ...kept,
    }));
  };
}

const U1 = {
  id: A1,
  org_id: ORG,
  s3_key: KEY1,
  job_id: J1,
  attempt_id: ATT1,
  project_id: P1,
  media_type: "audio",
  mime_type: "audio/wav",
  deletion_status: "ACTIVE",
};

/**
 * Spec V for Link: the asset read returns U1 "plus the project status ACTIVE if
 * the statement selects it (match the column names the code reads)". When the
 * read names projects, the row also carries the project status under the two
 * names a statement would give it (status, project_status). `null` = no project
 * status (AS-52).
 */
function linkRows(row: object, projectStatus: string | null = "ACTIVE") {
  return (c: QueryCall) =>
    projectStatus !== null && /\bprojects\b/.test(norm(c.text))
      ? [{ ...row, status: projectStatus, project_status: projectStatus }]
      : [row];
}

// ---- Statement recognition ----
const isAssetRead = (c: QueryCall) =>
  /^select\b/.test(norm(c.text)) && /\bassets\b/.test(norm(c.text));
const isAssetUpdate = (c: QueryCall) => /^update assets\b/.test(norm(c.text));
const isBegin = (c: QueryCall) => /^begin\b/.test(norm(c.text));

function label(c: QueryCall): string {
  const t = norm(c.text);
  if (/^begin\b/.test(t)) return "BEGIN";
  if (/^commit\b/.test(t)) return "COMMIT";
  if (/^rollback\b/.test(t)) return "ROLLBACK";
  if (/\bmemberships\b/.test(t)) return "membership";
  if (/^select/.test(t) && /\borganizations\b/.test(t) && /for update/.test(t))
    return "org lock";
  if (isAssetUpdate(c)) return "asset update";
  if (isAssetRead(c)) return "asset read";
  return "other";
}

// ---- Per-test state ----
let fake: FakePool;
let signer: SignerSpy;
let dispatcher: ReturnType<typeof vi.fn>;
let s3Send: MockInstance<(...args: any[]) => any>;
let fetchSpy: MockInstance<(...args: any[]) => any>;
let call: ReturnType<typeof phase2Caller>;

beforeEach(() => {
  fake = createFakePool()
    .respond(/from users/i, [{ id: USER, org_id: ORG, is_active: true }])
    .respond(/from memberships/i, [{ role: "OWNER" }])
    .respond(/^\s*select\s+id\s+from\s+organizations[\s\S]*for update/i, [
      { id: ORG, kind: "PERSONAL", is_active: true },
    ]);
  signer = vi.fn(async (_key: string, ..._rest: unknown[]) => SIGNED);
  dispatcher = vi.fn(async () => undefined);
  s3Send = vi.spyOn(S3Client.prototype, "send").mockImplementation(async () => {
    throw new Error("S3 must not be called");
  });
  fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
    throw new Error("network must not be used");
  });
  call = phase2Caller({
    pool: fake.pool as any,
    signWav: signer,
    dispatch: dispatcher,
  });
});

afterEach(() => {
  vi.useRealTimers();
  expect(dispatcher).not.toHaveBeenCalled();
});

function freeze(iso: string) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(iso));
}

function expectError(
  res: ApiResponse,
  status: number,
  code: string,
  message?: string,
) {
  expect(res.status).toBe(status);
  expect(res.body.error.code).toBe(code);
  if (message !== undefined) expect(res.body.error.message).toBe(message);
  expect(res.body.error.request_id).toBe(res.headers["x-request-id"]);
}

const assetReads = () => fake.calls.filter(isAssetRead);
const assetUpdates = () => fake.calls.filter(isAssetUpdate);
const clientLabels = () =>
  fake.calls.filter((c) => c.via === "client").map(label);

/**
 * The visibility rules of AS-03: "it names audio and not voice; it admits
 * deletion status ACTIVE only; it admits a clip with no project and a clip whose
 * project status is ACTIVE or ARCHIVED, and no other project status".
 * Values may be parameters or literals (spec rule: "accept either").
 */
function expectVisibilityRules(c: QueryCall) {
  expect(comparedValues(c, "media_type"), "media_type").toEqual(["audio"]);
  expect(sentWord(c, "voice"), "voice sent").toBe(false);
  expect(comparedValues(c, "deletion_status"), "deletion_status").toEqual([
    "active",
  ]);
  expect(norm(c.text)).toMatch(/project_id is null/);
  expect(comparedValues(c, "status").sort(), "project status").toEqual([
    "active",
    "archived",
  ]);
  for (const other of ["TRASHED", "PURGE_PENDING", "DELETED"])
    expect(sentWord(c, other), `${other} sent`).toBe(false);
}

const LIST = { path: `/v1/orgs/${ORG}/assets` };
const ONE = { path: `/v1/orgs/${ORG}/assets/${A1}` };
const TITLE = {
  method: "PATCH",
  path: `/v1/orgs/${ORG}/assets/${A1}`,
  body: { title: "Fixture 1 final" },
};
const LINK = { path: `/v1/orgs/${ORG}/assets/${A1}/url` };

// ================= List =================

test("AS-01 List: lists the org's clips newest first with numbers as strings", async () => {
  fake.respond(isAssetRead, rowsFor([A3out, A1out]));

  const res = await call(LIST);

  expect(res.status).toBe(200);
  expect(res.body).toEqual({ items: [A3out, A1out], next_cursor: null });
  for (const item of res.body.items) {
    expect(typeof item.bytes).toBe("string");
    expect(typeof item.duration_ms).toBe("string");
  }
  expect(assetReads()).toHaveLength(1);
  expect(sent(assetReads()[0], ORG)).toBe(true);
  expect(fake.calls.some(isBegin)).toBe(false);
});

test("AS-02 List: never returns the file key or internal columns", async () => {
  const extra = {
    s3_key: KEY1,
    attempt_id: ATT1,
    mime_type: "audio/wav",
    checksum_sha256: "ab12cd",
    org_id: ORG,
    trashed_by_project: null,
  };
  fake.respond(isAssetRead, rowsFor([A3out, A1out], extra));

  const res = await call(LIST);

  expect(res.status).toBe(200);
  expect(norm(assetReads()[0].text)).not.toMatch(/\bs3_key\b/);
  for (const item of res.body.items) {
    for (const hidden of [
      "s3_key",
      "attempt_id",
      "mime_type",
      "checksum_sha256",
      "org_id",
      "details",
      "trashed_by_project",
      "deletion_status",
      "deletion_requested_at",
    ])
      expect(item).not.toHaveProperty(hidden);
    expect(Object.keys(item).sort()).toEqual(ELEVEN_FIELDS);
  }
});

test("AS-03 List: the visibility rules travel in the statement", async () => {
  fake.respond(isAssetRead, rowsFor([A3out, A1out]));

  const res = await call(LIST);

  expect(res.status).toBe(200);
  const read = assetReads()[0];
  expect(sent(read, ORG)).toBe(true);
  expectVisibilityRules(read);
});

test("AS-04 List: filters by a project id", async () => {
  fake.respond(isAssetRead, rowsFor([A1out]));

  const res = await call({ ...LIST, query: { project_id: P1 } });

  expect(res.status).toBe(200);
  expect(res.body).toEqual({ items: [A1out], next_cursor: null });
  expect(sent(assetReads()[0], P1)).toBe(true);
  expect(sent(assetReads()[0], ORG)).toBe(true);
});

test("AS-05 List: filters unfiled clips with project_id is null, not by the word unfiled", async () => {
  fake.respond(isAssetRead, rowsFor([A3out]));

  const res = await call({ ...LIST, query: { project_id: "unfiled" } });

  expect(res.status).toBe(200);
  expect(res.body).toEqual({ items: [A3out], next_cursor: null });
  const read = assetReads()[0];
  expect(norm(read.text)).toMatch(/project_id is null/);
  expect(sent(read, "unfiled")).toBe(false);
});

// ================= Read one =================

test("AS-17 Read one: returns the clip", async () => {
  fake.respond(isAssetRead, rowsFor([A1out]));

  const res = await call(ONE);

  expect(res.status).toBe(200);
  expect(res.body).toEqual(A1out);
  expect(assetReads()).toHaveLength(1);
  expect(sent(assetReads()[0], A1)).toBe(true);
  expect(sent(assetReads()[0], ORG)).toBe(true);
  expect(fake.calls.some(isBegin)).toBe(false);
});

test("AS-18 Read one: a missing clip gets 404", async () => {
  fake.respond(isAssetRead, []);

  const res = await call(ONE);

  expectError(res, 404, "NOT_FOUND");
});

test("AS-19 Read one: a clip of another org gets 404", async () => {
  fake.respond(isAssetRead, (c) =>
    (c.values ?? []).includes(OTHER_ORG) ? rowsFor([A1out])(c) : [],
  );

  const res = await call(ONE);

  expectError(res, 404, "NOT_FOUND");
  expect(sent(assetReads()[0], ORG)).toBe(true);
  expect(sent(assetReads()[0], OTHER_ORG)).toBe(false);
});

test("AS-20 Read one: a clip in the bin gets 404 and the read admits ACTIVE audio only", async () => {
  fake.respond(isAssetRead, []);

  const res = await call(ONE);

  expectError(res, 404, "NOT_FOUND");
  // "the statement admits deletion status ACTIVE only and names audio, as in AS-03"
  const read = assetReads()[0];
  expect(comparedValues(read, "deletion_status"), "deletion_status").toEqual([
    "active",
  ]);
  expect(comparedValues(read, "media_type"), "media_type").toEqual(["audio"]);
  for (const other of ["TRASHED", "PURGE_PENDING", "DELETED"])
    expect(sentWord(read, other), `${other} sent`).toBe(false);
});

// ================= Title =================

test("AS-25 Title: changes the title inside mutation()", async () => {
  const updated = { ...A1out, title: "Fixture 1 final" };
  fake.respond(isAssetUpdate, rowsFor([updated]));

  const res = await call(TITLE);

  expect(res.status).toBe(200);
  expect(res.body).toEqual(updated);
  expect(clientLabels()).toEqual([
    "BEGIN",
    "org lock",
    "membership",
    "asset update",
    "COMMIT",
  ]);
  const update = assetUpdates()[0];
  expect(sent(update, "Fixture 1 final")).toBe(true);
  expect(sent(update, A1)).toBe(true);
  expect(sent(update, ORG)).toBe(true);
  const setColumns = setClause(update)
    .split(",")
    .map((part) => part.split("=")[0].trim());
  expect(setColumns).toEqual(["title"]);
});

test("AS-26 Title: a clip cannot be moved to another project", async () => {
  fake.respond(isAssetUpdate, [A1out]);

  const res = await call({
    ...TITLE,
    body: { title: "Fixture 1", project_id: P2 },
  });

  expectError(res, 400, "INVALID_REQUEST", "Invalid request");
  expect(fake.calls.some(isBegin)).toBe(false);
  expect(fake.pool.connect).not.toHaveBeenCalled();
  expect(assetUpdates()).toHaveLength(0);
});

test("AS-31 Title: no row changed gets 404", async () => {
  fake.respond(isAssetUpdate, []);

  const res = await call(TITLE);

  expectError(res, 404, "NOT_FOUND");
});

test("AS-32 Title: a clip of another org gets 404", async () => {
  fake.respond(isAssetUpdate, (c) =>
    (c.values ?? []).includes(OTHER_ORG)
      ? rowsFor([{ ...A1out, title: "Fixture 1 final" }])(c)
      : [],
  );

  const res = await call(TITLE);

  expectError(res, 404, "NOT_FOUND");
  expect(sent(assetUpdates()[0], ORG)).toBe(true);
  expect(sent(assetUpdates()[0], OTHER_ORG)).toBe(false);
});

test("AS-33 Title: a clip in the bin cannot be retitled; the update carries the visibility rules", async () => {
  fake.respond(isAssetUpdate, []);

  const res = await call(TITLE);

  expectError(res, 404, "NOT_FOUND");
  expectVisibilityRules(assetUpdates()[0]);
});

test("AS-37 Title: a database error on the update gives 500 and rolls back", async () => {
  fake.respond(isAssetUpdate, new Error("boom-secret"));

  const res = await call(TITLE);

  expectError(res, 500, "INTERNAL_ERROR", "Internal server error");
  expect(JSON.stringify(res.raw.body)).not.toContain("boom-secret");
  const labels = clientLabels();
  expect(labels).toContain("BEGIN");
  expect(labels).toContain("ROLLBACK");
  expect(labels).not.toContain("COMMIT");
});

// ================= Link =================

test("AS-38 Link: returns a signed url and expires_at five minutes ahead (worked example)", async () => {
  freeze(NOW);
  fake.respond(isAssetRead, linkRows(U1));
  const httpSpy = vi.spyOn(http, "request");
  const httpsSpy = vi.spyOn(https, "request");

  const res = await call(LINK);

  expect(res.status).toBe(200);
  expect(res.body).toEqual({
    url: SIGNED,
    expires_at: "2026-12-09T12:05:00.000Z",
  });
  expect(Object.keys(res.body)).toHaveLength(2);
  expect(res.headers["cache-control"]).toBe("private, no-store");
  expect(fake.calls.some(isBegin)).toBe(false);
  // "no S3 client or network call from the route"
  expect(s3Send).not.toHaveBeenCalled();
  expect(fetchSpy).not.toHaveBeenCalled();
  expect(httpSpy).not.toHaveBeenCalled();
  expect(httpsSpy).not.toHaveBeenCalled();
});

test("AS-39 Link: the signer gets only the row's key, after the asset read", async () => {
  freeze(NOW);
  fake.respond(isAssetRead, linkRows(U1));

  await call(LINK);

  expect(signer).toHaveBeenCalledTimes(1);
  const args = signer.mock.calls[0];
  expect(args[0]).toBe(KEY1);
  const poolCalls = fake.calls.filter((c) => c.via === "pool");
  const readIndex = poolCalls.findIndex(isAssetRead);
  expect(fake.pool.query.mock.invocationCallOrder[readIndex]).toBeLessThan(
    signer.mock.invocationCallOrder[0],
  );
  expect(sent(poolCalls[readIndex], A1)).toBe(true);
  expect(sent(poolCalls[readIndex], ORG)).toBe(true);
  // Settled: the signer gets the key only, as SW-01 (integration) asserts;
  // signWav itself signs for 300 s (X-Amz-Expires=300, see the signWav cases).
  expect(args).toEqual([KEY1]);
});

test("AS-40 Link: expires_at is now plus 300 seconds across midnight", async () => {
  freeze("2026-12-09T23:57:30.250Z");
  fake.respond(isAssetRead, linkRows(U1));

  const res = await call(LINK);

  expect(res.status).toBe(200);
  expect(res.body.expires_at).toBe("2026-12-10T00:02:30.250Z");
});

test("AS-42 Link: a missing clip gets 404 and is not signed", async () => {
  freeze(NOW);
  fake.respond(isAssetRead, []);

  const res = await call(LINK);

  expectError(res, 404, "NOT_FOUND");
  expect(signer).not.toHaveBeenCalled();
});

test("AS-43 Link: a clip of another org gets 404 and is not signed", async () => {
  freeze(NOW);
  fake.respond(isAssetRead, (c) =>
    (c.values ?? []).includes(OTHER_ORG) ? linkRows(U1)(c) : [],
  );

  const res = await call(LINK);

  expectError(res, 404, "NOT_FOUND");
  expect(sent(assetReads()[0], ORG)).toBe(true);
  expect(sent(assetReads()[0], OTHER_ORG)).toBe(false);
  expect(signer).not.toHaveBeenCalled();
});

/**
 * AS-44 to AS-49. Spec (Test cases preamble): "Cases AS-44 to AS-50 hand the
 * code a row with one wrong value: they hold as written if the code compares
 * the value itself; if the read filters in SQL, make the fake return no rows
 * and assert instead that the statement carries that filter and the signer is
 * not called, and report which form the code uses."
 * So the fake returns the wrong-valued row as written, unless the read carries
 * the filter, in which case it returns no rows (the permitted alternate form).
 * Both forms must answer 404 and leave the signer uncalled.
 */
function wrongValueRead(
  carriesFilter: (c: QueryCall) => boolean,
  row: (c: QueryCall) => object[],
) {
  return (c: QueryCall) => (carriesFilter(c) ? [] : row(c));
}
const filterIs =
  (column: string, ...allowed: string[]) =>
  (c: QueryCall) =>
    JSON.stringify(comparedValues(c, column).sort()) ===
    JSON.stringify(allowed.map((a) => a.toLowerCase()).sort());

async function expectWrongValueRefused(
  carriesFilter: (c: QueryCall) => boolean,
) {
  const res = await call(LINK);

  expectError(res, 404, "NOT_FOUND");
  expect(signer).not.toHaveBeenCalled();
  // In the SQL form the fake answered no rows only because the read carries the
  // filter, so a 404 here also shows the filter is in the statement. In the
  // as-written form the code got the wrong-valued row and refused it itself.
  expect(assetReads()).toHaveLength(1);
}

test("AS-44 Link: a clip in the bin gets 404 and is not signed", async () => {
  freeze(NOW);
  const carries = filterIs("deletion_status", "ACTIVE");
  fake.respond(
    isAssetRead,
    wrongValueRead(carries, linkRows({ ...U1, deletion_status: "TRASHED" })),
  );

  await expectWrongValueRefused(carries);
});

test("AS-47 Link: a designed voice is never signed", async () => {
  freeze(NOW);
  const carries = filterIs("media_type", "audio");
  fake.respond(
    isAssetRead,
    wrongValueRead(carries, linkRows({ ...U1, media_type: "voice" })),
  );

  await expectWrongValueRefused(carries);
});

test("AS-48 Link: a file that is not a WAV gets 404", async () => {
  freeze(NOW);
  const carries = filterIs("mime_type", "audio/wav");
  fake.respond(
    isAssetRead,
    wrongValueRead(carries, linkRows({ ...U1, mime_type: "audio/mpeg" })),
  );

  await expectWrongValueRefused(carries);
});

test("AS-49 Link: a clip whose project is in the bin gets 404", async () => {
  freeze(NOW);
  // U1 with project status TRASHED (spec: match the column names the code reads).
  const carries = filterIs("status", "ACTIVE", "ARCHIVED");
  fake.respond(
    isAssetRead,
    wrongValueRead(carries, () => [
      { ...U1, status: "TRASHED", project_status: "TRASHED" },
    ]),
  );

  await expectWrongValueRefused(carries);
});

test("AS-51 Link: an archived project still allows reads", async () => {
  freeze(NOW);
  // U1 with project_id P2 and project status ARCHIVED (both column names the code may read).
  fake.respond(isAssetRead, [
    { ...U1, project_id: P2, status: "ARCHIVED", project_status: "ARCHIVED" },
  ]);

  const res = await call(LINK);

  expect(res.status).toBe(200);
  expect(res.body.url).toBe(SIGNED);
  expect(signer).toHaveBeenCalledTimes(1);
  expect(signer.mock.calls[0][0]).toBe(KEY1);
});

test("AS-52 Link: a clip in no project is signed", async () => {
  freeze(NOW);
  // U1 with project_id null and no project status.
  fake.respond(isAssetRead, [{ ...U1, project_id: null }]);

  const res = await call(LINK);

  expect(res.status).toBe(200);
  expect(res.body.url).toBe(SIGNED);
  expect(signer).toHaveBeenCalledTimes(1);
  expect(signer.mock.calls[0][0]).toBe(KEY1);
});

test("AS-53 Link: a key naming another org gets 404", async () => {
  freeze(NOW);
  fake.respond(
    isAssetRead,
    linkRows({ ...U1, s3_key: KEY1.replace(ORG, OTHER_ORG) }),
  );

  const res = await call(LINK);

  expectError(res, 404, "NOT_FOUND");
  expect(signer).not.toHaveBeenCalled();
});

test("AS-54 Link: a key naming another job gets 404", async () => {
  freeze(NOW);
  fake.respond(isAssetRead, linkRows({ ...U1, s3_key: KEY1.replace(J1, J2) }));

  const res = await call(LINK);

  expectError(res, 404, "NOT_FOUND");
  expect(signer).not.toHaveBeenCalled();
});

test("AS-56 Link: a key ending in another file name gets 404", async () => {
  freeze(NOW);
  fake.respond(
    isAssetRead,
    linkRows({ ...U1, s3_key: KEY1.replace("original.wav", "sample.wav") }),
  );

  const res = await call(LINK);

  expectError(res, 404, "NOT_FOUND");
  expect(signer).not.toHaveBeenCalled();
});

test("AS-59 Link: an unavailable signer gives 503", async () => {
  freeze(NOW);
  fake.respond(isAssetRead, linkRows(U1));
  signer.mockRejectedValue(
    new ApiError(503, "UNAVAILABLE", "File signer unavailable"),
  );

  const res = await call(LINK);

  expectError(res, 503, "UNAVAILABLE", "File signer unavailable");
  expect(res.body).not.toHaveProperty("url");
});

test("AS-60 Link: a signer that throws (missing credentials file) gives 500 with no detail", async () => {
  freeze(NOW);
  fake.respond(isAssetRead, linkRows(U1));
  signer.mockRejectedValue(
    Object.assign(new Error("ENOENT: open '/run/secret-creds/credentials'"), {
      code: "ENOENT",
    }),
  );

  const res = await call(LINK);

  expectError(res, 500, "INTERNAL_ERROR", "Internal server error");
  const raw = JSON.stringify(res.raw.body);
  expect(raw).not.toContain("ENOENT");
  expect(raw).not.toContain("secret-creds");
});

// ================= signWav =================

const tmp = mkdtempSync(path.join(os.tmpdir(), "assets-unit-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

function stub(env: Record<string, string | undefined>) {
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v as string);
}

/** Settings shared by both modes: no profile, no shared config files, no endpoint override. */
const ISOLATED = {
  AWS_PROFILE: undefined,
  AWS_SESSION_TOKEN: undefined,
  AWS_DEFAULT_REGION: undefined,
  AWS_ENDPOINT_URL: undefined,
  AWS_ENDPOINT_URL_S3: undefined,
  AWS_CONFIG_FILE: path.join(tmp, "no-aws-config"),
  AWS_SHARED_CREDENTIALS_FILE: path.join(tmp, "no-aws-credentials"),
};

/** AWS mode: wav.ts signs for S3_BUCKET_NAME when LOCAL_PHASE2 is not "true" and AWS_LAMBDA_FUNCTION_NAME is set. */
function awsMode(overrides: Record<string, string | undefined> = {}) {
  stub({
    ...ISOLATED,
    LOCAL_PHASE2: undefined,
    AWS_LAMBDA_FUNCTION_NAME: "film-api-unit-test",
    S3_BUCKET_NAME: "film-assets-unit-test",
    AWS_ACCESS_KEY_ID: "AKIAUNITTEST0000001",
    AWS_SECRET_ACCESS_KEY: "unit-test-secret",
    AWS_REGION: "eu-west-2",
    ...overrides,
  });
}

let fileCount = 0;
/** Local mode: LOCAL_PHASE2=true; keys come from the emulator credentials file (INI lines). */
function localMode(fileContent: string | null) {
  stub({
    ...ISOLATED,
    LOCAL_PHASE2: "true",
    AWS_LAMBDA_FUNCTION_NAME: undefined,
    S3_BUCKET_NAME: undefined,
    AWS_ACCESS_KEY_ID: undefined,
    AWS_SECRET_ACCESS_KEY: undefined,
  });
  creds.path = path.join(tmp, `emulator_credentials-${++fileCount}`);
  if (fileContent !== null) writeFileSync(creds.path, fileContent);
}

const FULL_LOCAL_FILE =
  "[default]\naws_access_key_id = LOCALUNITKEY01\naws_secret_access_key = local-unit-secret\n";

const caught = (p: Promise<unknown>) =>
  p.then(
    () => undefined,
    (e: unknown) => e,
  );

test("AS-64 signWav: in AWS it signs a GET for the bucket in S3_BUCKET_NAME", async () => {
  freeze(NOW);
  awsMode();

  const url = await signWav(KEY1);

  const u = new URL(url);
  expect(u.host + u.pathname).toContain("film-assets-unit-test");
  expect(u.pathname.endsWith(KEY1)).toBe(true);
  expect(u.searchParams.get("X-Amz-Expires")).toBe("300");
  expect(u.searchParams.get("X-Amz-Signature")).toBeTruthy();
  expect(
    u.searchParams.get("X-Amz-Credential")?.startsWith("AKIAUNITTEST0000001"),
  ).toBe(true);
});

test("AS-65 signWav: no request to S3 and no check that the file exists", async () => {
  freeze(NOW);
  const httpSpy = vi.spyOn(http, "request").mockImplementation(() => {
    throw new Error("http must not be used");
  });
  const httpsSpy = vi.spyOn(https, "request").mockImplementation(() => {
    throw new Error("https must not be used");
  });
  const sign = async () => {
    awsMode();
    const aws = await signWav(KEY1);
    localMode(FULL_LOCAL_FILE);
    const local = await signWav(KEY1);
    return [aws, local];
  };

  const urls = await sign();

  expect(urls).toHaveLength(2);
  expect(s3Send).not.toHaveBeenCalled();
  expect(fetchSpy).not.toHaveBeenCalled();
  expect(httpSpy).not.toHaveBeenCalled();
  expect(httpsSpy).not.toHaveBeenCalled();
});

test("AS-66 signWav: AWS without S3_BUCKET_NAME reports unavailable", async () => {
  freeze(NOW);
  awsMode({ S3_BUCKET_NAME: undefined });

  const err = await caught(signWav(KEY1));

  expect(err).toBeInstanceOf(ApiError);
  expect(err).toMatchObject({
    status: 503,
    code: "UNAVAILABLE",
    message: "File signer unavailable",
  });
});

test("AS-67 signWav: locally it signs on the emulator with the file's keys", async () => {
  freeze(NOW);
  localMode(FULL_LOCAL_FILE);

  const url = await signWav(KEY1);

  expect(
    url.startsWith(`https://127.0.0.1:9297/film-local-assets/${KEY1}?`),
  ).toBe(true);
  const u = new URL(url);
  expect(u.searchParams.get("X-Amz-Expires")).toBe("300");
  expect(
    u.searchParams.get("X-Amz-Credential")?.startsWith("LOCALUNITKEY01"),
  ).toBe(true);
});

test("AS-68 signWav: a local credentials file without the secret reports unavailable", async () => {
  freeze(NOW);
  localMode("[default]\naws_access_key_id = LOCALUNITKEY01\n");

  const err = await caught(signWav(KEY1));

  expect(err).toBeInstanceOf(ApiError);
  expect(err).toMatchObject({
    status: 503,
    code: "UNAVAILABLE",
    message: "File signer unavailable",
  });
});

test("AS-70 signWav: a missing local credentials file throws a plain error", async () => {
  freeze(NOW);
  localMode(null);

  const err = await caught(signWav(KEY1));

  // "Rejects or throws a plain error, not the unavailable form, so the route answers 500"
  expect(err).toBeInstanceOf(Error);
  expect(err).not.toBeInstanceOf(ApiError);
  expect(err).not.toMatchObject({ status: 503 });
});
