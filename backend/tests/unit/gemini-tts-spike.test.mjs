import { createServer, request } from "node:http";
import { expect, it } from "vitest";
import { submitSpike } from "../../scripts/gemini-tts-spike.mjs";

async function withServer(handle, verify) {
  const server = createServer(handle);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address();
  try {
    const send = (_url, options, callback) =>
      request(
        `http://127.0.0.1:${port}/v1beta/interactions`,
        options,
        callback,
      );
    await verify(send);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

it("submits one private unary request and returns the unchanged WAV with safe evidence", async () => {
  let submissions = 0;
  const wav = Buffer.from(
    "524946462600000057415645666d74201000000001000100c05d000080bb0000020010006461746102000000ff00",
    "hex",
  );
  let received;
  await withServer(
    async (req, res) => {
      submissions += 1;
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      received = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      res.end(
        JSON.stringify({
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
          usage: {
            total_input_tokens: 7,
            total_output_tokens: 1,
            private: "omitted",
          },
        }),
      );
    },
    async (send) => {
      const result = await submitSpike({ apiKey: "local-fixture", send });
      expect(result.wav).toEqual(wav);
      expect(result.evidence.usage).toEqual({
        total_input_tokens: 7,
        total_output_tokens: 1,
      });
    },
  );
  expect(received).toMatchObject({
    model: "gemini-3.8-flash-tts",
    store: false,
    stream: false,
    generation_config: {
      max_output_tokens: 250,
      speech_config: [{ voice: "Kore" }],
    },
  });
  expect(submissions).toBe(1);
});

it.each([302, 429])("does not submit again after HTTP %i", async (status) => {
  let submissions = 0;
  await withServer(
    (_req, res) => {
      submissions += 1;
      res.writeHead(status, { Location: "/retry" });
      res.end();
    },
    async (send) => {
      await expect(
        submitSpike({ apiKey: "local-fixture", send }),
      ).rejects.toThrow(`HTTP ${status}`);
    },
  );
  expect(submissions).toBe(1);
});

it("aborts a response that stalls and never submits again", async () => {
  let submissions = 0;
  await withServer(
    (_req, res) => {
      submissions += 1;
      res.writeHead(200);
      res.write("{");
    },
    async (send) => {
      await expect(
        submitSpike({ apiKey: "local-fixture", timeoutMs: 250, send }),
      ).rejects.toThrow(/aborted/i);
    },
  );
  expect(submissions).toBe(1);
});

it("bounds the response body and stops after one submission", async () => {
  let submissions = 0;
  await withServer(
    (_req, res) => {
      submissions += 1;
      res.end(Buffer.alloc(1024 * 1024 + 1));
    },
    async (send) => {
      await expect(
        submitSpike({ apiKey: "local-fixture", send }),
      ).rejects.toThrow(/exceeded/);
    },
  );
  expect(submissions).toBe(1);
});
