import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ApiError } from "../../../src/common/api-error.js";
import { transaction } from "../../../src/database/client.js";
import { estimateJob } from "../../../src/modules/jobs/admission.js";
import type { EstimateRequest } from "../../../src/modules/jobs/contracts.js";
import {
  barrier,
  estimateRequestV,
  isolatedRule,
  mockRule,
  ownerPool,
  project,
  runtimePool,
  tenant,
  writes,
} from "../helpers/api-fixtures.js";

let OWNER: Pool;
let pool: Pool;
let MOCK_V: number;

beforeAll(async () => {
  OWNER = await ownerPool();
  pool = runtimePool();
  MOCK_V = (await mockRule(OWNER)).version;
});
afterAll(async () => {
  await pool?.end();
  await OWNER?.end();
});

const estimate = (org: string, request: EstimateRequest) =>
  transaction(pool, (c) => estimateJob(c, org, request));

/** Only the three fields the route answers with (point 2), as the route writes them. */
const answer = (value: {
  estimated_credits: unknown;
  max_credits: unknown;
  pricing_version: unknown;
}) => ({
  estimated_credits: String(value.estimated_credits),
  max_credits: String(value.max_credits),
  pricing_version: Number(value.pricing_version),
});

async function rejection(promise: Promise<unknown>) {
  return promise.then(
    () => undefined,
    (e: unknown) => e as ApiError & { status: number; code: string },
  );
}

describe("estimateJob", () => {
  it("EJ-01 a request without a project is priced and nothing is saved", async () => {
    const A = await tenant(OWNER, { available: 10n });
    const before = await writes(OWNER, A.org);

    const result = await estimate(A.org, estimateRequestV());

    expect(answer(result)).toEqual({
      estimated_credits: "3",
      max_credits: "4",
      pricing_version: MOCK_V,
    });
    const after = await writes(OWNER, A.org);
    expect(after).toEqual(before);
    expect(after).toEqual({
      available: "10",
      reserved: "0",
      jobs: 0,
      reservations: 0,
      ledger: 0,
    });
  });

  it("EJ-02 the named project is share-locked until the transaction ends", async () => {
    const A = await tenant(OWNER, { available: 10n });
    const P = await project(OWNER, A, { name: "Locked" });
    const returned = barrier();
    const gate = barrier();
    const call = transaction(pool, async (c) => {
      const value = await estimateJob(c, A.org, {
        ...estimateRequestV(),
        project_id: P,
      });
      returned.open();
      await gate.promise;
      return value;
    });
    await returned.promise;
    const owner = await OWNER.connect();
    let ownerError: { code?: string } | undefined;
    try {
      await owner.query("set lock_timeout = '300ms'");
      ownerError = await owner
        .query("update projects set name = 'x' where id = $1", [P])
        .then(
          () => undefined,
          (e: unknown) => e as { code?: string },
        );
      await owner.query("reset lock_timeout");
    } finally {
      owner.release();
      gate.open();
    }
    const result = await call;

    expect(ownerError?.code).toBe("55P03");
    expect(answer(result)).toEqual({
      estimated_credits: "3",
      max_credits: "4",
      pricing_version: MOCK_V,
    });
    const name = (
      await OWNER.query("select name from projects where id = $1", [P])
    ).rows[0].name;
    expect(name).toBe("Locked");
  });

  it("EJ-03 an archived project cannot take new work", async () => {
    const A = await tenant(OWNER, { available: 10n });
    const P = await project(OWNER, A, { status: "ARCHIVED" });

    const error = await rejection(
      estimate(A.org, { ...estimateRequestV(), project_id: P }),
    );

    expect(error).toBeInstanceOf(ApiError);
    expect(error?.status).toBe(409);
    expect(error?.code).toBe("PROJECT_NOT_ACTIVE");
  });

  it("EJ-05 another org's project is not found", async () => {
    const A = await tenant(OWNER, { available: 10n });
    const B = await tenant(OWNER);
    const BP = await project(OWNER, B);

    const error = await rejection(
      estimate(A.org, { ...estimateRequestV(), project_id: BP }),
    );

    expect(error).toBeInstanceOf(ApiError);
    expect(error?.status).toBe(404);
    expect(error?.code).toBe("NOT_FOUND");
    const lockCheck = await transaction(OWNER, (c) =>
      c.query("select 1 from projects where id = $1 for update nowait", [BP]),
    );
    expect(lockCheck.rowCount).toBe(1);
  });

  it("EJ-07 a version dated in the future is ignored", async () => {
    const A = await tenant(OWNER, { available: 10n });
    const rule = await isolatedRule(OWNER, {
      versions: [
        { offsetSeconds: -3600, credits_per_unit: 60 },
        { offsetSeconds: 86400, credits_per_unit: 600 },
      ],
    });

    const result = await estimate(A.org, {
      ...estimateRequestV(),
      model: rule.model,
    });

    expect(answer(result)).toEqual({
      estimated_credits: "3",
      max_credits: "4",
      pricing_version: 1,
    });
  });

  it("EJ-08 the newest effective version wins", async () => {
    const A = await tenant(OWNER, { available: 10n });
    const rule = await isolatedRule(OWNER, {
      versions: [
        { offsetSeconds: -3600, credits_per_unit: 60 },
        { offsetSeconds: -60, credits_per_unit: 120 },
      ],
    });

    const result = await estimate(A.org, {
      ...estimateRequestV(),
      model: rule.model,
    });

    // v2: ceil(83 * 3 / 1000) + ceil(83 * 20 * 120 / 60000) + 0 = 1 + 4 = 5;
    // max = ceil(5 * 12500 / 10000) = 7.
    expect(answer(result)).toEqual({
      estimated_credits: "5",
      max_credits: "7",
      pricing_version: 2,
    });
  });

  it("EJ-09 a switched-off rule cannot be priced", async () => {
    const A = await tenant(OWNER, { available: 10n });
    const rule = await isolatedRule(OWNER, { enabled: false });

    const error = await rejection(
      estimate(A.org, { ...estimateRequestV(), model: rule.model }),
    );

    expect(error).toBeInstanceOf(ApiError);
    expect(error?.status).toBe(503);
    expect(error?.code).toBe("PRICING_UNAVAILABLE");
  });
});
