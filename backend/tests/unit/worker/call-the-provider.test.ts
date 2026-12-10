/* eslint-disable @typescript-eslint/no-explicit-any -- test fakes and spec-shaped fixtures */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createWorkerHandler } from "../../../src/handlers/worker.handler.js";
import { geminiTts } from "../../../src/integrations/gemini/tts.js";
import { previewGemini } from "../../../src/integrations/aws/runtime-settings.js";
import { mockProvider } from "../../../src/modules/jobs/mock-execution.js";
import {
  A1,
  ENV_LW,
  ENV_P,
  J1,
  J2,
  KEY,
  T1,
  TEXT,
  USAGE_G,
  WAV_G,
  WAV_G_22K,
  answer,
  b200,
  createQueueWorld,
  expectRejected,
  expectResolved,
  expectValues,
  first,
  hasKeyValue,
  hasString,
  indexOf,
  isBegin,
  isOutputClaim,
  isRecord,
  isSettle,
  logKinds,
  mainEvent,
  setQueueEnv,
  settleNow,
  snapG,
  snapM,
  statementKinds,
  track,
  transport,
  useQueueClock,
  valuesOfKey,
} from "../helpers/worker-queue.helpers.js";
import type { QueueWorld, Settled } from "../helpers/worker-queue.helpers.js";

vi.mock("node:https", async () => {
  const h = await import("../helpers/worker-queue.helpers.js");
  return { request: h.fakeRequest, default: { request: h.fakeRequest } };
});

vi.mock(
  "../../../src/integrations/aws/runtime-settings.js",
  async (importOriginal) => {
    const real =
      await importOriginal<
        typeof import("../../../src/integrations/aws/runtime-settings.js")
      >();
    return {
      ...real,
      runtimeParameter: vi.fn(async (path: string) => {
        throw new Error(`unexpected SSM read ${path}`);
      }),
    };
  },
);

type Run = (event: unknown, context: unknown) => Promise<unknown>;
const makeRun = (w: QueueWorld, openGemini: unknown = w.openGemini): Run =>
  (createWorkerHandler as unknown as (...a: unknown[]) => Run)(
    w.database,
    w.artifacts,
    undefined,
    openGemini,
  );
/** The worker with the default openGemini (the local choice). */
const makeDefaultRun = (w: QueueWorld): Run =>
  (createWorkerHandler as unknown as (...a: unknown[]) => Run)(
    w.database,
    w.artifacts,
  );

type Provider = (snapshot: unknown) => Promise<unknown>;
const adapter = (ceiling: bigint = 200000n): Provider =>
  (geminiTts as unknown as (...a: unknown[]) => Provider)(
    KEY,
    undefined,
    ceiling,
  );

const confirmedV = () => ({
  kind: "confirmed",
  actualMicroUsd: "499",
  usage: { ...USAGE_G },
  wav: WAV_G,
});

/** A confirmed answer with no audio: output_ms "0" and no wav key. */
function expectConfirmedNoAudio(outcome: Settled) {
  expectResolved(outcome);
  if (outcome.kind !== "resolved") return;
  const v = outcome.value as Record<string, unknown>;
  expect(v.kind).toBe("confirmed");
  expect(v.actualMicroUsd).toBe("499");
  expect(v.usage).toEqual({
    input_units: "8",
    output_tokens: "55",
    output_ms: "0",
  });
  expect(v.wav).toBeUndefined();
}

const requestCount = () => transport.requests.length;
const view = (i = 0) => transport.view(transport.requests[i]);

const LW_GEMINI = {
  ...ENV_LW,
  GEMINI_API_KEY: KEY,
  LOCAL_GEMINI_JOB_ID: J1,
  LOCAL_GEMINI_MAX_MICRO_USD: "200000",
};

const PREVIEW_JOB =
  '{"job_id":"50000000-0000-4000-8000-000000000101","max_exposure_micro_usd":"200000"}';
function makeRead(
  change: Partial<Record<"live" | "job" | "key", string>> = {},
) {
  return vi.fn(async (path: string) => {
    const p = String(path);
    if (p.endsWith("config/live-generation-enabled"))
      return change.live ?? "true";
    if (p.endsWith("config/gemini-preview-job"))
      return change.job ?? PREVIEW_JOB;
    if (p.endsWith("secrets/gemini-api-key")) return change.key ?? KEY;
    throw new Error(`unexpected parameter ${p}`);
  });
}
const askedFor = (read: ReturnType<typeof makeRead>, name: string) =>
  read.mock.calls.some((args) => String(args[0]).endsWith(name));

beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  useQueueClock();
  transport.reset();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("Call the provider: the Gemini adapter", () => {
  it("CP-01 sends one request and answers confirmed with cost, usage and the audio", async () => {
    const provider = adapter();

    const outcome = await settleNow(provider(snapG()));

    expect(requestCount()).toBe(1);
    expectResolved(outcome, confirmedV());
    if (outcome.kind === "resolved") {
      const wav = (outcome.value as { wav: unknown }).wav;
      expect(wav instanceof Uint8Array).toBe(true);
      expect(Buffer.from(wav as Uint8Array).equals(WAV_G)).toBe(true);
    }
  });

  it("CP-02 sends the exact request", async () => {
    const provider = adapter();

    await settleNow(provider(snapG()));

    expect(requestCount()).toBe(1);
    const r = view();
    expect.soft(r.method).toBe("POST");
    expect.soft(r.protocol).toBe("https:");
    expect.soft(r.host).toBe("generativelanguage.googleapis.com");
    expect.soft(r.path).toBe("/v1beta/interactions");
    expect.soft(r.headers["x-goog-api-key"]).toBe(KEY);
    expect.soft(r.agent).toBe(false);
    const body = JSON.parse(r.body) as unknown;
    expect
      .soft(hasKeyValue(body, "model", "gemini-3.8-flash-tts"), "model")
      .toBe(true);
    expect.soft(hasString(body, TEXT), "text").toBe(true);
    expect.soft(hasString(body, "Kore"), "voice").toBe(true);
    // Settled against Google's speech-generation guide (Interactions API):
    // response_format is an object, and "audio/wav" is its mime_type.
    expect
      .soft(valuesOfKey(body, "response_format"), "response_format")
      .toEqual([{ type: "audio", mime_type: "audio/wav" }]);
    expect
      .soft(hasKeyValue(body, "max_output_tokens", 250), "max_output_tokens")
      .toBe(true);
    expect.soft(hasKeyValue(body, "store", false), "store").toBe(true);
    expect.soft(hasKeyValue(body, "stream", false), "stream").toBe(true);
    expect.soft(String(r.path)).not.toContain(KEY);
    expect.soft(r.body).not.toContain(KEY);
  });

  it("CP-03 sends the style as a speech_metadata annotation on the text part", async () => {
    const provider = adapter();

    await settleNow(provider(snapG((s) => (s.input.style = "Warm and slow."))));

    expect(requestCount()).toBe(1);
    const body = JSON.parse(view().body) as unknown;
    // Settled against Google's speech-generation guide (Interactions API):
    // the style is a speech_metadata annotation on the text part, not a
    // top-level speech_metadata key.
    const parts = valuesOfKey(body, "content").flat() as {
      text?: unknown;
      annotations?: unknown;
    }[];
    const textPart = parts.find((part) => part.text === TEXT);
    expect(textPart, `no text part in ${JSON.stringify(body)}`).toBeDefined();
    expect(textPart?.annotations).toEqual([
      { type: "speech_metadata", style: "Warm and slow." },
    ]);
    expect(valuesOfKey(body, "speech_metadata")).toEqual([]);
  });

  it("CP-05 maps a rejected key (401) to credential_error", async () => {
    transport.script = answer(401, '{"error":{}}');
    const provider = adapter();

    const outcome = await settleNow(provider(snapG()));

    expectResolved(outcome, { kind: "credential_error" });
    expect(requestCount()).toBe(1);
  });

  it("CP-07 maps 429 to throttled and does not retry", async () => {
    transport.script = answer(429, '{"error":{}}');
    const provider = adapter();

    const outcome = await settleNow(provider(snapG()));
    const before = requestCount();
    await vi.advanceTimersByTimeAsync(60_000);

    expectResolved(outcome, { kind: "throttled" });
    expect(before).toBe(1);
    expect(requestCount()).toBe(1);
  });

  it("CP-08 maps a server error (500) to unknown and does not retry", async () => {
    transport.script = answer(500, '{"error":{}}');
    const provider = adapter();

    const outcome = await settleNow(provider(snapG()));
    const before = requestCount();
    await vi.advanceTimersByTimeAsync(60_000);

    expectResolved(outcome, { kind: "unknown" });
    expect(before).toBe(1);
    expect(requestCount()).toBe(1);
  });

  it("CP-11 cuts the call off after 20 seconds", async () => {
    const abortTimeout = vi.mocked(AbortSignal.timeout);
    transport.script = { kind: "never" };
    const provider = adapter();
    const state = track(provider(snapG()));

    await vi.advanceTimersByTimeAsync(19_999);
    const at19999 = state();
    await vi.advanceTimersByTimeAsync(1);
    for (let i = 0; i < 20 && state().kind === "pending"; i++)
      await vi.advanceTimersByTimeAsync(0);

    expect(at19999.kind).toBe("pending");
    expectRejected(state());
    expect(transport.requests[0].req.destroyCalls.length).toBeGreaterThan(0);
    expect(requestCount()).toBe(1);
    // The limit is set through AbortSignal.timeout (driven on the fake clock by the helper).
    const opt = transport.requests[0].options.timeout;
    if (opt !== undefined) expect(opt).toBe(20_000);
    if (abortTimeout.mock.calls.length > 0)
      expect(abortTimeout.mock.calls[0][0]).toBe(20_000);
  });

  it("CP-14 throws on a network error and does not retry", async () => {
    transport.script = { kind: "error", error: new Error("ECONNRESET") };
    const provider = adapter();

    const outcome = await settleNow(provider(snapG()));
    await vi.advanceTimersByTimeAsync(60_000);

    expectRejected(outcome);
    expect(requestCount()).toBe(1);
  });

  it("CP-15 throws on a body over the bound", async () => {
    transport.script = answer(200, Buffer.alloc(8_095_065, 0x61));
    const provider = adapter();

    const outcome = await settleNow(provider(snapG()));

    expectRejected(outcome);
    expect(requestCount()).toBe(1);
    const r = transport.requests[0].req;
    expect(r.destroyCalls.length > 0 || r.response?.destroyed === true).toBe(
      true,
    );
  });

  it("CP-17 throws on a body that is not JSON", async () => {
    transport.script = answer(200, "<html>busy</html>");
    const provider = adapter();

    const outcome = await settleNow(provider(snapG()));

    expectRejected(outcome);
    expect(requestCount()).toBe(1);
  });

  it("CP-18 maps a 200 without usage to unknown", async () => {
    transport.script = answer(
      200,
      b200((b) => delete b.usage),
    );
    const provider = adapter();

    const outcome = await settleNow(provider(snapG()));

    expectResolved(outcome, { kind: "unknown" });
  });

  it("CP-19 maps input tokens above 8,192 to unknown", async () => {
    transport.script = answer(
      200,
      b200((b) => (b.usage.total_input_tokens = 8193)),
    );
    const provider = adapter();

    const outcome = await settleNow(provider(snapG()));

    expectResolved(outcome, { kind: "unknown" });
  });

  it("CP-21 maps thought tokens other than 0 to unknown", async () => {
    transport.script = answer(
      200,
      b200((b) => (b.usage.total_thought_tokens = 1)),
    );
    const provider = adapter();

    const outcome = await settleNow(provider(snapG()));

    expectResolved(outcome, { kind: "unknown" });
  });

  it("CP-24 rounds the cost up", async () => {
    transport.script = answer(
      200,
      b200(
        (b) => (b.usage = { total_input_tokens: 1, total_output_tokens: 1 }),
      ),
    );
    const provider = adapter();

    const outcome = await settleNow(provider(snapG()));

    expectResolved(outcome, {
      kind: "confirmed",
      actualMicroUsd: "10",
      usage: { input_units: "1", output_tokens: "1", output_ms: "2180" },
      wav: WAV_G,
    });
  });

  it("CP-25 with no audio is still confirmed, with length 0 and no bytes", async () => {
    transport.script = answer(
      200,
      b200((b) => (b.steps = [])),
    );
    const provider = adapter();

    const outcome = await settleNow(provider(snapG()));

    expectConfirmedNoAudio(outcome);
    if (outcome.kind === "resolved")
      expect(outcome.value).toEqual({
        kind: "confirmed",
        actualMicroUsd: "499",
        usage: { input_units: "8", output_tokens: "55", output_ms: "0" },
      });
  });

  it("CP-26 keeps the audio only when the status is completed", async () => {
    transport.script = answer(
      200,
      b200((b) => (b.status = "in_progress")),
    );
    const provider = adapter();

    const outcome = await settleNow(provider(snapG()));

    expectConfirmedNoAudio(outcome);
  });

  it("CP-29 drops a WAV that is not 24 kHz but the call is still paid", async () => {
    transport.script = answer(200, b200(undefined, WAV_G_22K));
    const provider = adapter();

    const outcome = await settleNow(provider(snapG()));

    expectConfirmedNoAudio(outcome);
  });

  it("CP-32 drops a WAV longer than the snapshot allows", async () => {
    const provider = adapter();

    const outcome = await settleNow(
      provider(snapG((s) => (s.estimation_policy.max_output_ms = 2000))),
    );

    expectConfirmedNoAudio(outcome);
  });

  it("CP-34 refuses an expired rate card without sending", async () => {
    const provider = adapter();

    const outcome = await settleNow(
      provider(
        snapG(
          (s) =>
            (s.estimation_policy.gemini.valid_until = "2026-12-09T12:03:59Z"),
        ),
      ),
    );

    expectResolved(outcome, { kind: "rejected" });
    expect(requestCount()).toBe(0);
  });

  it("CP-36 refuses a worst case above the ceiling without sending", async () => {
    const provider = adapter(151551n);

    const outcome = await settleNow(provider(snapG()));

    expectResolved(outcome, { kind: "rejected" });
    expect(requestCount()).toBe(0);
  });

  it("CP-37 sends when the worst case equals the ceiling", async () => {
    const provider = adapter(151552n);

    const outcome = await settleNow(provider(snapG()));

    expect(requestCount()).toBe(1);
    expectResolved(outcome, confirmedV());
  });

  it("CP-39 refuses a voice not in the policy's list without sending", async () => {
    const provider = adapter();

    const outcome = await settleNow(
      provider(snapG((s) => (s.estimation_policy.voices = ["Puck"]))),
    );

    expectResolved(outcome, { kind: "rejected" });
    expect(requestCount()).toBe(0);
  });

  it("CP-40 refuses a voice other than Kore without sending", async () => {
    const provider = adapter();

    const outcome = await settleNow(
      provider(
        snapG((s) => {
          s.input.voice_id = "Puck";
          s.estimation_policy.voices = ["Kore", "Puck"];
        }),
      ),
    );

    expectResolved(outcome, { kind: "rejected" });
    expect(requestCount()).toBe(0);
  });

  it("CP-41 refuses another model without sending", async () => {
    const provider = adapter();

    const outcome = await settleNow(
      provider(snapG((s) => (s.model = "gemini-2.5-flash-preview-tts"))),
    );

    expectResolved(outcome, { kind: "rejected" });
    expect(requestCount()).toBe(0);
  });

  it("CP-43 refuses text and style together over max_input_bytes without sending", async () => {
    const provider = adapter();

    const outcome = await settleNow(
      provider(
        snapG((s) => {
          s.estimation_policy.max_input_bytes = 20;
          s.input.style = "Warm.";
        }),
      ),
    );

    expectResolved(outcome, { kind: "rejected" });
    expect(requestCount()).toBe(0);
  });
});

describe("Call the provider: the mock", () => {
  it("CP-49 answers with its estimate", async () => {
    const outcome = await settleNow(mockProvider(snapM()));

    expectResolved(outcome, {
      kind: "confirmed",
      actualMicroUsd: "1200",
      usage: { input_units: "16", output_ms: "2000" },
    });
    if (outcome.kind === "resolved") {
      const v = outcome.value as Record<string, any>;
      expect("wav" in v).toBe(false);
      expect("output_tokens" in v.usage).toBe(false);
    }
  });
});

describe("Call the provider: the record", () => {
  it("CP-51 sends a confirmed answer to the record with cost and usage", async () => {
    setQueueEnv(ENV_P);
    const w = createQueueWorld();

    const outcome = await settleNow(makeRun(w)(mainEvent(), {}));

    expectValues(first(w, isRecord), [
      J1,
      A1,
      T1,
      "confirmed",
      "499",
      { ...USAGE_G },
      15,
    ]);
    const kinds = logKinds(w);
    expect(kinds.indexOf("record")).toBeGreaterThan(kinds.indexOf("provider"));
    expect(kinds.indexOf("provider")).toBeGreaterThan(-1);
    expect(kinds.indexOf("output claim")).toBeGreaterThan(
      kinds.indexOf("record"),
    );
    expectResolved(outcome, { status: "recorded" });
  });

  it("CP-52 records an answer that does not fit the outcome schema as unknown", async () => {
    setQueueEnv(ENV_P);
    const w = createQueueWorld();
    w.providerResult = () =>
      Promise.resolve({
        kind: "confirmed",
        actualMicroUsd: "-1",
        usage: { ...USAGE_G },
      });

    const outcome = await settleNow(makeRun(w)(mainEvent(), {}));

    expectValues(first(w, isRecord), [J1, A1, T1, "unknown", null, null, 15]);
    expect(first(w, isOutputClaim)).toBeUndefined();
    expect(w.fs.unused()).toBe(true);
    expectResolved(outcome, { status: "recorded" });
  });

  it("CP-54 sends the reconciliation minutes to the record", async () => {
    setQueueEnv({ ...ENV_P, TTS_RECONCILIATION_MINUTES: "60" });
    const w = createQueueWorld();

    await settleNow(makeRun(w)(mainEvent(), {}));

    expectValues(first(w, isRecord), [
      J1,
      A1,
      T1,
      "confirmed",
      "499",
      { ...USAGE_G },
      60,
    ]);
  });

  it("CP-55 a stale record writes nothing and nothing follows", async () => {
    setQueueEnv(ENV_P);
    const w = createQueueWorld();
    w.fp.respond(isRecord, [{ disposition: "stale" }]);

    const outcome = await settleNow(makeRun(w)(mainEvent(), {}));

    expectResolved(outcome, { status: "stale" });
    expect(first(w, isOutputClaim)).toBeUndefined();
    expect(first(w, isSettle)).toBeUndefined();
    expect(w.fs.unused()).toBe(true);
    expect(w.console.totalCalls()).toBe(0);
  });

  it("CP-56 a raised record fails the run without a second provider call", async () => {
    setQueueEnv(ENV_P);
    const w = createQueueWorld();
    w.fp.respond(isRecord, new Error("invalid Gemini expense evidence"));

    const outcome = await settleNow(makeRun(w)(mainEvent(), {}));

    expectRejected(outcome, "Deployed generation failed");
    expect(w.fakeGemini).toHaveBeenCalledTimes(1);
    expect(first(w, isOutputClaim)).toBeUndefined();
  });

  it("CP-58 records confirmed with no audio and stores nothing", async () => {
    setQueueEnv(ENV_P);
    const w = createQueueWorld();
    const usage0 = { input_units: "8", output_tokens: "55", output_ms: "0" };
    w.providerResult = () =>
      Promise.resolve({
        kind: "confirmed",
        actualMicroUsd: "499",
        usage: { ...usage0 },
      });

    const outcome = await settleNow(makeRun(w)(mainEvent(), {}));

    expectValues(first(w, isRecord), [
      J1,
      A1,
      T1,
      "confirmed",
      "499",
      usage0,
      15,
    ]);
    expect(first(w, isOutputClaim)).toBeUndefined();
    expect(w.fs.unused()).toBe(true);
    expectResolved(outcome, { status: "recorded" });
  });
});

describe("Call the provider: the choice", () => {
  it("CP-60 dev preview: the selected job gets the Gemini adapter", async () => {
    setQueueEnv(ENV_P);
    const read = makeRead();

    const chosen = await settleNow(previewGemini(J1, read as never));

    expectResolved(chosen);
    const provider = (chosen as { value: unknown }).value;
    expect(typeof provider).toBe("function");
    expect(askedFor(read, "config/live-generation-enabled")).toBe(true);
    expect(askedFor(read, "config/gemini-preview-job")).toBe(true);
    expect(askedFor(read, "secrets/gemini-api-key")).toBe(true);
    await settleNow((provider as Provider)(snapG()));
    expect(requestCount()).toBe(1);
    expect(view().headers["x-goog-api-key"]).toBe(KEY);
  });

  it("CP-61 dev preview: spending switched off gives no provider", async () => {
    setQueueEnv(ENV_P);
    const read = makeRead({ live: "false" });

    const chosen = await settleNow(previewGemini(J1, read as never));

    expectResolved(chosen);
    expect((chosen as { value: unknown }).value).toBeUndefined();
    expect(askedFor(read, "secrets/gemini-api-key")).toBe(false);
  });

  it("CP-62 dev preview: a different selected job gives no provider", async () => {
    setQueueEnv(ENV_P);
    const read = makeRead({
      job: '{"job_id":"50000000-0000-4000-8000-000000000102","max_exposure_micro_usd":"200000"}',
    });

    const chosen = await settleNow(previewGemini(J1, read as never));

    expectResolved(chosen);
    expect((chosen as { value: unknown }).value).toBeUndefined();
    expect(askedFor(read, "secrets/gemini-api-key")).toBe(false);
  });

  it("CP-64 dev preview: a blank key rejects with Gemini credential unavailable", async () => {
    setQueueEnv(ENV_P);
    const read = makeRead({ key: "" });

    const chosen = await settleNow(previewGemini(J1, read as never));

    expectRejected(chosen, "Gemini credential unavailable");
  });

  it("CP-67 local: the job named for one delivery calls Gemini", async () => {
    setQueueEnv(LW_GEMINI);
    const w = createQueueWorld();

    const outcome = await settleNow(makeDefaultRun(w)(mainEvent(), {}));

    expect(requestCount()).toBe(1);
    expect(view().headers["x-goog-api-key"]).toBe(KEY);
    expectValues(first(w, isRecord), [
      J1,
      A1,
      T1,
      "confirmed",
      "499",
      { ...USAGE_G },
      15,
    ]);
    expectResolved(outcome, { status: "recorded" });
  });

  it("CP-68 local: another job named answers provider_disabled", async () => {
    setQueueEnv({ ...LW_GEMINI, LOCAL_GEMINI_JOB_ID: J2 });
    const w = createQueueWorld();

    const outcome = await settleNow(makeDefaultRun(w)(mainEvent(), {}));

    expectResolved(outcome, { status: "provider_disabled" });
    expect(statementKinds(w)).toEqual(["lookup"]);
    expect(requestCount()).toBe(0);
  });

  it("CP-70 local: the ceiling setting reaches the exposure check", async () => {
    setQueueEnv({ ...LW_GEMINI, LOCAL_GEMINI_MAX_MICRO_USD: "151551" });
    const w = createQueueWorld();

    const outcome = await settleNow(makeDefaultRun(w)(mainEvent(), {}));

    expect(indexOf(w, isBegin)).toBeGreaterThan(-1);
    expect(requestCount()).toBe(0);
    expectValues(first(w, isRecord), [J1, A1, T1, "rejected", null, null, 15]);
    expectResolved(outcome, { status: "recorded" });
  });

  it("CP-71 never puts the key, the text or the audio in a log or an error", async () => {
    const secrets = [KEY, TEXT, WAV_G.toString("base64")];
    const texts: string[] = [];
    const errText = (o: Settled) =>
      o.kind === "rejected"
        ? o.error instanceof Error
          ? `${o.error.message}\n${o.error.stack ?? ""}`
          : String(o.error)
        : "";

    // Run 1: CP-67.
    setQueueEnv(LW_GEMINI);
    const w1 = createQueueWorld();
    const o1 = await settleNow(makeDefaultRun(w1)(mainEvent(), {}));
    texts.push(w1.console.allText(), errText(o1));

    // Run 2: CP-67 with the transport answering 401.
    transport.reset();
    transport.script = answer(401, '{"error":{}}');
    const w2 = createQueueWorld();
    const o2 = await settleNow(makeDefaultRun(w2)(mainEvent(), {}));
    texts.push(w2.console.allText(), errText(o2));

    // Run 3: CP-67 with the transport never answering.
    transport.reset();
    transport.script = { kind: "never" };
    const w3 = createQueueWorld();
    const state = track(makeDefaultRun(w3)(mainEvent(), {}));
    await vi.advanceTimersByTimeAsync(20_000);
    for (let i = 0; i < 20 && state().kind === "pending"; i++)
      await vi.advanceTimersByTimeAsync(0);
    texts.push(w3.console.allText(), errText(state()));

    const all = texts.join("\n");
    for (const s of secrets)
      expect(all.includes(s), `leaked ${s.slice(0, 20)}`).toBe(false);
    expect(o1.kind).not.toBe("pending");
    expect(o2.kind).not.toBe("pending");
    expect(state().kind).not.toBe("pending");
  });
});
