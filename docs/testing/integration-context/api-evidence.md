# API implementation excerpts

These source extracts contain the actual Express registration, query predicates, row checks, projections, transaction calls, and admission arithmetic. See the route register in the master for behavior and the separate OpenAPI appendix for exact published schemas and response codes. The local runtime connection credential has been replaced with placeholders.

### `backend/src/app.ts`

Source lines 1–73.

````ts
import express, { type ErrorRequestHandler } from "express";
import { randomUUID } from "node:crypto";
import { healthResponse } from "./health.js";
import { ZodError } from "zod";
import { phase2, type Phase2Dependencies } from "./phase2/api.js";
import { ApiError } from "./common/api-error.js";

export function createApp(
  log: (entry: object) => void = (entry) => console.log(JSON.stringify(entry)),
  phase2Dependencies?: Phase2Dependencies,
) {
  const app = express();
  app.disable("x-powered-by");
  app.use((_req, res, next) => {
    const requestId = randomUUID();
    res.locals.requestId = requestId;
    res.setHeader("X-Request-Id", requestId);
    res.on("finish", () =>
      log({ request_id: requestId, status: res.statusCode }),
    );
    next();
  });
  app.use(express.json({ limit: "16kb" }));
  app.get("/", (_req, res) => res.send("Hello World!"));
  app.get("/health", (_req, res) => res.json(healthResponse));
  if (phase2Dependencies) app.use("/v1", phase2(phase2Dependencies));
  app.use((_req, res) =>
    res.status(404).json({
      error: {
        code: "NOT_FOUND",
        message: "Resource not found",
        request_id: res.locals.requestId,
      },
    }),
  );
  const onError: ErrorRequestHandler = (err, _req, res, _next) => {
    if (
      err instanceof ApiError ||
      err instanceof ZodError ||
      err.constraint === "projects_active_name_uq"
    ) {
      const safe =
        err instanceof ApiError
          ? err
          : err instanceof ZodError
            ? new ApiError(400, "INVALID_REQUEST", "Invalid request")
            : new ApiError(
                409,
                "PROJECT_NAME_TAKEN",
                "An active project has that name",
              );
      res.status(safe.status).json({
        error: {
          ...safe.details,
          code: safe.code,
          message: safe.message,
          request_id: res.locals.requestId,
        },
      });
      return;
    }
    const status = err.status === 413 ? 413 : err.status === 400 ? 400 : 500;
    res.status(status).json({
      error: {
        code: status === 500 ? "INTERNAL_ERROR" : "INVALID_REQUEST",
        message: status === 500 ? "Internal server error" : "Invalid request",
        request_id: res.locals.requestId,
      },
    });
  };
  app.use(onError);
  return app;
}
````

### `backend/src/server.ts`

Source lines 1–7.

````ts
import { createApp } from "./app.js";
import { readConfig } from "./config/env.js";

const { PORT } = readConfig(process.env);
createApp().listen(PORT, "127.0.0.1", () =>
  console.log(JSON.stringify({ event: "listening", port: PORT })),
);
````

### `backend/src/common/api-error.ts`

Source lines 1–17.

````ts
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}
````

### `backend/src/handlers/api.handler.ts`

Source lines 1–108.

````ts
import { configure as serverlessExpress } from "@codegenie/serverless-express";
import { readFile } from "node:fs/promises";
import { AsyncLocalStorage } from "node:async_hooks";
import { z } from "zod";
import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";
import { createApp } from "../app.js";
import { signWav } from "../phase2/wav.js";
import { createPool } from "../database/client.js";

import type { AdmissionConfig } from "../modules/jobs/admission.js";
import { admissionSettings } from "../modules/jobs/replay.js";

const localKeys = z.object({
  current: z.number().int().positive().max(2_147_483_647),
  keys: z.record(
    z.string().regex(/^[1-9][0-9]{0,9}$/),
    z.string().regex(/^[0-9a-f]{64}$/),
  ),
});

async function localAdmission(): Promise<AdmissionConfig | undefined> {
  if (
    process.env.LOCAL_PHASE2 !== "true" ||
    process.env.AWS_LAMBDA_FUNCTION_NAME
  )
    return undefined;
  const settings = admissionSettings.safeParse(process.env);
  if (!settings.success) return undefined;
  try {
    const { current, keys } = localKeys.parse(
      JSON.parse(await readFile("/local-job-digests.json", "utf8")),
    );
    const versions = new Map(
      Object.entries(keys).map(([version, key]) => [
        Number(version),
        Buffer.from(key, "hex"),
      ]),
    );
    if (versions.has(current))
      return { settings: settings.data, digests: { current, keys: versions } };
  } catch {
    // Missing or invalid mock configuration leaves admission disabled.
  }
  return undefined;
}

const eventSchema = z.object({
  requestContext: z.object({
    authorizer: z.object({ jwt: z.object({ claims: z.unknown() }) }),
  }),
});
const invocation = new AsyncLocalStorage<unknown>();
let opening: Promise<ReturnType<typeof createPool> | undefined> | undefined;

async function openDatabase() {
  if (process.env.LOCAL_PHASE2 === "true") {
    const localUrl =
      "postgres://<local-runtime-user>:<local-runtime-password>@postgres:5432/film_local";
    return createPool(localUrl);
  }
  const prefix = process.env.SSM_PARAMETER_PREFIX;
  if (
    !process.env.AWS_LAMBDA_FUNCTION_NAME ||
    !prefix ||
    !/^\/film-assets\/(?:dev|prod)$/.test(prefix)
  )
    return undefined;
  const ssm = new SSMClient({});
  try {
    const result = await ssm.send(
      new GetParameterCommand({
        Name: prefix + "/secrets/database-url",
        WithDecryption: true,
      }),
    );
    return result.Parameter?.Value
      ? createPool(result.Parameter.Value)
      : undefined;
  } finally {
    ssm.destroy();
  }
}
const proxy = serverlessExpress({
  app: createApp(undefined, {
    currentClaims: () =>
      eventSchema.safeParse(invocation.getStore()).data?.requestContext
        .authorizer.jwt.claims,
    issuer: process.env.COGNITO_ISSUER ?? "",
    clientId: process.env.COGNITO_CLIENT_ID ?? "",
    scope: process.env.COGNITO_API_SCOPE ?? "film-assets/access",
    signWav,
    admission: localAdmission,
    database: async () => {
      opening ??= openDatabase();
      try {
        const pool = await opening;
        if (!pool) opening = undefined;
        return pool;
      } catch {
        opening = undefined;
        return undefined;
      }
    },
  }),
  respondWithErrors: false,
});
export const handler = (...args: Parameters<typeof proxy>) =>
  invocation.run(args[0], () => proxy(...args));
````

### `backend/src/phase2/contracts.ts`

Source lines 1–81.

````ts
import { z } from "zod";

export const uuid = z.uuid();
export const projectName = z.strictObject({
  name: z.string().trim().min(1).max(200),
});
export const makeListQuery = () =>
  z.object({
    limit: z.coerce.number().int().min(1).max(100).default(30),
    cursor: uuid.optional(),
    project_id: z.union([uuid, z.literal("unfiled")]).optional(),
  });
export const listQuery = makeListQuery();
export const claims = z.object({
  iss: z.string().min(1).max(512),
  sub: z.string().min(1).max(512),
  token_use: z.literal("access"),
  client_id: z.string(),
  scope: z.string(),
});

export const assetTitle = z.strictObject({
  title: z.string().trim().min(1).max(200),
});
export const adminAccount = z.strictObject({
  active: z.boolean(),
  reason: z.string().trim().min(1).max(500),
});

const idValue = z.uuid();
const time = z.iso.datetime();
const decimal = z.string().regex(/^\d+$/);
export const profileResponse = z.object({ id: idValue, org_id: idValue });
export const projectResponse = z.object({
  id: idValue,
  name: z.string(),
  status: z.enum(["ACTIVE", "ARCHIVED", "TRASHED", "PURGE_PENDING"]),
  created_at: time,
  trashed_at: time.nullable(),
  purge_after: time.nullable(),
});
export const assetResponse = z.object({
  id: idValue,
  job_id: idValue,
  project_id: idValue.nullable(),
  title: z.string().nullable(),
  media_type: z.string(),
  bytes: decimal,
  duration_ms: decimal,
  status: z.enum(["ACTIVE", "TRASHED", "PURGE_PENDING"]),
  created_at: time,
  trashed_at: time.nullable(),
  purge_after: time.nullable(),
});
export const jobResponse = z.object({
  id: idValue,
  project_id: idValue.nullable(),
  service: z.string(),
  status: z.enum([
    "ACCEPTED",
    "PROCESSING",
    "RECONCILING",
    "COMPLETED",
    "FAILED",
  ]),
  reserved_credits: decimal,
  charged_credits: decimal.nullable(),
  safe_error_code: z.string().nullable(),
  created_at: time,
});
export const balanceResponse = z.object({
  available: decimal,
  reserved: decimal,
});
export const errorResponse = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    request_id: idValue,
  }),
});
````

### `backend/src/phase2/api.ts`

Source lines 1–522.

````ts
import { randomUUID } from "node:crypto";
import { Router } from "express";
import type { Pool, PoolClient } from "pg";
import { transaction } from "../database/client.js";
import { ApiError } from "../common/api-error.js";
import {
  admitJob,
  estimateJob,
  type AdmissionConfig,
} from "../modules/jobs/admission.js";
import {
  admissionRequest,
  estimateRequest,
  creditGrantRequest,
  idempotencyKey,
  normalizeContent,
  normalizeRequest,
} from "../modules/jobs/contracts.js";
import { manualCreditGrant } from "../modules/credits/grants.js";
import {
  adminAccount,
  assetTitle,
  claims,
  listQuery,
  projectName,
  uuid,
} from "./contracts.js";

type Request = import("express").Request;
type Query = Pick<Pool, "query">;
type User = { id: string; org_id: string; is_active: boolean };

const missing = () => new ApiError(404, "NOT_FOUND", "Resource not found");
const forbidden = () => new ApiError(403, "FORBIDDEN", "Access denied");
const conflict = (code: string, message: string) =>
  new ApiError(409, code, message);
const timestamp =
  "to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"')";
const retention = "interval '15 days'";

async function onboard(pool: Pool, issuer: string, sub: string): Promise<User> {
  const lookup = async (db: Query) =>
    (
      await db.query<User>(
        "SELECT id, org_id, is_active FROM users WHERE issuer=$1 AND auth_sub=$2",
        [issuer, sub],
      )
    ).rows[0];
  const existing = await lookup(pool);
  if (existing) return existing;
  try {
    return await transaction(pool, async (db) => {
      const user = { id: randomUUID(), org_id: randomUUID(), is_active: true };
      await db.query(
        "INSERT INTO organizations (id, kind, name) VALUES ($1,'PERSONAL','Personal workspace')",
        [user.org_id],
      );
      await db.query(
        "INSERT INTO users (id,org_id,issuer,auth_sub) VALUES ($1,$2,$3,$4)",
        [user.id, user.org_id, issuer, sub],
      );
      await db.query(
        "INSERT INTO memberships (org_id,user_id,role) VALUES ($1,$2,'OWNER')",
        [user.org_id, user.id],
      );
      await db.query("INSERT INTO credit_accounts (org_id) VALUES ($1)", [
        user.org_id,
      ]);
      return user;
    });
  } catch (error) {
    if ((error as { constraint?: string }).constraint === "users_identity_uq") {
      const winner = await lookup(pool);
      if (winner) return winner;
    }
    throw error;
  }
}

async function membership(db: Query, org: string, user: string, lock = false) {
  if (lock)
    await db.query("SELECT id FROM organizations WHERE id=$1 FOR UPDATE", [
      org,
    ]);
  const result = await db.query(
    `SELECT m.role FROM memberships m JOIN organizations o ON o.id=m.org_id
     JOIN users u ON u.id=m.user_id
     WHERE m.org_id=$1 AND m.user_id=$2 AND m.is_active AND o.is_active AND o.kind='PERSONAL' AND u.is_active${lock ? " FOR SHARE OF u" : ""}`,
    [org, user],
  );
  if (!result.rowCount) throw forbidden();
  return result.rows[0].role as string;
}

const projections = {
  projects: `id, name, status, ${timestamp} AS created_at, trashed_at, purge_after`,
  assets: `id, job_id, project_id, title, media_type, bytes::text, details->>'duration_ms' AS duration_ms, deletion_status AS status, ${timestamp} AS created_at, deletion_requested_at AS trashed_at, purge_after`,
  jobs: `id, project_id, service, status, reserved_credits::text, charged_credits::text, safe_error_code, ${timestamp} AS created_at`,
} as const;

function listing(table: keyof typeof projections, trash: boolean) {
  if (table === "projects")
    return trash
      ? "status IN ('TRASHED','PURGE_PENDING')"
      : "status IN ('ACTIVE','ARCHIVED')";
  if (table === "assets")
    return trash
      ? "media_type='audio' AND deletion_status IN ('TRASHED','PURGE_PENDING')"
      : "media_type='audio' AND deletion_status='ACTIVE' AND (project_id IS NULL OR EXISTS (SELECT 1 FROM projects p WHERE p.id=assets.project_id AND p.org_id=assets.org_id AND p.status IN ('ACTIVE','ARCHIVED')))";
  return "TRUE";
}

async function list(
  db: Query,
  table: keyof typeof projections,
  org: string,
  req: Request,
  trash = false,
) {
  const { limit, cursor, project_id } = listQuery.parse(req.query);
  const where = listing(table, trash);
  const filter =
    table === "projects"
      ? "$4::text IS NULL"
      : "($4::text IS NULL OR ($4='unfiled' AND project_id IS NULL) OR project_id::text=$4)";
  const result = await db.query(
    `SELECT ${projections[table]} FROM ${table}
     WHERE org_id=$1 AND (${where}) AND (${filter})
       AND ($2::uuid IS NULL OR (created_at,id) <
         (SELECT created_at,id FROM ${table} WHERE org_id=$1 AND id=$2))
     ORDER BY created_at DESC,id DESC LIMIT $3`,
    [org, cursor ?? null, limit + 1, project_id ?? null],
  );
  return {
    items: result.rows.slice(0, limit),
    next_cursor: result.rows.length > limit ? result.rows[limit - 1].id : null,
  };
}

type ProjectAction = "archive" | "unarchive" | "trash" | "restore" | "purge";
async function projectAction(
  db: PoolClient,
  org: string,
  id: string,
  action: ProjectAction,
) {
  const project = (
    await db.query(
      "SELECT status FROM projects WHERE org_id=$1 AND id=$2 FOR UPDATE",
      [org, id],
    )
  ).rows[0];
  if (!project || project.status === "DELETED") throw missing();
  if (action === "trash" && project.status === "TRASHED") return;
  const allowed = {
    archive: ["ACTIVE"],
    unarchive: ["ARCHIVED"],
    trash: ["ACTIVE", "ARCHIVED"],
    restore: ["TRASHED"],
    purge: ["TRASHED", "PURGE_PENDING"],
  };
  if (!allowed[action].includes(project.status))
    throw conflict(
      "INVALID_STATE",
      "Project state does not permit this action",
    );
  if (action === "trash") {
    if (
      (
        await db.query(
          "SELECT 1 FROM jobs WHERE org_id=$1 AND project_id=$2 AND status IN ('ACCEPTED','PROCESSING','RECONCILING') LIMIT 1",
          [org, id],
        )
      ).rowCount
    )
      throw conflict("PROJECT_HAS_ACTIVE_JOBS", "Project has nonterminal jobs");
    await db.query(
      `UPDATE projects SET prior_status=status,status='TRASHED',trashed_at=now(),purge_after=now()+${retention} WHERE org_id=$1 AND id=$2`,
      [org, id],
    );
    await db.query(
      `UPDATE assets SET deletion_status='TRASHED',deletion_requested_at=now(),purge_after=now()+${retention},trashed_by_project=$2 WHERE org_id=$1 AND project_id=$2 AND deletion_status='ACTIVE'`,
      [org, id],
    );
  } else if (action === "restore") {
    await db.query(
      "UPDATE projects SET status=prior_status,prior_status=NULL,trashed_at=NULL,purge_after=NULL WHERE org_id=$1 AND id=$2",
      [org, id],
    );
    await db.query(
      "UPDATE assets SET deletion_status='ACTIVE',deletion_requested_at=NULL,purge_after=NULL,trashed_by_project=NULL WHERE org_id=$1 AND trashed_by_project=$2 AND deletion_status='TRASHED'",
      [org, id],
    );
  } else {
    const state = {
      archive: "ARCHIVED",
      unarchive: "ACTIVE",
      purge: "PURGE_PENDING",
    }[action];
    await db.query("UPDATE projects SET status=$3 WHERE org_id=$1 AND id=$2", [
      org,
      id,
      state,
    ]);
    if (action === "purge")
      await db.query(
        "UPDATE assets SET deletion_status='PURGE_PENDING' WHERE org_id=$1 AND trashed_by_project=$2 AND deletion_status='TRASHED'",
        [org, id],
      );
  }
}

async function assetAction(
  db: PoolClient,
  org: string,
  id: string,
  action: "trash" | "restore" | "purge",
) {
  const asset = (
    await db.query(
      "SELECT deletion_status,trashed_by_project FROM assets WHERE org_id=$1 AND id=$2 AND media_type='audio' FOR UPDATE",
      [org, id],
    )
  ).rows[0];
  if (!asset || asset.deletion_status === "DELETED") throw missing();
  const state = asset.deletion_status;
  if (
    (action === "trash" && state === "TRASHED") ||
    (action === "purge" && state === "PURGE_PENDING")
  )
    return;
  if (action === "trash" && state === "ACTIVE") {
    await db.query(
      `UPDATE assets SET deletion_status='TRASHED',deletion_requested_at=now(),purge_after=now()+${retention} WHERE org_id=$1 AND id=$2`,
      [org, id],
    );
    return;
  }
  if (state !== "TRASHED")
    throw conflict("INVALID_STATE", "Asset state does not permit this action");
  if (action === "purge") {
    await db.query(
      "UPDATE assets SET deletion_status='PURGE_PENDING' WHERE org_id=$1 AND id=$2",
      [org, id],
    );
  } else {
    await db.query(
      `UPDATE assets SET deletion_status='ACTIVE',deletion_requested_at=NULL,purge_after=NULL,trashed_by_project=NULL,
      project_id=CASE WHEN EXISTS (SELECT 1 FROM projects p WHERE p.id=assets.project_id AND p.org_id=assets.org_id AND p.status IN ('ACTIVE','ARCHIVED')) THEN project_id ELSE NULL END
      WHERE org_id=$1 AND id=$2`,
      [org, id],
    );
  }
}

export type Phase2Dependencies = {
  pool?: Pool;
  database?: () => Promise<Pool | undefined>;
  admission?: () => Promise<AdmissionConfig | undefined>;
  signWav?: (key: string) => Promise<string>;
  currentClaims: () => unknown;
  issuer: string;
  clientId: string;
  scope: string;
};

export function phase2(options: Phase2Dependencies) {
  const router = Router();
  router.use(async (_req, res, next) => {
    const parsed = claims.safeParse(options.currentClaims());
    if (
      !parsed.success ||
      parsed.data.iss !== options.issuer ||
      parsed.data.client_id !== options.clientId
    ) {
      throw new ApiError(401, "UNAUTHENTICATED", "Valid access token required");
    }
    if (!parsed.data.scope.split(" ").includes(options.scope))
      throw forbidden();
    const pool = options.pool ?? (await options.database?.());
    if (!pool) throw new ApiError(503, "UNAVAILABLE", "Database unavailable");
    const user = await onboard(pool, parsed.data.iss, parsed.data.sub);
    if (!user.is_active) throw forbidden();
    res.locals.user = user;
    res.locals.pool = pool;
    next();
  });
  router.get("/me", (_req, res) => {
    const { id, org_id } = res.locals.user as User;
    res.json({ id, org_id });
  });
  router.get("/orgs", async (_req, res) => {
    const db = res.locals.pool as Pool;
    const result = await db.query(
      "SELECT o.id,o.name,m.role FROM memberships m JOIN organizations o ON o.id=m.org_id WHERE m.user_id=$1 AND m.is_active AND o.is_active AND o.kind='PERSONAL' ORDER BY o.id",
      [res.locals.user.id],
    );
    res.json({ items: result.rows });
  });
  router.use("/orgs/:orgId", async (req, res, next) => {
    const org = uuid.parse(req.params.orgId).toLowerCase();
    await membership(res.locals.pool, org, res.locals.user.id);
    res.locals.org = org;
    next();
  });
  const mutation = async <T>(
    locals: Record<string, unknown>,
    run: (db: PoolClient, org: string) => Promise<T>,
  ) => {
    const org = locals.org as string;
    return transaction(locals.pool as Pool, async (db) => {
      if (
        (await membership(db, org, (locals.user as User).id, true)) !== "OWNER"
      )
        throw forbidden();
      return run(db, org);
    });
  };
  for (const type of ["projects", "jobs", "assets"] as const) {
    router.get("/orgs/:orgId/" + type, async (req, res) => {
      res.json(await list(res.locals.pool, type, res.locals.org, req));
    });
    if (type !== "jobs")
      router.get("/orgs/:orgId/recycle-bin/" + type, async (req, res) => {
        res.json(await list(res.locals.pool, type, res.locals.org, req, true));
      });
    const idKey = { projects: "projectId", jobs: "jobId", assets: "assetId" }[
      type
    ];
    router.get("/orgs/:orgId/" + type + "/:" + idKey, async (req, res) => {
      const result = await (res.locals.pool as Pool).query(
        `SELECT ${projections[type]} FROM ${type} WHERE org_id=$1 AND id=$2 AND (${listing(type, false)})`,
        [res.locals.org, uuid.parse(req.params[idKey])],
      );
      if (!result.rowCount) throw missing();
      res.json(result.rows[0]);
    });
  }
  router.get("/orgs/:orgId/credits/balance", async (_req, res) => {
    const result = await (res.locals.pool as Pool).query(
      "SELECT available::text,reserved::text FROM credit_accounts WHERE org_id=$1",
      [res.locals.org],
    );
    if (!result.rowCount) throw missing();
    res.json(result.rows[0]);
  });
  router.post("/orgs/:orgId/estimates", async (req, res) => {
    const input = normalizeRequest(estimateRequest.parse(req.body));
    if (!(await options.admission?.()))
      throw new ApiError(503, "UNAVAILABLE", "Estimation is unavailable");
    res.json(
      await mutation(res.locals, (db, org) => estimateJob(db, org, input)),
    );
  });
  router.post("/orgs/:orgId/jobs", async (req, res) => {
    const parsed = admissionRequest.parse(req.body);
    const input = {
      ...normalizeRequest(parsed),
      max_authorized_credits: parsed.max_authorized_credits,
    };
    const key = idempotencyKey.parse(req.get("Idempotency-Key"));
    const config = await options.admission?.();
    if (!config)
      throw new ApiError(503, "UNAVAILABLE", "Admission is unavailable");
    const result = await mutation(res.locals, (db, org) =>
      admitJob(db, { org, user: res.locals.user.id, key }, input, config),
    );
    res.status(202).json(result);
  });
  router.post("/orgs/:orgId/projects", async (req, res) => {
    const { name } = projectName.parse(req.body);
    const project = await mutation(
      res.locals,
      async (db, org) =>
        (
          await db.query(
            `INSERT INTO projects (name,org_id,created_by) VALUES ($1,$2,$3) RETURNING ${projections.projects}`,
            [name, org, res.locals.user.id],
          )
        ).rows[0],
    );
    res.status(201).json(project);
  });
  router.patch("/orgs/:orgId/projects/:projectId", async (req, res) => {
    const { name } = projectName.parse(req.body);
    const id = uuid.parse(req.params.projectId);
    const project = await mutation(
      res.locals,
      async (db, org) =>
        (
          await db.query(
            `UPDATE projects SET name=$3 WHERE org_id=$1 AND id=$2 AND status IN ('ACTIVE','ARCHIVED') RETURNING ${projections.projects}`,
            [org, id, name],
          )
        ).rows[0],
    );
    if (!project) throw missing();
    res.json(project);
  });
  router.delete("/orgs/:orgId/projects/:projectId", async (req, res) => {
    const id = uuid.parse(req.params.projectId);
    await mutation(res.locals, (db, org) =>
      projectAction(db, org, id, "trash"),
    );
    res.status(204).end();
  });
  for (const action of ["archive", "unarchive", "restore", "purge"] as const) {
    router.post(
      "/orgs/:orgId/projects/:projectId/" + action,
      async (req, res) => {
        const id = uuid.parse(req.params.projectId);
        await mutation(res.locals, (db, org) =>
          projectAction(db, org, id, action),
        );
        res.status(action === "purge" ? 202 : 204).end();
      },
    );
  }
  router.get("/orgs/:orgId/assets/:assetId/url", async (req, res) => {
    const result = await (res.locals.pool as Pool).query(
      `SELECT a.s3_key,a.job_id,a.attempt_id FROM assets a
       WHERE a.org_id=$1 AND a.id=$2 AND a.deletion_status='ACTIVE' AND a.media_type='audio'
       AND a.mime_type='audio/wav'
       AND (a.project_id IS NULL OR EXISTS (SELECT 1 FROM projects p WHERE p.org_id=a.org_id AND p.id=a.project_id AND p.status IN ('ACTIVE','ARCHIVED')))`,
      [res.locals.org, uuid.parse(req.params.assetId)],
    );
    const row = result.rows[0];
    if (
      !row ||
      row.s3_key !==
        `org/${res.locals.org}/jobs/${row.job_id}/attempts/${row.attempt_id}/original.wav`
    )
      throw missing();
    if (!options.signWav)
      throw new ApiError(503, "UNAVAILABLE", "File signer unavailable");
    const expires_at = new Date(Date.now() + 300_000).toISOString();
    const url = await options.signWav(row.s3_key);
    res.set("Cache-Control", "private, no-store").json({ url, expires_at });
  });
  router.patch("/orgs/:orgId/assets/:assetId", async (req, res) => {
    const id = uuid.parse(req.params.assetId);
    const { title } = assetTitle.parse(req.body);
    const asset = await mutation(
      res.locals,
      async (db, org) =>
        (
          await db.query(
            `UPDATE assets SET title=$3 WHERE org_id=$1 AND id=$2 AND (${listing("assets", false)}) RETURNING ${projections.assets}`,
            [org, id, title],
          )
        ).rows[0],
    );
    if (!asset) throw missing();
    res.json(asset);
  });
  router.use("/admin", async (_req, res, next) => {
    const result = await (res.locals.pool as Pool).query(
      "SELECT 1 FROM platform_admins a JOIN users u ON u.id=a.user_id WHERE u.id=$1 AND a.is_active AND u.is_active",
      [res.locals.user.id],
    );
    if (!result.rowCount) throw forbidden();
    next();
  });
  router.post("/admin/orgs/:orgId/credits/grants", async (req, res) => {
    const org = uuid.parse(req.params.orgId).toLowerCase();
    const key = idempotencyKey.parse(req.get("Idempotency-Key"));
    const { credits, reason } = creditGrantRequest.parse(req.body);
    const result = await transaction(res.locals.pool as Pool, (db) =>
      manualCreditGrant(db, {
        org,
        actor: res.locals.user.id,
        key,
        credits,
        reason: normalizeContent(reason),
        requestId: res.locals.requestId,
      }),
    );
    res.status(200).json(result);
  });
  router.patch("/admin/accounts/:kind/:id", async (req, res) => {
    const kind = req.params.kind;
    if (kind !== "users" && kind !== "organizations") throw missing();
    const id = uuid.parse(req.params.id);
    const { active, reason } = adminAccount.parse(req.body);
    await transaction(res.locals.pool as Pool, async (db) => {
      if (kind === "users" && id === res.locals.user.id)
        throw conflict("INVALID_STATE", "Cannot change your own account state");
      const changed = await db.query(
        `UPDATE ${kind} SET is_active=$2 WHERE id=$1`,
        [id, active],
      );
      if (!changed.rowCount) throw missing();
      const action =
        (kind === "users" ? "USER_" : "ORG_") +
        (active ? "REACTIVATE" : "SUSPEND");
      await db.query(
        "INSERT INTO admin_audit (actor_user_id,action,target_type,target_id,reason) VALUES ($1,$2,$3,$4,$5)",
        [
          res.locals.user.id,
          action,
          kind === "users" ? "user" : "organization",
          id,
          reason,
        ],
      );
    });
    res.status(204).end();
  });
  router.delete("/orgs/:orgId/assets/:assetId", async (req, res) => {
    const id = uuid.parse(req.params.assetId);
    await mutation(res.locals, (db, org) => assetAction(db, org, id, "trash"));
    res.status(204).end();
  });
  for (const action of ["restore", "purge"] as const) {
    router.post("/orgs/:orgId/assets/:assetId/" + action, async (req, res) => {
      const id = uuid.parse(req.params.assetId);
      await mutation(res.locals, (db, org) => assetAction(db, org, id, action));
      res.status(action === "purge" ? 202 : 204).end();
    });
  }
  return router;
}
````

### `backend/src/phase2/wav.ts`

Source lines 1–45.

````ts
import { readFile } from "node:fs/promises";
import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { ApiError } from "../common/api-error.js";

export async function signWav(key: string) {
  const local = process.env.LOCAL_PHASE2 === "true";
  const bucket = local ? "film-local-assets" : process.env.S3_BUCKET_NAME;
  if (!bucket || (!local && !process.env.AWS_LAMBDA_FUNCTION_NAME)) {
    throw new ApiError(503, "UNAVAILABLE", "File signer unavailable");
  }
  let credentials;
  if (local) {
    const ini = await readFile(
      "/emulator-home/.aws/emulator/9297/emulator_credentials",
      "utf8",
    );
    const accessKeyId = /^aws_access_key_id\s*=\s*(\S+)$/m.exec(ini)?.[1];
    const secretAccessKey = /^aws_secret_access_key\s*=\s*(\S+)$/m.exec(
      ini,
    )?.[1];
    if (!accessKeyId || !secretAccessKey)
      throw new ApiError(503, "UNAVAILABLE", "File signer unavailable");
    credentials = { accessKeyId, secretAccessKey };
  }
  const client = new S3Client(
    local
      ? {
          region: "ap-southeast-2",
          endpoint: "https://127.0.0.1:9297",
          forcePathStyle: true,
          credentials,
        }
      : {},
  );
  try {
    return await getSignedUrl(
      client,
      new GetObjectCommand({ Bucket: bucket, Key: key }),
      { expiresIn: 300 },
    );
  } finally {
    client.destroy();
  }
}
````

### `backend/src/modules/credits/grants.ts`

Source lines 1–69.

````ts
import type { PoolClient } from "pg";
import { ApiError } from "../../common/api-error.js";

export async function manualCreditGrant(
  db: PoolClient,
  input: {
    org: string;
    actor: string;
    key: string;
    credits: string;
    reason: string;
    requestId: string;
  },
) {
  const { org, actor, key, credits, reason, requestId } = input;
  const target = (
    await db.query<{ is_active: boolean }>(
      "SELECT is_active FROM organizations WHERE id=$1 AND kind='PERSONAL' FOR UPDATE",
      [org],
    )
  ).rows[0];
  if (!target) throw new ApiError(404, "NOT_FOUND", "Resource not found");

  const admin = await db.query(
    `SELECT 1 FROM platform_admins a JOIN users u ON a.user_id=u.id
     WHERE u.id=$1 AND u.is_active AND a.is_active FOR SHARE OF u`,
    [actor],
  );
  if (!admin.rowCount) throw new ApiError(403, "FORBIDDEN", "Access denied");

  const prior = (
    await db.query<{ grant_id: string; credits: string; reason: string }>(
      `SELECT l.id::text AS grant_id,l.available_delta::text AS credits,a.reason
     FROM credit_ledger l JOIN admin_audit a
       ON a.target_type='credit_grant' AND a.target_id=l.id::text AND a.action='CREDIT_GRANT'
     WHERE l.org_id=$1 AND l.actor_user_id=$2 AND l.operation_key=$3`,
      [org, actor, "manual-grant:" + org + ":" + actor + ":" + key],
    )
  ).rows[0];
  if (prior) {
    if (prior.credits !== credits || prior.reason !== reason)
      throw new ApiError(
        409,
        "IDEMPOTENCY_CONFLICT",
        "Key already used for a different grant",
      );
    return { grant_id: prior.grant_id, credits: prior.credits };
  }

  if (!target.is_active)
    throw new ApiError(
      409,
      "ORGANIZATION_INACTIVE",
      "Organization must be active",
    );
  const { grant_id } = (
    await db.query<{ grant_id: string | null }>(
      "SELECT record_manual_credit_grant($1,$2,$3,$4,$5,$6)::text AS grant_id",
      [org, actor, credits, key, reason, requestId],
    )
  ).rows[0];
  if (!grant_id)
    throw new ApiError(
      409,
      "CREDIT_LIMIT",
      "Grant exceeds the credit account limit",
    );
  return { grant_id, credits };
}
````

### `backend/src/modules/jobs/admission.ts`

Source lines 1–188.

````ts
import type { PoolClient } from "pg";
import { ApiError } from "../../common/api-error.js";
import { checkedPrice, estimateCredits } from "../pricing/estimate.js";
import { type AdmissionRequest, type EstimateRequest } from "./contracts.js";
import {
  equalDigest,
  requestDigest,
  type AdmissionSettings,
  type DigestKeys,
  type JobIdentity,
} from "./replay.js";

export type AdmissionConfig = {
  settings: AdmissionSettings;
  digests: DigestKeys;
};

async function requireActiveProject(
  db: PoolClient,
  org: string,
  project?: string,
) {
  if (!project) return;
  const result = await db.query<{ status: string }>(
    "SELECT status FROM projects WHERE org_id=$1 AND id=$2 AND status <> 'DELETED' FOR SHARE",
    [org, project],
  );
  if (!result.rowCount)
    throw new ApiError(404, "NOT_FOUND", "Resource not found");
  if (result.rows[0].status !== "ACTIVE")
    throw new ApiError(409, "PROJECT_NOT_ACTIVE", "Project must be active");
}

async function priceRequest(db: PoolClient, request: EstimateRequest) {
  const result = await db.query(
    `SELECT r.id,r.model,p.version,p.credits_per_unit::text,p.output_ms_per_input_token,
            p.provider_cost_micro_usd_per_unit::text,p.estimation_policy
     FROM pricing_rules r JOIN pricing_rule_ledger p ON p.pricing_rule_id=r.id
     WHERE r.service=$1 AND r.model=$2 AND r.provider='mock' AND r.enabled
       AND r.billing_unit='PER_OUTPUT_MINUTE' AND p.created_at <= statement_timestamp()
     ORDER BY p.version DESC LIMIT 1`,
    [request.service, request.model],
  );
  const price = checkedPrice(result.rows[0]);
  return { price, ...estimateCredits(request.input, price) };
}

export async function estimateJob(
  db: PoolClient,
  org: string,
  request: EstimateRequest,
) {
  await requireActiveProject(db, org, request.project_id);
  return (await priceRequest(db, request)).quote;
}

export async function admitJob(
  db: PoolClient,
  identity: JobIdentity,
  request: AdmissionRequest,
  { digests, settings }: AdmissionConfig,
) {
  const { org, user, key } = identity;
  // All job transitions affecting admission counts must also take the org lock.
  const existing = (
    await db.query<{
      job_id: string;
      status: string;
      reserved_credits: string;
      settlement_status: string | null;
      request_digest: string;
      digest_key_version: number;
    }>(
      `SELECT j.id AS job_id,j.status,j.reserved_credits::text,c.status AS settlement_status,
            j.request_digest,j.digest_key_version
     FROM jobs j LEFT JOIN credit_reservations c ON c.job_id=j.id AND c.org_id=j.org_id
     WHERE j.org_id=$1 AND j.requested_by=$2 AND j.idempotency_key=$3`,
      [org, user, key],
    )
  ).rows[0];
  if (existing) {
    const { request_digest, digest_key_version, ...response } = existing;
    const digest = requestDigest(
      digests,
      digest_key_version,
      identity,
      request,
    );
    if (!equalDigest(request_digest, digest))
      throw new ApiError(
        409,
        "IDEMPOTENCY_CONFLICT",
        "Key already used for a different request",
      );
    if (!response.settlement_status)
      throw new ApiError(
        503,
        "RESERVATION_UNAVAILABLE",
        "Reservation is unavailable",
      );
    return response;
  }

  await requireActiveProject(db, org, request.project_id);
  const { active, reconciling } = (
    await db.query<{ active: boolean; reconciling: number }>(
      `SELECT EXISTS (SELECT 1 FROM jobs WHERE org_id=$1 AND status IN ('ACCEPTED','PROCESSING')) AS active,
            (SELECT count(*)::int FROM (SELECT 1 FROM jobs WHERE org_id=$1 AND status='RECONCILING' LIMIT $2) pending) AS reconciling`,
      [org, settings.MAX_RECONCILING_JOBS_PER_ORG],
    )
  ).rows[0];
  if (active)
    throw new ApiError(
      409,
      "ACTIVE_JOB_LIMIT",
      "An active generation already exists",
    );
  if (reconciling >= settings.MAX_RECONCILING_JOBS_PER_ORG)
    throw new ApiError(
      409,
      "RECONCILING_JOB_LIMIT",
      "Too many jobs are reconciling",
    );

  const provider = await db.query<{ enabled: boolean }>(
    "SELECT lock_mock_provider() AS enabled",
  );
  if (!provider.rows[0].enabled)
    throw new ApiError(
      503,
      "PROVIDER_UNAVAILABLE",
      "Generation is unavailable",
    );

  const { price, quote, snapshot } = await priceRequest(db, request);
  if (BigInt(quote.max_credits) > BigInt(request.max_authorized_credits))
    throw new ApiError(
      409,
      "ESTIMATE_CHANGED",
      "Current estimate exceeds credit authorization",
      { estimate: quote },
    );

  const digest = requestDigest(digests, digests.current, identity, request);
  const { job_id } = (
    await db.query<{ job_id: string }>(
      `INSERT INTO jobs
       (org_id,project_id,requested_by,service,normalized_input,request_digest,digest_key_version,
        idempotency_key,pricing_rule_id,pricing_version,reserved_credits,max_authorized_credits,
        billing_details,dispatch_deadline)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,clock_timestamp()+make_interval(mins => $14))
     RETURNING id AS job_id`,
      [
        org,
        request.project_id ?? null,
        user,
        request.service,
        request.input,
        digest,
        digests.current,
        key,
        price.id,
        price.version,
        quote.max_credits,
        request.max_authorized_credits,
        snapshot,
        settings.JOB_DISPATCH_DEADLINE_MINUTES,
      ],
    )
  ).rows[0];
  const result = await db.query<{ reserved: boolean }>(
    "SELECT reserve_job_credits($1,$2) AS reserved",
    [job_id, org],
  );
  if (!result.rows[0].reserved)
    throw new ApiError(
      409,
      "INSUFFICIENT_CREDITS",
      "Insufficient available credits",
    );

  return {
    job_id,
    status: "ACCEPTED",
    settlement_status: "RESERVED",
    reserved_credits: quote.max_credits,
  };
}
````

### `backend/src/modules/jobs/contracts.ts`

Source lines 1–83.

````ts
import { z } from "zod";

export const maxPgBigint = 9_223_372_036_854_775_807n;
export const positiveDecimal = z
  .string()
  .regex(/^[1-9][0-9]{0,18}$/)
  .refine((value) => /^\d{1,19}$/.test(value) && BigInt(value) <= maxPgBigint);
export const makeIdempotencyKey = () =>
  z.string().regex(/^[A-Za-z0-9._:-]{1,200}$/);
export const idempotencyKey = makeIdempotencyKey();

const content = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .refine(
      (value) =>
        !value.includes("\u0000") &&
        !/[\uD800-\uDFFF]/u.test(value) &&
        value.trim().length > 0,
    );
export const voiceId = z.string().regex(/^[A-Za-z0-9._-]{1,100}$/);
export const estimateRequest = z.strictObject({
  project_id: z.uuid().optional(),
  service: z.literal("tts"),
  model: z.string().regex(/^[A-Za-z0-9._-]{1,100}$/),
  input: z.strictObject({
    text: content(8_000),
    voice_id: voiceId,
    style: content(500).optional(),
  }),
});
export const admissionRequest = estimateRequest.extend({
  max_authorized_credits: positiveDecimal,
});
export const estimateResponse = z.object({
  estimated_credits: positiveDecimal,
  max_credits: positiveDecimal,
  pricing_version: z.number().int().positive(),
});
export const admissionResponse = z.object({
  job_id: z.uuid(),
  status: z.enum([
    "ACCEPTED",
    "PROCESSING",
    "RECONCILING",
    "COMPLETED",
    "FAILED",
  ]),
  settlement_status: z.enum(["RESERVED", "SETTLED", "RELEASED"]),
  reserved_credits: positiveDecimal,
});
export const creditGrantRequest = z.strictObject({
  credits: positiveDecimal,
  reason: content(500),
});
export const creditGrantResponse = z.object({
  grant_id: positiveDecimal,
  credits: positiveDecimal,
});

export type EstimateRequest = z.infer<typeof estimateRequest>;
export type AdmissionRequest = z.infer<typeof admissionRequest>;

export function normalizeContent(value: string) {
  return value.replace(/\r\n?/g, "\n").normalize("NFC").trim();
}

export function normalizeRequest(request: EstimateRequest): EstimateRequest {
  const { project_id, input } = request;
  return {
    ...request,
    project_id: project_id?.toLowerCase(),
    input: {
      text: normalizeContent(input.text),
      voice_id: input.voice_id,
      ...(input.style === undefined
        ? {}
        : { style: normalizeContent(input.style) }),
    },
  };
}
````

### `backend/src/modules/jobs/replay.ts`

Source lines 1–59.

````ts
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { ApiError } from "../../common/api-error.js";
import type { AdmissionRequest } from "./contracts.js";

export type DigestKeys = { current: number; keys: ReadonlyMap<number, Buffer> };
export type JobIdentity = { org: string; user: string; key: string };

export const admissionSettings = z.object({
  JOB_DISPATCH_DEADLINE_MINUTES: z.coerce
    .number()
    .int()
    .min(1)
    .max(1440)
    .default(30),
  MAX_RECONCILING_JOBS_PER_ORG: z.coerce
    .number()
    .int()
    .min(1)
    .max(100)
    .default(2),
});
export type AdmissionSettings = z.infer<typeof admissionSettings>;

export function requestDigest(
  keys: DigestKeys,
  version: number,
  identity: JobIdentity,
  request: AdmissionRequest,
) {
  const key = keys.keys.get(version);
  if (!key || key.length < 32)
    throw new ApiError(
      503,
      "REPLAY_KEY_UNAVAILABLE",
      "Request verification is unavailable",
    );
  const canonical = JSON.stringify([
    "film-assets.job-admission.v1",
    identity.org,
    identity.user,
    identity.key,
    request.project_id ?? null,
    request.service,
    request.model,
    request.input.text,
    request.input.voice_id,
    request.input.style ?? null,
    request.max_authorized_credits,
  ]);
  return createHmac("sha256", key).update(canonical).digest("hex");
}

export function equalDigest(stored: string, calculated: string) {
  return (
    /^[a-f0-9]{64}$/.test(stored) &&
    timingSafeEqual(Buffer.from(stored, "hex"), Buffer.from(calculated, "hex"))
  );
}
````

### `backend/src/modules/pricing/estimate.ts`

Source lines 1–99.

````ts
import { z } from "zod";
import { ApiError } from "../../common/api-error.js";
import {
  maxPgBigint,
  positiveDecimal,
  voiceId,
  type EstimateRequest,
} from "../jobs/contracts.js";

const nonnegativeDecimal = z.union([z.literal("0"), positiveDecimal]);
export const mockPricingPolicy = z.strictObject({
  schema_version: z.literal(1),
  voices: z.array(voiceId).min(1).max(100),
  max_input_bytes: z.number().int().min(1).max(16_384),
  max_output_ms: z.number().int().min(1).max(3_600_000),
  input_credits_per_thousand: nonnegativeDecimal,
  input_micro_usd_per_thousand: nonnegativeDecimal,
  fixed_fee_credits: nonnegativeDecimal,
  fixed_fee_micro_usd: nonnegativeDecimal,
  reservation_buffer_bps: z.number().int().min(0).max(10_000),
});
const priceSchema = z.object({
  id: z.uuid(),
  model: z.string(),
  version: z.number().int().positive(),
  credits_per_unit: positiveDecimal,
  output_ms_per_input_token: z.number().int().positive(),
  provider_cost_micro_usd_per_unit: nonnegativeDecimal,
  estimation_policy: mockPricingPolicy,
});
export type Price = z.infer<typeof priceSchema>;
export function checkedPrice(row: unknown): Price {
  const price = priceSchema.safeParse(row);
  if (!price.success)
    throw new ApiError(503, "PRICING_UNAVAILABLE", "Pricing is unavailable");
  return price.data;
}

const ceil = (value: bigint, divisor: bigint) =>
  (value + divisor - 1n) / divisor;

export function estimateCredits(input: EstimateRequest["input"], price: Price) {
  const policy = price.estimation_policy;
  if (!policy.voices.includes(input.voice_id))
    throw new ApiError(
      400,
      "VOICE_UNAVAILABLE",
      "Voice is unavailable for this model",
    );

  // The mock meter budgets one synthetic input token per UTF-8 byte.
  const inputUnits = BigInt(
    Buffer.byteLength(input.text) + Buffer.byteLength(input.style ?? ""),
  );
  const outputMs = inputUnits * BigInt(price.output_ms_per_input_token);
  if (
    inputUnits > BigInt(policy.max_input_bytes) ||
    outputMs > BigInt(policy.max_output_ms)
  )
    throw new ApiError(400, "MODEL_INPUT_LIMIT", "Input exceeds model limits");

  const expected =
    ceil(inputUnits * BigInt(policy.input_credits_per_thousand), 1_000n) +
    ceil(outputMs * BigInt(price.credits_per_unit), 60_000n) +
    BigInt(policy.fixed_fee_credits);
  const maximum = ceil(
    expected * BigInt(10_000 + policy.reservation_buffer_bps),
    10_000n,
  );
  const providerEstimate =
    ceil(inputUnits * BigInt(policy.input_micro_usd_per_thousand), 1_000n) +
    ceil(outputMs * BigInt(price.provider_cost_micro_usd_per_unit), 60_000n) +
    BigInt(policy.fixed_fee_micro_usd);
  if (maximum > maxPgBigint || providerEstimate > maxPgBigint)
    throw new ApiError(503, "PRICING_UNAVAILABLE", "Pricing is unavailable");

  const quote = {
    estimated_credits: expected.toString(),
    max_credits: maximum.toString(),
    pricing_version: price.version,
  };
  return {
    quote,
    snapshot: {
      ...quote,
      schema_version: 1,
      provider: "mock",
      model: price.model,
      billing_unit: "PER_OUTPUT_MINUTE",
      credits_per_unit: price.credits_per_unit,
      output_ms_per_input_token: price.output_ms_per_input_token,
      provider_cost_micro_usd_per_unit: price.provider_cost_micro_usd_per_unit,
      estimation_policy: policy,
      estimated_input_units: inputUnits.toString(),
      estimated_output_ms: outputMs.toString(),
      estimated_provider_micro_usd: providerEstimate.toString(),
    },
  };
}
````
