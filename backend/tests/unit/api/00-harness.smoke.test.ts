import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createFakePool, type FakePool } from "../helpers/fake-pool.js";
import { IDS } from "../helpers/apigw.js";
import { loadApiHandler } from "../helpers/load-api.js";

// Reset spies and stubbed env before each test (the unit-test package ran
// with restoreMocks and unstubEnvs switched on).
beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const db = vi.hoisted(() => ({ current: undefined as FakePool | undefined }));
vi.mock("../../../src/database/client.js", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("../../../src/database/client.js")>();
  return { ...real, createPool: vi.fn(() => db.current!.pool) };
});

beforeEach(() => {
  db.current = createFakePool().respond(/FROM users/i, [
    { id: IDS.USER, org_id: IDS.ORG, is_active: true },
  ]);
});
afterEach(() => vi.unstubAllEnvs());

test("HARNESS health reaches the backend app", async () => {
  const { call } = await loadApiHandler();
  const res = await call({ path: "/health", claims: null });
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ status: "ok" });
});

test("HARNESS /v1/me uses the fake pool", async () => {
  const { call } = await loadApiHandler();
  const res = await call({ path: "/v1/me" });
  expect(res.status).toBe(200);
  expect(db.current!.calls.length).toBeGreaterThan(0);
});
