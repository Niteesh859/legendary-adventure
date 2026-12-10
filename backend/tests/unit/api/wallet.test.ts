import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  createFakePool,
  type FakePool,
  type QueryCall,
} from "../helpers/fake-pool.js";
import { loadApiHandler } from "../helpers/load-api.js";

// Reset spies and stubbed env before each test (the unit-test package ran
// with restoreMocks and unstubEnvs switched on).
beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

// Function 6: Wallet. Baseline ids from the spec.
const USER = "10000000-0000-4000-8000-000000000002";
const ORG = "20000000-0000-4000-8000-000000000002";
const O9 = "0b9d4c6e-2f3a-4b8c-9d1e-6a5f4c3b7e33";

const db = vi.hoisted(() => ({ current: undefined as FakePool | undefined }));
vi.mock("../../../src/database/client.js", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("../../../src/database/client.js")>();
  return { ...real, createPool: vi.fn(() => db.current!.pool) };
});

// Spec Setup, matched loosely and case-insensitive:
// - "User lookup: returns one row { id: USER, org_id: ORG, is_active: true }" (names users, not memberships).
// - "Org check (the joined query on memberships, organizations and users): returns one row with role OWNER".
// - "Balance query (the query on credit_accounts): returns one row { available: "70", reserved: "8" }. The fake
//   gives the two numbers as decimal strings, as the Postgres driver delivers a bigint by default".
const isUserLookup = (c: QueryCall) =>
  /users/i.test(c.text) && !/memberships/i.test(c.text);
const isOrgCheck = (c: QueryCall) =>
  /memberships/i.test(c.text) && !/credit_accounts/i.test(c.text);
const BALANCE_QUERY = /credit_accounts/i;

function fakePool(
  balanceRows: unknown[] = [{ available: "70", reserved: "8" }],
) {
  return createFakePool()
    .respond(isUserLookup, [{ id: USER, org_id: ORG, is_active: true }])
    .respond(isOrgCheck, [{ role: "OWNER" }])
    .respond(BALANCE_QUERY, balanceRows);
}

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

test("WA-01 happy path returns available and reserved as strings and nothing else", async () => {
  db.current = fakePool();
  const { call } = await loadApiHandler();

  const res = await call({
    method: "GET",
    path: `/v1/orgs/${ORG}/credits/balance`,
  });

  expect(res.status).toBe(200);
  expect(res.body).toStrictEqual({ available: "70", reserved: "8" });
  expect(typeof res.body.available).toBe("string");
  expect(typeof res.body.reserved).toBe("string");
});

test("WA-04 the org comes from the URL, not from the user's home org", async () => {
  db.current = fakePool();
  const { call } = await loadApiHandler();

  const res = await call({
    method: "GET",
    path: `/v1/orgs/${O9}/credits/balance`,
  });

  expect(res.status).toBe(200);
  const balance = db.current.find(BALANCE_QUERY);
  expect(balance).toHaveLength(1);
  expect(balance[0].values).toContain(O9);
  expect(balance[0].values).not.toContain(ORG);
});

test("WA-06 an org with no credit_accounts row gets 404 NOT_FOUND with the safe error shape", async () => {
  db.current = fakePool([]);
  const { call } = await loadApiHandler();

  const res = await call({
    method: "GET",
    path: `/v1/orgs/${ORG}/credits/balance`,
  });

  expect(res.status).toBe(404);
  expect(Object.keys(res.body)).toEqual(["error"]);
  expect(Object.keys(res.body.error).sort()).toEqual([
    "code",
    "message",
    "request_id",
  ]);
  expect(res.body.error.code).toBe("NOT_FOUND");
  expect(typeof res.body.error.message).toBe("string");
  expect(res.body.error.request_id).toBe(res.headers["x-request-id"]);
  expect(String(res.raw.body)).not.toMatch(/available|reserved/);
});

test("WA-08 very large numbers are returned digit for digit", async () => {
  db.current = fakePool([
    { available: "9223372036854775807", reserved: "9007199254740993" },
  ]);
  const { call } = await loadApiHandler();

  const res = await call({
    method: "GET",
    path: `/v1/orgs/${ORG}/credits/balance`,
  });

  expect(res.status).toBe(200);
  const text = String(res.raw.body);
  expect(text).toContain('"available":"9223372036854775807"');
  expect(text).toContain('"reserved":"9007199254740993"');
});
