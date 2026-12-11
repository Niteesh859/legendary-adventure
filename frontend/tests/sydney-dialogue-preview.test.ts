import assert from "node:assert/strict";
import test from "node:test";

process.env.NEXT_PUBLIC_AUTH_MODE = "cognito";
process.env.NEXT_PUBLIC_DEV_DIALOGUE_PREVIEW = "true";
process.env.NEXT_PUBLIC_API_URL =
  "https://80n3ucnmg9.execute-api.ap-southeast-2.amazonaws.com";
process.env.NEXT_PUBLIC_DEV_PREVIEW_ORIGIN = "https://dev.example.com";

const { devDialoguePreview } = await import("../lib/config");
const { handle } = await import("../lib/backend");
const { estimateInput, newBlock } = await import("../components/speak/script");

test("the designated Sydney browser sends v2 with ordered turns and other origins stay gated", async (t) => {
  const browser = { protocol: "https:", origin: "https://dev.example.com" };
  Object.defineProperty(globalThis, "location", {
    value: browser,
    configurable: true,
  });
  t.after(() => Reflect.deleteProperty(globalThis, "location"));

  const model = "gemini-3.8-flash-tts";
  const script = {
    model,
    speakers: [
      { name: "Maya", voice: "Kore" },
      { name: "Leo", voice: "Puck" },
    ],
    blocks: [newBlock("Maya", "First."), newBlock("Leo", "Second.")],
  };
  const sent: unknown[] = [];
  const estimate = (body: unknown) =>
    handle({
      method: "POST",
      path: "/v1/orgs/20000000-0000-4000-8000-000000000001/estimates",
      headers: { Authorization: "Bearer fixture" },
      body,
      fetchRaw: async (_path, request) => {
        sent.push(request.body);
        return {
          status: 200,
          data: { estimated_credits: "12", max_credits: "12" },
        };
      },
    });

  assert.equal(devDialoguePreview(), true);
  const request = estimateInput(script, model);
  assert.equal((await estimate(request)).status, 200);
  assert.deepEqual(sent, [
    {
      schema_version: 2,
      service: "tts",
      model,
      input: {
        speakers: [
          { id: "speaker-1", voice_id: "Kore" },
          { id: "speaker-2", voice_id: "Puck" },
        ],
        turns: [
          { speaker: "speaker-1", text: "First." },
          { speaker: "speaker-2", text: "Second." },
        ],
      },
    },
  ]);

  browser.origin = "https://unrelated.example.com";
  assert.equal(devDialoguePreview(), false);
  assert.equal((await estimate(request)).status, 501);
  assert.equal(sent.length, 1);
});
