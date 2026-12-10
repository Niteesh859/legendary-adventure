/* eslint-disable @typescript-eslint/no-explicit-any -- test fakes and spec-shaped fixtures */
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { expect, vi } from "vitest";
import { createFakePool } from "./fake-pool.js";
import type { FakePool, QueryCall } from "./fake-pool.js";
import { DLQ_ARN, ENV_KEYS, GEN_ARN } from "./worker.helpers.js";
import { mockWav } from "../../../src/modules/audio/mock-wav.js";

/**
 * Shared values, fakes and checks for the worker's main-queue branch
 * (functions 23 to 30 of the unit test specifications: Claim the job to Pause the provider).
 */

export { DLQ_ARN, GEN_ARN };

// ---- Ids (Function 23 baseline) ----
export const ORG = "20000000-0000-4000-8000-000000000002";
export const ORG2 = "20000000-0000-4000-8000-000000000003";
export const J1 = "50000000-0000-4000-8000-000000000101";
export const J2 = "50000000-0000-4000-8000-000000000102";
export const A1 = "60000000-0000-4000-8000-000000000101";
export const A2 = "60000000-0000-4000-8000-000000000102";
export const T1 = "90000000-0000-4000-8000-000000000101";
export const T2 = "90000000-0000-4000-8000-000000000102";
export const T3 = "90000000-0000-4000-8000-000000000103";
export const RULE = "40000000-0000-4000-8000-000000000101";

export const KEY = "test-key-0101";
export const TEXT = "Hello from Ravi.";

/** The fixed clock of every queue case. */
export const NOW = new Date("2026-12-09T12:04:00.000Z");
export function useQueueClock() {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  return { abortTimeout: fakeAbortTimeout() };
}

/**
 * AbortSignal.timeout runs on a real timer that fake timers do not reach. This spy records the
 * limit asked for and aborts on the fake clock instead.
 */
export function fakeAbortTimeout() {
  return vi.spyOn(AbortSignal, "timeout").mockImplementation((ms: number) => {
    const controller = new AbortController();
    setTimeout(() => {
      controller.abort(
        new DOMException(
          "The operation was aborted due to timeout",
          "TimeoutError",
        ),
      );
    }, ms);
    return controller.signal;
  });
}

// ---- Settings ----
export const QUEUE_ENV_KEYS = [
  ...ENV_KEYS,
  "SSM_PARAMETER_PREFIX",
  "PHASE4_DEV_PREVIEW",
  "LOCAL_PHASE2",
  "LOCAL_MOCK_WORKER_ENABLED",
  "WORKER_LEASE_SECONDS",
  "TTS_RECONCILIATION_MINUTES",
  "S3_BUCKET_NAME",
  "GEMINI_API_KEY",
  "LOCAL_GEMINI_JOB_ID",
  "LOCAL_GEMINI_MAX_MICRO_USD",
] as const;
export type QueueEnv = Partial<Record<(typeof QUEUE_ENV_KEYS)[number], string>>;

/** Env P: the dev preview in AWS. */
export const ENV_P: QueueEnv = Object.freeze({
  APP_ENV: "dev",
  AWS_LAMBDA_FUNCTION_NAME: "film-assets-dev-worker",
  SSM_PARAMETER_PREFIX: "/film-assets/dev",
  PHASE4_DEV_PREVIEW: "true",
  SQS_GENERATION_ARN: GEN_ARN,
  SQS_DLQ_ARN: DLQ_ARN,
  S3_BUCKET_NAME: "film-assets-dev-assets",
});

/** Env LW: the local worker. */
export const ENV_LW: QueueEnv = Object.freeze({
  APP_ENV: "dev",
  PROVIDER_MODE: "mock",
  LIVE_GENERATION_ENABLED: "false",
  LOCAL_MOCK_WORKER_ENABLED: "true",
  SQS_GENERATION_ARN: GEN_ARN,
  SQS_DLQ_ARN: DLQ_ARN,
});

/** Sets exactly the given settings; every other queue key is unset. Restored by vi.unstubAllEnvs. */
export function setQueueEnv(env: QueueEnv) {
  for (const key of QUEUE_ENV_KEYS) vi.stubEnv(key, env[key]);
}

// ---- Messages ----
export const BODY1 =
  '{"schema_version":1,"job_id":"50000000-0000-4000-8000-000000000101"}';
export function mainEvent(body: string = BODY1) {
  return {
    Records: [
      {
        messageId: "m-0101",
        eventSource: "aws:sqs",
        eventSourceARN: GEN_ARN,
        body,
      },
    ],
  };
}
export const MAIN1 = () => mainEvent();

// ---- Snapshots ----
export const POLICY_G = Object.freeze({
  gemini: {
    input_micro_usd_per_million: "500000",
    output_micro_usd_per_million: "9000000",
    valid_until: "2027-01-01T00:00:00Z",
    max_output_tokens: 250,
  },
  voices: ["Kore"],
  max_input_bytes: 16384,
  max_output_ms: 120000,
});

type Json = Record<string, any>;
const clone = <T>(v: T): T => structuredClone(v);

/** SNAP_G, fresh each call, with optional changes applied by a mutator. */
export function snapG(change?: (s: Json) => void): Json {
  const s: Json = {
    provider: "gemini",
    model: "gemini-3.8-flash-tts",
    estimated_provider_micro_usd: 151552,
    estimation_policy: clone(POLICY_G),
    input: { text: TEXT, voice_id: "Kore" },
  };
  change?.(s);
  return s;
}
export const SNAP_G = Object.freeze(snapG());

export function snapM(change?: (s: Json) => void): Json {
  const s: Json = {
    provider: "mock",
    model: "mock-tts-v1",
    estimated_provider_micro_usd: "1200",
    estimated_input_units: "16",
    estimated_output_ms: "2000",
  };
  change?.(s);
  return s;
}
export const SNAP_M = Object.freeze(snapM());

// ---- WAVs ----
/** A canonical PCM WAV: 44-byte header and `dataBytes` bytes of a fixed pattern. */
export function pcmWav(
  dataBytes: number,
  sampleRate = 24_000,
  byteRate = sampleRate * 2,
) {
  const wav = Buffer.alloc(44 + dataBytes);
  wav.write("RIFF", 0, "ascii");
  wav.writeUInt32LE(36 + dataBytes, 4);
  wav.write("WAVE", 8, "ascii");
  wav.write("fmt ", 12, "ascii");
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(byteRate, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36, "ascii");
  wav.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < dataBytes; i++) wav[44 + i] = (i * 7) & 0xff;
  return wav;
}
export const sha256Hex = (b: Buffer) =>
  createHash("sha256").update(b).digest("hex");
export const sha256B64 = (b: Buffer) =>
  createHash("sha256").update(b).digest("base64");

export const WAV_G_BYTES = 104_684;
export const WAV_G = pcmWav(104_640);
export const SHA_G = sha256Hex(WAV_G);
/** WAV_G with sample rate 22,050 and byte rate 44,100. */
export const WAV_G_22K = pcmWav(104_640, 22_050, 44_100);

export const WAV_M: Buffer = mockWav(2000);
export const SHA_M = sha256Hex(WAV_M);

// ---- Outcomes and evidence ----
export const USAGE_G = Object.freeze({
  input_units: "8",
  output_tokens: "55",
  output_ms: "2180",
});
export const USAGE_M = Object.freeze({ input_units: "16", output_ms: "2000" });
export const outG = () => ({
  kind: "confirmed" as const,
  actualMicroUsd: "499",
  usage: { ...USAGE_G },
  wav: Buffer.from(WAV_G),
});
export const OUT_G = Object.freeze(outG());

export function claimG(change: Json = {}): Json {
  return {
    token: T2,
    job_id: J1,
    org_id: ORG,
    attempt_id: A1,
    pricing_rule_id: RULE,
    pricing_version: 1,
    model: "gemini-3.8-flash-tts",
    provider: "gemini",
    usage: { ...USAGE_G },
    provider_micro_usd: "499",
    ...change,
  };
}
export const CLAIM_G = Object.freeze(claimG());
export function claimM(): Json {
  const c = claimG({
    model: "mock-tts-v1",
    usage: { ...USAGE_M },
    provider_micro_usd: "1200",
  });
  delete c.provider;
  return c;
}
export const CLAIM_M = Object.freeze(claimM());

export const wavKey = (org = ORG, job = J1, attempt = A1) =>
  `org/${org}/jobs/${job}/attempts/${attempt}/original.wav`;
export const manKey = (org = ORG, job = J1, attempt = A1) =>
  `org/${org}/jobs/${job}/attempts/${attempt}/manifest.json`;
export const WAV_KEY = wavKey();
export const MAN_KEY = manKey();

export function manifestG(): Json {
  return {
    schema_version: 1,
    evidence: {
      job_id: J1,
      org_id: ORG,
      attempt_id: A1,
      pricing_rule_id: RULE,
      pricing_version: 1,
      reserved_credits: "3",
      model: "gemini-3.8-flash-tts",
      provider: "gemini",
      usage: { ...USAGE_G },
      provider_micro_usd: "499",
    },
    wav: {
      bytes: 104684,
      duration_ms: 2180,
      sample_rate_hz: 24000,
      channels: 1,
      bits_per_sample: 16,
      sha256: SHA_G,
    },
  };
}
export const MANIFEST_G = Object.freeze(manifestG());

// ---- Statement kinds ----
const FN = {
  claim: /claim_mock_execution/i,
  begin: /begin_mock_submission/i,
  record: /record_mock_outcome/i,
  outputClaim: /claim_mock_output/i,
  settle: /settle_mock_output/i,
  release: /release_mock_output_claim/i,
};
const ANY_FN =
  /claim_mock_execution|begin_mock_submission|record_mock_outcome|claim_mock_output|settle_mock_output|release_mock_output_claim/i;
const text = (c: QueryCall) => (typeof c.text === "string" ? c.text : "");
export const isMarker = (c: QueryCall) => text(c).startsWith("<<");
export const isLookup = (c: QueryCall) =>
  !isMarker(c) &&
  /\bselect\b/i.test(text(c)) &&
  /billing_details/i.test(text(c)) &&
  /\bjobs\b/i.test(text(c)) &&
  !ANY_FN.test(text(c));
export const isClaim = (c: QueryCall) => !isMarker(c) && FN.claim.test(text(c));
export const isBegin = (c: QueryCall) => !isMarker(c) && FN.begin.test(text(c));
export const isRecord = (c: QueryCall) =>
  !isMarker(c) && FN.record.test(text(c));
export const isOutputClaim = (c: QueryCall) =>
  !isMarker(c) && FN.outputClaim.test(text(c));
export const isSettle = (c: QueryCall) =>
  !isMarker(c) && FN.settle.test(text(c));
export const isRelease = (c: QueryCall) =>
  !isMarker(c) && FN.release.test(text(c));
export const isTx = (c: QueryCall) =>
  !isMarker(c) &&
  /^\s*(begin|commit|rollback|start transaction)\b[^;]*;?\s*$/i.test(text(c));
export const isTxBegin = (c: QueryCall) =>
  isTx(c) && /^\s*(begin|start)/i.test(text(c));
export const isTxCommit = (c: QueryCall) =>
  isTx(c) && /^\s*commit/i.test(text(c));

export const PROVIDER_MARKER = "<<provider>>";

/** Short name of a logged entry, for order assertions. */
export function kindOf(c: QueryCall): string {
  const t = text(c);
  if (t === PROVIDER_MARKER) return "provider";
  if (t.startsWith("<<put ")) return `put ${t.slice(6, -2)}`;
  if (t.startsWith("<<read ")) return `read ${t.slice(7, -2)}`;
  if (t.startsWith("<<log")) return "log";
  if (isClaim(c)) return "claim";
  if (isBegin(c)) return "begin";
  if (isRecord(c)) return "record";
  if (isOutputClaim(c)) return "output claim";
  if (isSettle(c)) return "settle";
  if (isRelease(c)) return "release";
  if (isLookup(c)) return "lookup";
  if (isTx(c)) return "tx";
  return `other:${t}`;
}

/** Normalises a value for comparison: numeric strings and bigints → numbers, JSON text → parsed, undefined → null. */
export function norm(v: unknown): unknown {
  if (v === undefined) return null;
  if (typeof v === "bigint") return Number(v);
  if (typeof v === "string") {
    if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
    if (/^\s*[{[]/.test(v)) {
      try {
        return norm(JSON.parse(v));
      } catch {
        return v;
      }
    }
    return v;
  }
  if (Buffer.isBuffer(v)) return v.toString("hex");
  if (Array.isArray(v)) return v.map(norm);
  if (v && typeof v === "object") {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, norm(x)]));
  }
  return v;
}
/** A statement was sent with these values (number or string; JSON text or object). */
export function expectValues(c: QueryCall | undefined, expected: unknown[]) {
  expect(c, "statement not logged").toBeDefined();
  expect(norm(c?.values ?? [])).toEqual(norm(expected));
}
/** The statement's values start with these. */
export function expectValuesStart(
  c: QueryCall | undefined,
  expected: unknown[],
) {
  expect(c, "statement not logged").toBeDefined();
  expect(norm((c?.values ?? []).slice(0, expected.length))).toEqual(
    norm(expected),
  );
}

// ---- The in-memory output store ----
export type FakeStore = ReturnType<typeof createFakeStore>;
export function createFakeStore(log: QueryCall[]) {
  const objects = new Map<string, Buffer>();
  const puts: { key: string; bytes: Buffer; contentType: string }[] = [];
  const reads: { key: string; maxBytes: number }[] = [];
  const readCount = new Map<string, number>();
  const overrides = new Map<string, Buffer | undefined>();
  let putError: Error | undefined;
  const store = {
    put: vi.fn(async (key: string, bytes: Buffer, contentType: string) => {
      puts.push({ key, bytes: Buffer.from(bytes), contentType });
      log.push({ text: `<<put ${key}>>`, values: undefined, via: "pool" });
      if (putError) throw putError;
      objects.set(key, Buffer.from(bytes));
    }),
    read: vi.fn(async (key: string, maxBytes: number) => {
      reads.push({ key, maxBytes });
      log.push({ text: `<<read ${key}>>`, values: undefined, via: "pool" });
      const n = (readCount.get(key) ?? 0) + 1;
      readCount.set(key, n);
      for (const id of [`${key}#${n}`, `${key}#*`]) {
        if (overrides.has(id)) {
          const v = overrides.get(id);
          return v === undefined ? undefined : Buffer.from(v);
        }
      }
      const b = objects.get(key);
      return b === undefined ? undefined : Buffer.from(b);
    }),
  };
  return {
    store,
    objects,
    puts,
    reads,
    /** Make the `call`-th read of `key` (1-based, or "*" for every read) return `bytes`. */
    overrideRead(key: string, call: number | "*", bytes: Buffer | undefined) {
      overrides.set(`${key}#${call}`, bytes);
    },
    failPut(error: Error) {
      putError = error;
    },
    unused() {
      return (
        store.put.mock.calls.length === 0 && store.read.mock.calls.length === 0
      );
    },
  };
}

// ---- Console ----
export function spyQueueConsole(log?: QueryCall[]) {
  const logSpy = vi
    .spyOn(console, "log")
    .mockImplementation((...args: unknown[]) => {
      log?.push({ text: "<<log>>", values: args, via: "pool" });
    });
  const info = vi.spyOn(console, "info").mockImplementation(() => {});
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const all = [logSpy, info, warn, error];
  const totalCalls = () => all.reduce((n, s) => n + s.mock.calls.length, 0);
  const parse = (args: unknown[]) => {
    if (args.length !== 1 || typeof args[0] !== "string") return undefined;
    try {
      return JSON.parse(args[0]) as Json;
    } catch {
      return undefined;
    }
  };
  const lines = () =>
    logSpy.mock.calls
      .map((args) => parse(args))
      .filter((x): x is Json => x !== undefined);
  const metricLines = () =>
    lines().filter((l) => l && typeof l === "object" && "_aws" in l);
  const pauseLines = () =>
    lines().filter(
      (l) =>
        l &&
        typeof l === "object" &&
        l.event === "generation_provider_pause_incident",
    );
  /** Every argument of every console call, as text. */
  const allText = () =>
    all
      .flatMap((s) => s.mock.calls.flat())
      .map((a) => {
        if (typeof a === "string") return a;
        if (a instanceof Error) return `${a.message}\n${a.stack ?? ""}`;
        try {
          return JSON.stringify(a);
        } catch {
          return String(a);
        }
      })
      .join("\n");
  return {
    log: logSpy,
    info,
    warn,
    error,
    totalCalls,
    lines,
    metricLines,
    pauseLines,
    allText,
  };
}
export type QueueConsole = ReturnType<typeof spyQueueConsole>;

/** The names in `_aws.CloudWatchMetrics[0].Metrics` of a metric line. */
export function metricNames(line: Json): string[] {
  const m = line?._aws?.CloudWatchMetrics?.[0]?.Metrics ?? [];
  return (m as { Name?: string }[]).map((x) => x?.Name ?? String(x));
}

// ---- The world for a worker run ----
export type ProviderResult = () => Promise<unknown>;

/**
 * Builds the fake pool with the happy answers, the fake store, the `database`, `artifacts`,
 * `fakeGemini` and `openGemini` seams, and the console spies.
 */
export function createQueueWorld() {
  const fp: FakePool = createFakePool();
  const calls = fp.calls;
  fp.respond(isLookup, [{ provider: "gemini" }]);
  fp.respond(isClaim, [{ attempt_id: A1, token: T1 }]);
  fp.respond(isBegin, () => [{ snapshot: snapG() }]);
  fp.respond(isRecord, [{ disposition: "recorded" }]);
  fp.respond(isOutputClaim, () => [{ claim: claimG(), reserved: "3" }]);
  fp.respond(isSettle, [{ settled: true }]);
  fp.respond(isRelease, [{}]);

  const fs = createFakeStore(calls);
  const database = vi.fn(() => fp.pool);
  const artifacts = vi.fn(() => Promise.resolve(fs.store));

  const world = {
    fp,
    calls,
    fs,
    store: fs.store,
    database,
    artifacts,
    /** What fakeGemini answers; replace per case. */
    providerResult: (() => Promise.resolve(outG())) as ProviderResult,
    /** The state at the moment fakeGemini was called. */
    atProvider: undefined as
      | undefined
      | { calls: QueryCall[]; connects: number; releases: number },
    fakeGemini: undefined as unknown as ReturnType<typeof vi.fn>,
    openGemini: undefined as unknown as ReturnType<typeof vi.fn>,
    console: undefined as unknown as QueueConsole,
    /** The log kinds at the moment openGemini was called. */
    kindsAtOpen: undefined as string[] | undefined,
  };
  world.fakeGemini = vi.fn(async (_snapshot: unknown) => {
    world.atProvider = {
      calls: [...calls],
      connects: fp.pool.connect.mock.calls.length,
      releases: fp.client.release.mock.calls.length,
    };
    calls.push({ text: PROVIDER_MARKER, values: undefined, via: "pool" });
    return world.providerResult();
  });
  world.openGemini = vi.fn((id: unknown) => {
    world.kindsAtOpen = calls
      .filter((c) => !isTx(c) && text(c) !== "<<log>>")
      .map(kindOf);
    return id === J1 ? world.fakeGemini : undefined;
  });
  world.console = spyQueueConsole(calls);
  return world;
}
export type QueueWorld = ReturnType<typeof createQueueWorld>;

/** Statements only (markers and transaction control left out), as kinds. */
export function statementKinds(world: { calls: QueryCall[] }) {
  return world.calls.filter((c) => !isMarker(c) && !isTx(c)).map(kindOf);
}
/** Everything in the log except transaction control and console markers, as kinds. */
export function logKinds(world: { calls: QueryCall[] }) {
  return world.calls
    .filter((c) => !isTx(c) && text(c) !== "<<log>>")
    .map(kindOf);
}
export const first = (
  world: { calls: QueryCall[] },
  is: (c: QueryCall) => boolean,
) => world.calls.find(is);
export const all = (
  world: { calls: QueryCall[] },
  is: (c: QueryCall) => boolean,
) => world.calls.filter(is);
export const indexOf = (
  world: { calls: QueryCall[] },
  is: (c: QueryCall) => boolean,
) => world.calls.findIndex(is);
export const lastIndexOf = (
  world: { calls: QueryCall[] },
  is: (c: QueryCall) => boolean,
) => {
  for (let i = world.calls.length - 1; i >= 0; i--)
    if (is(world.calls[i])) return i;
  return -1;
};

// ---- Settling promises under fake timers ----
export type Settled =
  | { kind: "resolved"; value: unknown }
  | { kind: "rejected"; error: unknown }
  | { kind: "pending" };

/** Tracks a promise's state without awaiting it. */
export function track(promise: Promise<unknown>) {
  let state: Settled = { kind: "pending" };
  promise.then(
    (value) => {
      state = { kind: "resolved", value };
    },
    (error) => {
      state = { kind: "rejected", error };
    },
  );
  return () => state;
}

/** Flushes microtasks and zero-delay timers a few times, then reports how the promise stands. */
export async function settleNow(promise: Promise<unknown>): Promise<Settled> {
  const state = track(promise);
  for (let i = 0; i < 50 && state().kind === "pending"; i++) {
    await vi.advanceTimersByTimeAsync(0);
  }
  return state();
}

export function expectRejected(outcome: Settled, message?: string) {
  expect(outcome.kind, JSON.stringify(outcome, errReplacer)).toBe("rejected");
  if (outcome.kind !== "rejected" || message === undefined) return;
  expect(outcome.error).toBeInstanceOf(Error);
  expect((outcome.error as Error).message).toBe(message);
}
export function expectResolved(outcome: Settled, value?: unknown) {
  expect(outcome.kind, JSON.stringify(outcome, errReplacer)).toBe("resolved");
  if (outcome.kind !== "resolved" || value === undefined) return;
  expect(outcome.value).toEqual(value);
}
function errReplacer(_k: string, v: unknown) {
  if (v instanceof Error) return { error: v.message };
  if (Buffer.isBuffer(v)) return `<Buffer ${v.length} bytes>`;
  if (v && typeof v === "object" && (v as any).type === "Buffer")
    return "<Buffer>";
  return v;
}

// ---- Fake node:https transport ----
export type Script =
  | {
      kind: "answer";
      status: number;
      body: string | Buffer;
      headers?: Record<string, string>;
    }
  | { kind: "never" }
  | { kind: "error"; error: Error };

export type FakeClientRequest = EventEmitter & {
  body: Buffer[];
  write: (chunk: unknown) => boolean;
  end: (chunk?: unknown) => FakeClientRequest;
  destroy: (error?: Error) => FakeClientRequest;
  setTimeout: (ms: number, cb?: () => void) => FakeClientRequest;
  setHeader: (name: string, value: unknown) => void;
  destroyCalls: unknown[];
  destroyed: boolean;
  headers: Record<string, unknown>;
  response?: Readable & { statusCode: number; headers: Record<string, string> };
};

export type RequestRecord = {
  args: unknown[];
  url?: URL;
  options: Record<string, any>;
  req: FakeClientRequest;
};

export const transport = {
  script: { kind: "answer", status: 200, body: "" } as Script,
  requests: [] as RequestRecord[],
  reset() {
    this.script = { kind: "answer", status: 200, body: JSON.stringify(b200()) };
    this.requests = [];
  },
  /** The request's method, protocol, host, path and headers (lower-cased names), however they were passed. */
  view(r: RequestRecord) {
    const o = r.options ?? {};
    const headers: Record<string, unknown> = {};
    for (const [k, v] of Object.entries({
      ...(o.headers ?? {}),
      ...r.req.headers,
    }))
      headers[k.toLowerCase()] = v;
    const url = r.url;
    return {
      method: String(o.method ?? "GET").toUpperCase(),
      protocol: url?.protocol ?? o.protocol ?? "https:",
      host:
        url?.hostname ??
        o.hostname ??
        (o.host ? String(o.host).split(":")[0] : undefined),
      path: url ? url.pathname + url.search : o.path,
      headers,
      agent: o.agent,
      body: Buffer.concat(r.req.body).toString("utf8"),
    };
  },
};

const CHUNK = 64 * 1024;
function makeResponse(
  status: number,
  body: Buffer,
  headers: Record<string, string>,
) {
  const res = new Readable({ read() {} }) as Readable & {
    statusCode: number;
    headers: Record<string, string>;
  };
  res.statusCode = status;
  res.headers = {
    "content-type": "application/json",
    "content-length": String(body.length),
    ...headers,
  };
  for (let i = 0; i < body.length; i += CHUNK)
    res.push(body.subarray(i, i + CHUNK));
  res.push(null);
  return res;
}

export const fakeRequest = vi.fn((...args: unknown[]) => {
  let url: URL | undefined;
  let options: Record<string, any> = {};
  let callback: ((res: unknown) => void) | undefined;
  for (const a of args) {
    if (typeof a === "function") callback = a as (res: unknown) => void;
    else if (typeof a === "string") url = new URL(a);
    else if (a instanceof URL) url = a;
    else if (a && typeof a === "object")
      options = { ...options, ...(a as Record<string, any>) };
  }
  const script = transport.script;
  const req = new EventEmitter() as FakeClientRequest;
  req.body = [];
  req.destroyCalls = [];
  req.destroyed = false;
  req.headers = {};
  req.write = (chunk: unknown) => {
    req.body.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
    return true;
  };
  req.setHeader = (name: string, value: unknown) => {
    req.headers[name] = value;
  };
  const emitSafe = (event: string, ...a: unknown[]) => {
    if (event === "error" && req.listenerCount("error") === 0) return;
    req.emit(event, ...a);
  };
  req.destroy = (error?: Error) => {
    req.destroyCalls.push(error);
    if (req.destroyed) return req;
    req.destroyed = true;
    process.nextTick(() => {
      if (error) emitSafe("error", error);
      req.emit("close");
    });
    return req;
  };
  req.setTimeout = (ms: number, cb?: () => void) => {
    if (cb) req.once("timeout", cb);
    setTimeout(() => {
      if (!req.destroyed) req.emit("timeout");
    }, ms);
    return req;
  };
  if (typeof options.timeout === "number") {
    const ms = options.timeout;
    setTimeout(() => {
      if (!req.destroyed) req.emit("timeout");
    }, ms);
  }
  const signal: AbortSignal | undefined = options.signal;
  if (signal) {
    const onAbort = () =>
      req.destroy(Object.assign(new Error("aborted"), { name: "AbortError" }));
    if (signal.aborted) process.nextTick(onAbort);
    else signal.addEventListener("abort", onAbort, { once: true });
  }
  req.end = (chunk?: unknown) => {
    if (chunk !== undefined && typeof chunk !== "function") req.write(chunk);
    if (script.kind === "never") return req;
    process.nextTick(() => {
      if (req.destroyed) return;
      if (script.kind === "error") {
        emitSafe("error", script.error);
        return;
      }
      const body = Buffer.isBuffer(script.body)
        ? script.body
        : Buffer.from(script.body, "utf8");
      const res = makeResponse(script.status, body, script.headers ?? {});
      req.response = res;
      callback?.(res);
      req.emit("response", res);
    });
    return req;
  };
  transport.requests.push({ args, url, options, req });
  return req;
});

/** The Gemini 200 body for a WAV, with optional changes applied by a mutator. */
export function b200(change?: (b: Json) => void, wav: Buffer = WAV_G): Json {
  const b: Json = {
    status: "completed",
    steps: [
      {
        type: "model_output",
        content: [
          {
            type: "audio",
            mime_type: "audio/wav",
            data: wav.toString("base64"),
          },
        ],
      },
    ],
    usage: { total_input_tokens: 8, total_output_tokens: 55 },
  };
  change?.(b);
  return b;
}
export const answer = (status: number, body: unknown = {}): Script => ({
  kind: "answer",
  status,
  body:
    typeof body === "string" || Buffer.isBuffer(body)
      ? body
      : JSON.stringify(body),
});

/** Deep search: some key `key` holds `value` (strict equality) at any depth. */
export function hasKeyValue(
  obj: unknown,
  key: string,
  value: unknown,
): boolean {
  if (Array.isArray(obj)) return obj.some((x) => hasKeyValue(x, key, value));
  if (obj && typeof obj === "object") {
    for (const [k, v] of Object.entries(obj)) {
      if (k === key && v === value) return true;
      if (hasKeyValue(v, key, value)) return true;
    }
  }
  return false;
}
/** Deep search: some string value contains `needle`. */
export function hasString(obj: unknown, needle: string): boolean {
  if (typeof obj === "string") return obj.includes(needle);
  if (Array.isArray(obj)) return obj.some((x) => hasString(x, needle));
  if (obj && typeof obj === "object")
    return Object.values(obj).some((v) => hasString(v, needle));
  return false;
}
/** Deep search: the values of every key named `key`. */
export function valuesOfKey(obj: unknown, key: string): unknown[] {
  const out: unknown[] = [];
  const walk = (o: unknown) => {
    if (Array.isArray(o)) o.forEach(walk);
    else if (o && typeof o === "object")
      for (const [k, v] of Object.entries(o)) {
        if (k === key) out.push(v);
        walk(v);
      }
  };
  walk(obj);
  return out;
}

/** Finds the field of `obj` whose name matches `pattern` (for "map to the code's field names"). */
export function field(obj: unknown, pattern: RegExp): unknown {
  if (!obj || typeof obj !== "object") return undefined;
  const k = Object.keys(obj).find((name) => pattern.test(name));
  return k === undefined ? undefined : (obj as Json)[k];
}
