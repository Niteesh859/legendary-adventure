import assert from "node:assert/strict";
import test from "node:test";
import {
  DIALOGUE_LIMITS,
  GEMINI_TTS_MODEL,
  GEMINI_VOICES,
  MAX_REQUEST_BYTES,
  dialogueRequest,
  dialogueTooLarge,
  jsonBytes,
  localCatalog,
  localVoiceLibrary,
  officialVoice,
} from "../lib/gemini-tts";

const two = {
  speakers: [
    { name: "Maya", voice_id: "Kore" },
    { name: "Leo", voice_id: "Puck" },
  ],
  turns: [
    { speaker: "Maya", text: "Did you hear that?", style: "" },
    { speaker: "Leo", text: "Hear what?", style: "Dry and sarcastic" },
    { speaker: "Maya", text: "Exactly.", style: "  " },
  ],
};

test("GEMINI_VOICES are unique official names in Google's casing", () => {
  const ids = GEMINI_VOICES.map((v) => v.id);
  assert.equal(new Set(ids.map((id) => id.toLowerCase())).size, ids.length);
  for (const name of [
    "Kore",
    "Puck",
    "Charon",
    "Fenrir",
    "Aoede",
    "Leda",
    "Orus",
    "Zephyr",
  ])
    assert.ok(ids.includes(name), name);
  for (const id of ids) assert.match(id, /^[A-Z][a-z]+$/);
  assert.equal(ids.length, 30);
  for (const v of GEMINI_VOICES) assert.ok(v.persona, v.id);
});

test("officialVoice maps any casing to the official name and leaves other ids alone", () => {
  assert.equal(officialVoice("kore"), "Kore");
  assert.equal(officialVoice("KORE"), "Kore");
  assert.equal(officialVoice("Kore"), "Kore");
  assert.equal(officialVoice("vindemiatrix"), "Vindemiatrix");
  assert.equal(officialVoice("voice-123"), "voice-123");
  assert.equal(officialVoice(""), "");
});

test("DIALOGUE_LIMITS follow the backend's v2 rules", () => {
  assert.deepEqual(DIALOGUE_LIMITS, {
    max_chars: 16384,
    max_turn_chars: 8000,
    max_turns: 12,
    max_speakers: 12,
    max_style_chars: 500,
    max_request_bytes: 16384,
  });
  assert.equal(MAX_REQUEST_BYTES, 16 * 1024);
});

test("localCatalog offers Gemini 3.8 Flash TTS at 500 credits per minute", () => {
  const catalog = localCatalog();
  assert.equal(catalog.services.length, 1);
  const [tts] = catalog.services;
  assert.equal(tts.service, "tts");
  assert.equal(tts.enabled, true);
  assert.equal(tts.models.length, 1);
  const [model] = tts.models;
  assert.equal(model.id, GEMINI_TTS_MODEL);
  assert.equal(model.id, "gemini-3.8-flash-tts");
  assert.equal(model.billing_unit, "minute");
  assert.equal(model.credits_per_unit, "500");
  assert.deepEqual(model.limits, DIALOGUE_LIMITS);
  model.limits.max_turns = 1; // each call returns its own copy
  assert.equal(localCatalog().services[0].models[0].limits.max_turns, 12);
});

test("localVoiceLibrary lists every Gemini voice as a classic multilingual voice", () => {
  const { items } = localVoiceLibrary();
  assert.deepEqual(
    items.map((v) => v.id),
    GEMINI_VOICES.map((v) => v.id),
  );
  for (const v of items) {
    assert.equal(v.display_name, v.id);
    assert.equal(v.language_code, "mul");
    assert.equal(v.collection, "classic");
    assert.ok(v.persona);
  }
});

test("dialogueRequest maps speaker names to ids in order of first use", () => {
  assert.deepEqual(
    dialogueRequest({
      input: two,
      project_id: "30000000-0000-4000-8000-000000000001",
    }),
    {
      schema_version: 2,
      service: "tts",
      model: "gemini-3.8-flash-tts",
      project_id: "30000000-0000-4000-8000-000000000001",
      input: {
        speakers: [
          { id: "speaker-1", voice_id: "Kore" },
          { id: "speaker-2", voice_id: "Puck" },
        ],
        turns: [
          { speaker: "speaker-1", text: "Did you hear that?" },
          {
            speaker: "speaker-2",
            text: "Hear what?",
            style: "Dry and sarcastic",
          },
          { speaker: "speaker-1", text: "Exactly." },
        ],
      },
    },
  );
});

test("dialogueRequest drops blank turns and unused speakers, and fixes voice casing", () => {
  const request = dialogueRequest({
    input: {
      speakers: [
        { name: "A", voice_id: "kore" },
        { name: "B", voice_id: "puck" },
        { name: "C", voice_id: "Leda" },
      ],
      turns: [
        { speaker: "B", text: "   " },
        { speaker: "C", text: "Hello." },
      ],
    },
    project_id: null,
  });
  assert.equal("project_id" in request, false);
  assert.deepEqual(request.input, {
    speakers: [{ id: "speaker-1", voice_id: "Leda" }],
    turns: [{ speaker: "speaker-1", text: "Hello." }],
  });
  assert.equal(
    dialogueRequest({
      input: {
        speakers: [{ name: "A", voice_id: "kore" }],
        turns: [{ speaker: "A", text: "Hi" }],
      },
    }).input.speakers[0].voice_id,
    "Kore",
  );
});

test("dialogueRequest rejects a speaker without a voice and an empty script", () => {
  assert.throws(
    () =>
      dialogueRequest({
        input: { speakers: [], turns: [{ speaker: "A", text: "Hi" }] },
      }),
    { message: "Choose a voice for each speaker." },
  );
  assert.throws(
    () =>
      dialogueRequest({
        input: { speakers: [{ name: "A", voice_id: "Kore" }], turns: [] },
      }),
    { message: "Write something for the voice to say." },
  );
  assert.throws(() => dialogueRequest({}), {
    message: "Write something for the voice to say.",
  });
});

test("jsonBytes counts UTF-8 bytes of the JSON body", () => {
  assert.equal(jsonBytes({ a: "b" }), 9);
  assert.equal(jsonBytes("é"), 4); // two quotes + two bytes
  assert.equal(jsonBytes("😀"), 6);
  assert.equal(jsonBytes("\n"), 4); // escaped as \n
});

test("dialogueTooLarge is false up to the byte limit of the job request and true one byte over", () => {
  const body = (text: string) => ({
    input: {
      speakers: [{ name: "A", voice_id: "Kore" }],
      turns: [{ speaker: "A", text }],
    },
  });
  // Bytes of the job request with a one-letter turn; each further ASCII letter adds one byte.
  const base = jsonBytes({
    ...dialogueRequest(body("x")),
    max_authorized_credits: "9".repeat(19),
  });
  const fit = "x".repeat(MAX_REQUEST_BYTES - base + 1);
  assert.equal(
    jsonBytes({
      ...dialogueRequest(body(fit)),
      max_authorized_credits: "9".repeat(19),
    }),
    MAX_REQUEST_BYTES,
  );
  assert.equal(dialogueTooLarge(body(fit)), false);
  assert.equal(dialogueTooLarge(body(`${fit}x`)), true);
  assert.equal(dialogueTooLarge(body(`${fit}x`), MAX_REQUEST_BYTES + 1), false);
  assert.equal(dialogueTooLarge(body("Hi")), false);
});

test("dialogueTooLarge throws like dialogueRequest when a voice is missing", () => {
  assert.throws(
    () =>
      dialogueTooLarge({
        input: { speakers: [], turns: [{ speaker: "A", text: "Hi" }] },
      }),
    { message: "Choose a voice for each speaker." },
  );
});
