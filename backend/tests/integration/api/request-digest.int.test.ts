import { randomBytes, randomUUID } from "node:crypto";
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
import type { AdmissionConfig } from "../../../src/modules/jobs/admission.js";
import type { AdmissionRequest } from "../../../src/modules/jobs/contracts.js";
import {
  equalDigest,
  requestDigest,
} from "../../../src/modules/jobs/replay.js";
import {
  closeServers,
  envelope,
  estimateRequestV,
  money,
  ownerPool,
  project,
  runtimePool,
  serveApp,
  tenant,
  type Tenant,
} from "../helpers/api-fixtures.js";

let OWNER: Pool;
let pool: Pool;

const KEY1 = randomBytes(32);
const KEY2 = randomBytes(32);

function ring(current: number, versions: [number, Buffer][]): AdmissionConfig {
  return {
    settings: {
      JOB_DISPATCH_DEADLINE_MINUTES: 30,
      MAX_RECONCILING_JOBS_PER_ORG: 2,
    },
    digests: { current, keys: new Map(versions) },
  };
}

beforeAll(async () => {
  OWNER = await ownerPool();
  pool = runtimePool();
});
afterEach(async () => {
  await closeServers();
});
afterAll(async () => {
  await pool?.end();
  await OWNER?.end();
});

async function submit(
  t: Tenant,
  body: unknown,
  key: string,
  config: AdmissionConfig,
) {
  const app = await serveApp(pool, t.sub, {
    admission: async () => config,
    dispatch: vi.fn(async () => {}),
  });
  return app.call("POST", "/v1/orgs/" + t.org + "/jobs", {
    headers: { "Idempotency-Key": key },
    body,
  });
}

function bodyFor(P: string, text?: string): AdmissionRequest {
  const v = estimateRequestV();
  return {
    ...v,
    input: { ...v.input, ...(text === undefined ? {} : { text }) },
    project_id: P,
    max_authorized_credits: "4",
  } as AdmissionRequest;
}

async function baseline(text?: string) {
  const A = await tenant(OWNER, { available: 10n });
  const P = await project(OWNER, A, { status: "ACTIVE" });
  const BODY = bodyFor(P, text);
  const KEY = "it-" + randomUUID();
  const first = await submit(A, BODY, KEY, ring(1, [[1, KEY1]]));
  expect(first.status).toBe(202);
  const J: string = first.body.job_id;
  return { A, P, BODY, KEY, J };
}

describe("requestDigest through replay", () => {
  it("RD-01 the stored digest is the HMAC of the cleaned request with the current key", async () => {
    const { A, BODY, KEY, J } = await baseline();
    const stored = (
      await OWNER.query(
        "select request_digest, digest_key_version from jobs where id = $1",
        [J],
      )
    ).rows[0];

    const computed = requestDigest(
      ring(1, [[1, KEY1]]).digests,
      1,
      { org: A.org, user: A.user, key: KEY },
      BODY,
    );

    expect(stored.digest_key_version).toBe(1);
    expect(equalDigest(stored.request_digest, computed)).toBe(true);
    expect(stored.request_digest).toBe(computed);
  });

  it("RD-02 a rotated keyring still verifies old jobs", async () => {
    const { A, BODY, KEY, J } = await baseline();

    const res = await submit(
      A,
      BODY,
      KEY,
      ring(2, [
        [1, KEY1],
        [2, KEY2],
      ]),
    );

    expect(res.status).toBe(202);
    expect(res.body.job_id).toBe(J);
    const state = await money(OWNER, A.org);
    expect(state.jobs).toHaveLength(1);
    expect(state.wallet).toBe("6 / 4");
  });

  it("RD-03 a removed key version fails closed", async () => {
    const { A, BODY, KEY } = await baseline();

    const res = await submit(A, BODY, KEY, ring(2, [[2, KEY2]]));

    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe("REPLAY_KEY_UNAVAILABLE");
    envelope(res);
    const state = await money(OWNER, A.org);
    expect(state.jobs).toHaveLength(1);
    expect(state.wallet).toBe("6 / 4");
  });

  it("RD-04 changed text with the same key is a conflict", async () => {
    const { A, P, KEY } = await baseline();
    const changed = bodyFor(P, estimateRequestV().input.text + " Again.");

    const res = await submit(A, changed, KEY, ring(1, [[1, KEY1]]));

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("IDEMPOTENCY_CONFLICT");
    const state = await money(OWNER, A.org);
    expect(state.jobs).toHaveLength(1);
    expect(state.wallet).toBe("6 / 4");
  });

  it("RD-08 a request equal after cleaning is a replay", async () => {
    // As the spec writes it: the first text has CRLF, trailing spaces and a
    // decomposed "e" + U+0301 COMBINING ACUTE ACCENT; the replay has LF and the
    // precomposed U+00E9. Escapes keep the two forms visible and stop an editor
    // from normalising them into the same bytes.
    const first = "Line one\r\nCafe\u0301  ";
    const replay = "Line one\nCaf\u00e9";
    const { A, P, KEY, J } = await baseline(first);

    const res = await submit(A, bodyFor(P, replay), KEY, ring(1, [[1, KEY1]]));

    expect(res.status).toBe(202);
    expect(res.body.job_id).toBe(J);
    const state = await money(OWNER, A.org);
    expect(state.jobs).toHaveLength(1);
    expect(state.ledger.filter((l) => l.kind === "RESERVE")).toHaveLength(1);
  });

  it("RD-09 a replay works after the script was erased", async () => {
    // Since migration 0015 the input can only be erased once the job has
    // finished and its storage cleanup is verified. Reach that state the way
    // production does: the job expires, its project is trashed and purged,
    // and the cleanup erases both copies of the input.
    const { A, P, BODY, KEY, J } = await baseline();
    await OWNER.query(
      "update jobs set dispatch_deadline = clock_timestamp() - interval '1 second' where id = $1",
      [J],
    );
    const expired = await OWNER.query(
      "select expire_mock_admission($1, $2) as ok",
      [A.org, J],
    );
    expect(expired.rows[0].ok).toBe(true);
    await OWNER.query(
      `update projects set status = 'TRASHED', prior_status = status,
         trashed_at = clock_timestamp(),
         purge_after = clock_timestamp() - interval '1 second'
       where id = $1`,
      [P],
    );
    const purging = await OWNER.query(
      "select advance_project_purge($1, $2) as ok",
      [A.org, P],
    );
    expect(purging.rows[0].ok).toBe(true);
    const mode = await OWNER.query("select begin_storage_cleanup($1) as mode", [
      J,
    ]);
    expect(mode.rows[0].mode).toBe("erase");
    const finished = await OWNER.query(
      "select finish_storage_cleanup($1, 'erase') as ok",
      [J],
    );
    expect(finished.rows[0].ok).toBe(true);
    const erased = await OWNER.query(
      "select normalized_input, original_input from jobs where id = $1",
      [J],
    );
    expect(erased.rows[0]).toEqual({
      normalized_input: null,
      original_input: null,
    });

    const res = await submit(A, BODY, KEY, ring(1, [[1, KEY1]]));

    expect(res.status).toBe(202);
    expect(res.body).toMatchObject({ job_id: J, status: "FAILED" });
  });

  it("RD-10 a replay skips every other check", async () => {
    const { A, P, BODY, KEY, J } = await baseline();
    await OWNER.query("update projects set status = 'ARCHIVED' where id = $1", [
      P,
    ]);
    await OWNER.query(
      "update credit_accounts set available = 0 where org_id = $1",
      [A.org],
    );

    const res = await submit(A, BODY, KEY, ring(1, [[1, KEY1]]));

    expect(res.status).toBe(202);
    expect(res.body).toMatchObject({
      job_id: J,
      status: "ACCEPTED",
      settlement_status: "RESERVED",
      reserved_credits: "4",
    });
    expect((await money(OWNER, A.org)).wallet).toBe("0 / 4");
  });
});
