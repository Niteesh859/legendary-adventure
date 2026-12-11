// Adapter from the UI's contract (v0, the same one lib/mock.ts implements) to the real API (docs/openapi.yaml).
// lib/api.ts calls handle() for every request outside mock mode. Each v0 route the backend also has is sent to the
// backend's route, and the answer is reshaped to v0 (field names, status codes, error codes).
//
// Nothing is made up here. Data the backend does not return stays null, and a route the backend does not have
// answers NOT_SUPPORTED. The pages do not call those routes: lib/config.ts SUPPORTS fades the features instead.

import { LOCAL } from "./config";
import type { operations } from "../src/api/generated/schema";

type ReadResult<
  Operation extends "getProfile" | "listOrganizations" | "list_projects",
> = operations[Operation]["responses"][200]["content"]["application/json"];

// ---------------------------------------------------------------------------
// Errors

class Fail {
  status: number;
  code: string;
  message: string;
  details: any;
  requestId?: string | null;
  constructor(status: number, code: string, message: string, details?: any) {
    this.status = status;
    this.code = code;
    this.message = message;
    this.details = details;
  }
}
const fail = (
  status: number,
  code: string,
  message: string,
  details?: any,
): never => {
  throw new Fail(status, code, message, details);
};
const notSupported = (what: string) =>
  fail(501, "NOT_SUPPORTED", `${what} is not available yet.`);

/** The backend's error, renamed where the UI already has a code for the same situation. */
function translateError(status: number, error: any = {}) {
  const {
    code = "UNKNOWN",
    message = `Request failed with status ${status}.`,
    request_id: requestId,
    ...rest
  } = error;
  switch (code) {
    case "ACTIVE_JOB_LIMIT":
      return new Fail(status, "ACTIVE_JOB_EXISTS", message);
    case "ESTIMATE_CHANGED":
      return new Fail(status, "AUTHORIZATION_TOO_LOW", message, {
        required: rest.estimate?.max_credits ?? null,
      });
    case "INVALID_REQUEST":
      return new Fail(
        status,
        "VALIDATION_FAILED",
        "The request was not accepted. Check the script, voice and style.",
      );
    case "MODEL_INPUT_LIMIT":
      return new Fail(
        status,
        "VALIDATION_FAILED",
        "The script is too long for this model. Shorten it and try again.",
      );
    case "VOICE_UNAVAILABLE":
      return new Fail(
        status,
        "VALIDATION_FAILED",
        "This voice is not available for the selected model. Pick another voice.",
      );
    default:
      return Object.assign(
        new Fail(status, code, message, Object.keys(rest).length ? rest : null),
        { requestId },
      );
  }
}

// ---------------------------------------------------------------------------
// Calls to the real API

type FetchRaw = (
  path: string,
  opts: {
    method?: string;
    headers?: Record<string, string>;
    body?: any;
    signal?: AbortSignal;
  },
) => Promise<{ status: number; data: any }>;
type Ctx = {
  fetchRaw: FetchRaw;
  headers: Record<string, string>;
  signal?: AbortSignal;
};

// Every helper takes ctx, the request being handled ({ fetchRaw, headers, signal }): requests run concurrently.
async function call(
  ctx: Ctx,
  path: string,
  {
    method = "GET",
    body,
    idempotent = false,
  }: { method?: string; body?: any; idempotent?: boolean } = {},
) {
  const headers: Record<string, string> = {};
  if (ctx.headers.Authorization)
    headers.Authorization = ctx.headers.Authorization;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (idempotent && ctx.headers["Idempotency-Key"])
    headers["Idempotency-Key"] = ctx.headers["Idempotency-Key"];
  const { status, data } = await ctx.fetchRaw(path, {
    method,
    headers,
    body,
    signal: ctx.signal,
  });
  if (status >= 200 && status < 300) return { status, data };
  throw translateError(status, data?.error);
}
const get = async <T = any>(ctx: Ctx, path: string): Promise<T> =>
  (await call(ctx, path)).data;

const query = (params: Record<string, any>) => {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params))
    if (v !== undefined && v !== null && v !== "") qs.set(k, v);
  const s = qs.toString();
  return s ? `?${s}` : "";
};
/** v0 uses project_id=none for clips outside every project; the backend calls that 'unfiled'. */
const projectFilter = (pid: string | null) =>
  pid === "none" ? "unfiled" : pid || undefined;
const limitOf = (qs: URLSearchParams, fallback = 30) =>
  Math.min(100, Math.max(1, Number(qs.get("limit")) || fallback));

// ---------------------------------------------------------------------------
// Shapes

const projectView = (p: any) => ({
  id: p.id,
  name: p.name,
  description: "",
  is_archived: p.status === "ARCHIVED",
  status: p.status,
  purge_after: p.purge_after,
  asset_count: null, // not reported by the backend
});

// Fields set to null are not returned by the backend yet (see lib/config.ts SUPPORTS).
const jobView = (j: any, full = false) => ({
  id: j.id,
  service: j.service,
  model: null,
  status: j.status,
  project_id: j.project_id,
  summary: null,
  voices: null,
  reserved_credits: j.reserved_credits,
  charged_credits: j.charged_credits,
  error_code: j.safe_error_code,
  asset_id: null,
  created_at: j.created_at,
  finished_at: null,
  ...(full ? { input: null } : {}),
});

const assetView = (a: any) => ({
  id: a.id,
  job_id: a.job_id,
  project_id: a.project_id,
  service: "tts",
  title: a.title ?? null,
  summary: a.title ?? null,
  purge_after: a.purge_after,
  voices: null,
  duration_ms: Number(a.duration_ms) || 0,
  mime_type: "audio/wav",
  deletion_status: a.status,
  created_at: a.created_at,
});

/** v0 TTS input ({ speakers, turns }) to the backend's ({ text, voice_id, style }). */
function ttsInput(input: any) {
  const turns = (input?.turns || []).filter((t: any) =>
    String(t.text || "").trim(),
  );
  if (!turns.length)
    fail(400, "VALIDATION_FAILED", "Write something for the voice to say.");
  if (turns.length > 1 || new Set(turns.map((t: any) => t.speaker)).size > 1) {
    fail(
      400,
      "VALIDATION_FAILED",
      "This model reads one block with one voice. Remove the extra blocks or speakers.",
    );
  }
  const [turn] = turns;
  const voice = (input.speakers || []).find(
    (sp: any) => sp.name === turn.speaker,
  )?.voice_id;
  if (!voice) fail(400, "VALIDATION_FAILED", `"${turn.speaker}" has no voice.`);
  const style = String(turn.style || "").trim();
  return { text: turn.text, voice_id: voice, ...(style ? { style } : {}) };
}

type GenerationEstimateBody =
  operations["estimateGeneration"]["requestBody"]["content"]["application/json"];
type DialogueEstimateBody = Extract<
  GenerationEstimateBody,
  { schema_version: 2 }
>;

function ttsRequest(body: any): GenerationEstimateBody {
  if (body?.service !== "tts")
    fail(409, "MODEL_DISABLED", "This service is unavailable.");
  if (body.schema_version === 2) {
    if (!LOCAL || body.model !== "gemini-3.8-flash-tts")
      return notSupported("Dialogue generation");
    const input = body.input as {
      speakers?: { name: string; voice_id?: string }[];
      turns?: { speaker: string; text: string; style?: string }[];
    };
    const speakers = new Map<
      string,
      DialogueEstimateBody["input"]["speakers"][number]
    >();
    const turns = (input?.turns ?? [])
      .filter((turn) => turn.text.trim())
      .map((turn) => {
        const voiceId = input.speakers?.find(
          ({ name }) => name === turn.speaker,
        )?.voice_id;
        if (!voiceId)
          return fail(
            400,
            "VALIDATION_FAILED",
            "Choose a voice for each speaker.",
          );
        if (!speakers.has(turn.speaker))
          speakers.set(turn.speaker, {
            id: `speaker-${speakers.size + 1}`,
            voice_id: voiceId,
          });
        return {
          speaker: speakers.get(turn.speaker)!.id,
          text: turn.text,
          ...(turn.style?.trim() ? { style: turn.style } : {}),
        };
      });
    return {
      schema_version: 2,
      service: "tts",
      model: "gemini-3.8-flash-tts",
      input: { speakers: [...speakers.values()], turns },
      ...(body.project_id ? { project_id: body.project_id } : {}),
    };
  }
  return {
    service: "tts",
    model: body.model,
    input: ttsInput(body.input),
    ...(body.project_id ? { project_id: body.project_id } : {}),
  };
}

async function allProjects(ctx: Ctx, org: string) {
  const items: ReadResult<"list_projects">["items"] = [];
  let cursor: string | null = null;
  do {
    const data: ReadResult<"list_projects"> = await get(
      ctx,
      `/v1/orgs/${org}/projects${query({ limit: 100, cursor })}`,
    );
    items.push(...data.items);
    cursor = data.next_cursor;
  } while (cursor);
  return items;
}

/** Local mode: signed S3 URLs point at the emulator's self-signed HTTPS port. app/s3-local/[...path]/route.ts
 *  serves /s3-local from there with the same path and query, so the signature still matches and the browser
 *  sees same-origin. */
const playableUrl = (url: string) =>
  LOCAL
    ? String(url).replace(/^https:\/\/127\.0\.0\.1:9297/, "/s3-local")
    : url;

// ---------------------------------------------------------------------------
// Router

async function route(
  ctx: Ctx,
  method: string,
  url: URL,
  body: any,
): Promise<any> {
  const qs = url.searchParams;
  const parts = url.pathname.split("/").filter(Boolean); // v1, ...

  if (method === "GET" && url.pathname === "/v1/me") {
    const [me, orgs] = await Promise.all([
      get<ReadResult<"getProfile">>(ctx, "/v1/me"),
      get<ReadResult<"listOrganizations">>(ctx, "/v1/orgs"),
    ]);
    return {
      user: { id: me.id, email: me.email ?? null, is_admin: null },
      organizations: orgs.items.map((o) => ({
        id: o.id,
        name: o.name,
        kind: o.id === me.org_id ? "personal" : null,
        role: String(o.role).toLowerCase(),
      })),
    };
  }
  if (method === "GET" && url.pathname === "/v1/catalog")
    notSupported("The model catalog");
  if (method === "GET" && url.pathname === "/v1/catalog/voices")
    notSupported("The voice library");
  if (parts[1] !== "orgs" || !parts[2])
    fail(404, "NOT_FOUND", "No such endpoint.");

  const org = parts[2];
  const base = `/v1/orgs/${org}`;
  const [res, id, sub] = parts.slice(3);

  if (res === "estimates" && method === "POST") {
    const { data } = await call(ctx, `${base}/estimates`, {
      method: "POST",
      body: ttsRequest(body),
    });
    return {
      estimated_credits: data.estimated_credits,
      maximum_credits: data.max_credits,
      estimated_output_ms: null,
    };
  }

  if (res === "jobs" && !id && method === "POST") {
    const request = {
      ...ttsRequest(body),
      max_authorized_credits: String(body.max_authorized_credits),
    };
    const { data } = await call(ctx, `${base}/jobs`, {
      method: "POST",
      body: request,
      idempotent: true,
    });
    return {
      __status: 202,
      job_id: data.job_id,
      status: data.status,
      reserved_credits: data.reserved_credits,
    };
  }
  if (res === "jobs" && !id && method === "GET") {
    if (qs.get("status")) notSupported("Filtering jobs by status");
    const data = await get(
      ctx,
      `${base}/jobs${query({ project_id: projectFilter(qs.get("project_id")), cursor: qs.get("cursor"), limit: limitOf(qs) })}`,
    );
    return {
      items: data.items.map((j: any) => jobView(j)),
      next_cursor: data.next_cursor,
    };
  }
  if (res === "jobs" && id && method === "GET")
    return jobView(await get(ctx, `${base}/jobs/${id}`), true);

  if (
    res === "recycle-bin" &&
    (id === "projects" || id === "assets") &&
    method === "GET"
  ) {
    const data = await get(
      ctx,
      `${base}/recycle-bin/${id}${query({ cursor: qs.get("cursor"), limit: limitOf(qs) })}`,
    );
    return {
      items: data.items.map(id === "projects" ? projectView : assetView),
      next_cursor: data.next_cursor,
    };
  }
  if (
    (res === "projects" || res === "assets") &&
    id &&
    sub === "restore" &&
    method === "POST"
  ) {
    await call(ctx, `${base}/${res}/${id}/restore`, { method });
    return {};
  }

  if (res === "assets") {
    if (!id && method === "GET") {
      if (qs.get("q")) notSupported("Searching clips");
      const data = await get(
        ctx,
        `${base}/assets${query({ project_id: projectFilter(qs.get("project_id")), cursor: qs.get("cursor"), limit: limitOf(qs) })}`,
      );
      return {
        items: data.items.map(assetView),
        next_cursor: data.next_cursor,
      };
    }
    if (id && sub === "url" && method === "GET") {
      const data = await get(ctx, `${base}/assets/${id}/url`);
      return { url: playableUrl(data.url), expires_at: data.expires_at };
    }
    if (id && !sub && method === "GET")
      return assetView(await get(ctx, `${base}/assets/${id}`));
    if (id && !sub && method === "PATCH") {
      if (body?.project_id !== undefined)
        notSupported("Moving clips between projects");
      const { data } = await call(ctx, `${base}/assets/${id}`, {
        method,
        body: { title: body?.title },
      });
      return assetView(data);
    }
    if (id && !sub && method === "DELETE") {
      await call(ctx, `${base}/assets/${id}`, { method: "DELETE" }); // the backend moves it to its recycle bin
      return { __status: 202, deletion_status: "TRASHED" };
    }
  }

  if (res === "projects") {
    if (id && !sub && method === "DELETE") {
      await call(ctx, `${base}/projects/${id}`, { method });
      return {};
    }
    if (!id && method === "GET") {
      return {
        items: (await allProjects(ctx, org)).map(projectView),
        unfiled_count: null,
      };
    }
    if (!id && method === "POST") {
      const { data } = await call(ctx, `${base}/projects`, {
        method: "POST",
        body: { name: String(body?.name ?? "") },
      });
      return projectView(data);
    }
    if (id && !sub && method === "PATCH") {
      if (body?.name !== undefined) {
        await call(ctx, `${base}/projects/${id}`, {
          method: "PATCH",
          body: { name: String(body.name) },
        });
      }
      if (body?.is_archived !== undefined) {
        await call(
          ctx,
          `${base}/projects/${id}/${body.is_archived ? "archive" : "unarchive"}`,
          { method: "POST" },
        );
      }
      return projectView(await get(ctx, `${base}/projects/${id}`));
    }
  }

  if (res === "credits" && id === "balance" && method === "GET")
    return get(ctx, `${base}/credits/balance`);
  if (res === "credits" && id === "ledger" && method === "GET")
    notSupported("Credit history");

  fail(404, "NOT_FOUND", "No such endpoint.");
}

/** Called by lib/api.ts outside mock mode. Resolves to { status, data } in v0 shape, like lib/mock.ts. */
export async function handle({
  method,
  path,
  headers,
  body,
  signal,
  fetchRaw,
}: {
  method: string;
  path: string;
  headers: Record<string, string>;
  body?: any;
  signal?: AbortSignal;
  fetchRaw: FetchRaw;
}): Promise<{ status: number; data: any }> {
  const ctx: Ctx = { fetchRaw, headers, signal };
  try {
    const data = await route(
      ctx,
      method,
      new URL(path, "http://api.local"),
      body,
    );
    const status = data?.__status || 200;
    if (data) delete data.__status;
    return { status, data };
  } catch (err) {
    if (!(err instanceof Fail)) throw err;
    return {
      status: err.status,
      data: {
        error: {
          code: err.code,
          message: err.message,
          request_id: err.requestId ?? null,
          details: err.details,
        },
      },
    };
  }
}
