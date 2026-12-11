// Checks that mock and Cognito modes behave as before local mode got the catalog and dialogue. The mode is read
// once when lib/config.ts loads, so each mode has its own test file (its own process): mock-mode.test.ts and
// cognito-mode.test.ts set NEXT_PUBLIC_AUTH_MODE and then call this.
import assert from "node:assert/strict";
import test from "node:test";

export async function checkMode(mode: "mock" | "cognito") {
  const { SUPPORTS, MOCK, READ_ONLY } = await import("../lib/config");
  const { handle } = await import("../lib/backend");
  const script = await import("../components/speak/script");
  const MODEL = "gemini-3.8-flash-tts";
  const s = {
    model: MODEL,
    speakers: [{ name: "A", voice: "kore" }],
    blocks: [script.newBlock("A", "Hello")],
  };

  test("estimateInput sends no schema_version and keeps the voice as saved", () => {
    const request = script.estimateInput(s, MODEL);
    assert.equal(request && "schema_version" in request, false);
    assert.equal(request?.input.speakers[0].voice_id, "kore");
  });

  test("scriptProblem only checks the total length, with the same message", () => {
    const limits = {
      max_chars: 10,
      max_turns: 200,
      max_speakers: 4,
      max_style_chars: 300,
    };
    assert.equal(
      script.scriptProblem(s, limits, script.estimateInput(s, MODEL)),
      null,
    );
    const long = { ...s, blocks: [script.newBlock("A", "x".repeat(11))] };
    assert.equal(
      script.scriptProblem(long, limits, script.estimateInput(long, MODEL)),
      "11 / 10 characters. Shorten the script.",
    );
  });

  test("fallback voices are the lowercase mock ids", () => {
    assert.deepEqual(script.FALLBACK_VOICES, [
      "kore",
      "puck",
      "charon",
      "aoede",
    ]);
    assert.deepEqual(script.defaultSpeakers(), [
      { name: "Speaker 1", voice: "kore" },
    ]);
    assert.equal(script.fallbackVoice(3), "aoede");
  });

  if (mode === "mock") {
    test("mock supports every feature, as before", () => {
      assert.equal(MOCK, true);
      for (const [key, value] of Object.entries(SUPPORTS))
        assert.equal(value, true, key);
    });
  } else {
    test("cognito supports none of the missing routes, as before", () => {
      assert.equal(READ_ONLY, true);
      for (const [key, value] of Object.entries(SUPPORTS))
        assert.equal(value, false, key);
    });

    const call = async (method: string, path: string, body?: any) => {
      const sent: any[] = [];
      const res = await handle({
        method,
        path,
        headers: {},
        body,
        fetchRaw: async (p, opts) => {
          sent.push({ path: p, ...opts });
          return { status: 200, data: { estimated_credits: "1" } };
        },
      });
      return { res, sent };
    };

    test("the adapter still has no catalog or voice library", async () => {
      for (const path of ["/v1/catalog", "/v1/catalog/voices"]) {
        const { res, sent } = await call("GET", path);
        assert.equal(sent.length, 0);
        assert.equal(res.status, 501);
        assert.equal(res.data.error.code, "NOT_SUPPORTED");
      }
    });

    test("the adapter refuses v2 and sends v1 for the dev preview", async () => {
      const org = "/v1/orgs/20000000-0000-4000-8000-000000000001/estimates";
      const input = {
        speakers: [{ name: "A", voice_id: "Kore" }],
        turns: [{ speaker: "A", text: "Hi", style: "" }],
      };
      let { res, sent } = await call("POST", org, {
        schema_version: 2,
        service: "tts",
        model: MODEL,
        input,
      });
      assert.equal(sent.length, 0);
      assert.equal(res.data.error.code, "NOT_SUPPORTED");
      ({ res, sent } = await call("POST", org, {
        service: "tts",
        model: MODEL,
        input,
      }));
      assert.deepEqual(sent[0].body, {
        service: "tts",
        model: MODEL,
        input: { text: "Hi", voice_id: "Kore" },
      });
    });
  }
}
