import { EventEmitter } from "node:events";
import { createServer, request as localRequest } from "node:http";
import type { request } from "node:https";
import { Readable } from "node:stream";
import { expect, test, vi } from "vitest";
import { geminiTts } from "../../src/integrations/gemini/tts.js";

const native = Buffer.from(
  "524946463200000057415645666d74201000000001000100c05d000080bb0000020010006461746102000000ff00433250410300000001020300",
  "hex",
);
const selection = {
  provider: "gemini",
  model: "gemini-3.8-flash-tts",
  input: { text: "Fixture", voice_id: "Kore", style: "Quietly" },
  estimation_policy: {
    voices: ["Kore"],
    max_input_bytes: 256,
    max_output_ms: 12_000,
    gemini: {
      input_micro_usd_per_million: "500000",
      output_micro_usd_per_million: "9000000",
      valid_until: "2100-01-01T00:00:00Z",
      max_output_tokens: 250,
    },
  },
};
const response = (data: string) => ({
  status: "completed",
  steps: [
    {
      type: "model_output",
      content: [{ type: "audio", mime_type: "audio/wav", data }],
    },
  ],
  usage: {
    total_input_tokens: 7,
    total_output_tokens: 48,
    total_thought_tokens: 0,
  },
});

function fixture(body: unknown, status = 200) {
  const posted = vi.fn();
  const send = vi.fn((_url, _options, onResponse) => {
    const req = new EventEmitter();
    return Object.assign(req, {
      end(payload: Buffer) {
        posted(JSON.parse(payload.toString()));
        onResponse(
          Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), {
            statusCode: status,
          }),
        );
      },
    });
  });
  return { send: send as unknown as typeof request, posted };
}

test("submits the validated voice and preserves the native WAV including C2PA", async () => {
  const { send, posted } = fixture(response(native.toString("base64")));
  await expect(geminiTts("fixture", send, 160000n)(selection)).resolves.toEqual(
    {
      kind: "confirmed",
      actualMicroUsd: "436",
      usage: { input_units: "7", output_tokens: "48", output_ms: "1" },
      wav: native,
    },
  );
  expect(posted).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      store: false,
      stream: false,
      generation_config: {
        speech_config: [{ voice: "Kore" }],
        max_output_tokens: 250,
      },
    }),
  );
});

test("keeps metering for malformed WAV and treats missing usage and throttling as unknown", async () => {
  const bad = fixture(response("YmFk"));
  await expect(
    geminiTts("fixture", bad.send)(selection),
  ).resolves.toMatchObject({
    kind: "confirmed",
    actualMicroUsd: "436",
    usage: { output_ms: "0" },
  });
  const missing = fixture({
    ...response(native.toString("base64")),
    usage: undefined,
  });
  await expect(geminiTts("fixture", missing.send)(selection)).resolves.toEqual({
    kind: "unknown",
  });
  const throttle = fixture({}, 429);
  await expect(geminiTts("fixture", throttle.send)(selection)).resolves.toEqual(
    { kind: "throttled" },
  );
  expect(throttle.posted).toHaveBeenCalledTimes(1);
});

test("does not submit over the approved exposure or after a rate card expires", async () => {
  const { send, posted } = fixture(response(native.toString("base64")));
  await expect(geminiTts("fixture", send, 50_000n)(selection)).resolves.toEqual(
    { kind: "rejected" },
  );
  const expired = structuredClone(selection);
  expired.estimation_policy.gemini.valid_until = "2026-01-01T00:00:00Z";
  await expect(geminiTts("fixture", send)(expired)).resolves.toEqual({
    kind: "rejected",
  });
  expect(posted).not.toHaveBeenCalled();
});

test.each(["timeout", "oversize"] as const)(
  "production transport stops after one %s response",
  async (mode) => {
    let calls = 0;
    const server = createServer((_request, res) => {
      calls++;
      res.writeHead(200);
      if (mode === "timeout") res.write("{");
      else res.end(Buffer.alloc(9 * 1024 * 1024));
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Missing test listener");
    const send = ((_url: string, options: object, onResponse: () => void) =>
      localRequest(
        `http://127.0.0.1:${address.port}`,
        options,
        onResponse,
      )) as typeof request;
    try {
      await expect(
        geminiTts(
          "fixture",
          send,
          undefined,
          mode === "timeout" ? 150 : 2_000,
        )(selection),
      ).rejects.toThrow(
        mode === "timeout" ? /abort/i : "Gemini response exceeded bound",
      );
      expect(calls).toBe(1);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  },
);
