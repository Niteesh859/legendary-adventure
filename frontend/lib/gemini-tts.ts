// Gemini 3.8 Flash TTS in local mode. The backend has no GET /v1/catalog or voice library yet, so lib/backend.ts
// answers those two routes with the fixed values below. Each number is the backend's own rule:
//   price      500 credits per minute of measured output (docs/BILLING_PROTOCOL.md section 1; the
//              pricing rule backend/tests/phase3/dialogue-admission.test.ts seeds: PER_OUTPUT_MINUTE, 500)
//   turns      24 (backend/src/modules/jobs/dialogue.ts dialogueDefaults.maxTurns)
//   speakers   every speaker needs a turn of its own, so at most one per turn (pricing/dialogue-estimate.ts)
//   text       8,000 characters per turn, 500 per style (jobs/dialogue.ts dialogueRequest)
//   body       16 KiB per request (backend/local/gateway.mjs, express.json limit in backend/src/app.ts)
// Speech length (218 tokens per speaker, 981 in all) is counted by the server; it answers MODEL_INPUT_LIMIT.
// Pure module with no imports, so `pnpm test` can load it directly.

export const GEMINI_TTS_MODEL = "gemini-3.8-flash-tts";

/** Gemini's 30 prebuilt voices, with Google's one-word description, in the order and official casing of the list the
 *  local backend accepts (backend/scripts/local-dialogue-pricing.ts geminiVoices). The backend compares voice ids
 *  case-sensitively. */
export const GEMINI_VOICES: readonly { id: string; persona: string }[] = [
  { id: "Zephyr", persona: "Bright" },
  { id: "Puck", persona: "Upbeat" },
  { id: "Charon", persona: "Informative" },
  { id: "Kore", persona: "Firm" },
  { id: "Fenrir", persona: "Excitable" },
  { id: "Leda", persona: "Youthful" },
  { id: "Orus", persona: "Firm" },
  { id: "Aoede", persona: "Breezy" },
  { id: "Callirrhoe", persona: "Easy-going" },
  { id: "Autonoe", persona: "Bright" },
  { id: "Enceladus", persona: "Breathy" },
  { id: "Iapetus", persona: "Clear" },
  { id: "Umbriel", persona: "Easy-going" },
  { id: "Algieba", persona: "Smooth" },
  { id: "Despina", persona: "Smooth" },
  { id: "Erinome", persona: "Clear" },
  { id: "Algenib", persona: "Gravelly" },
  { id: "Rasalgethi", persona: "Informative" },
  { id: "Laomedeia", persona: "Upbeat" },
  { id: "Achernar", persona: "Soft" },
  { id: "Alnilam", persona: "Firm" },
  { id: "Schedar", persona: "Even" },
  { id: "Gacrux", persona: "Mature" },
  { id: "Pulcherrima", persona: "Forward" },
  { id: "Achird", persona: "Friendly" },
  { id: "Zubenelgenubi", persona: "Casual" },
  { id: "Vindemiatrix", persona: "Gentle" },
  { id: "Sadachbia", persona: "Lively" },
  { id: "Sadaltager", persona: "Knowledgeable" },
  { id: "Sulafat", persona: "Warm" },
];

/** The official spelling of a Gemini voice id ("kore" -> "Kore"). Any other id is returned unchanged. */
export function officialVoice(id: string): string {
  const lower = String(id).toLowerCase();
  return GEMINI_VOICES.find((v) => v.id.toLowerCase() === lower)?.id ?? id;
}

export const MAX_REQUEST_BYTES = 16 * 1024;

const MAX_TURN_CHARS = 8000;

export const DIALOGUE_LIMITS = {
  // A UTF-16 code unit is at least one UTF-8 byte, so a longer script can never fit in one request.
  max_chars: MAX_REQUEST_BYTES,
  max_turn_chars: MAX_TURN_CHARS,
  max_turns: 24,
  max_speakers: 24,
  max_style_chars: 500,
  max_request_bytes: MAX_REQUEST_BYTES,
};

/** GET /v1/catalog in local mode (v0 shape, as lib/mock.ts). */
export function localCatalog() {
  return {
    services: [
      {
        service: "tts",
        enabled: true,
        models: [
          {
            id: GEMINI_TTS_MODEL,
            label: "Gemini 3.8 Flash TTS",
            summary: "One voice or a dialogue of several speakers.",
            billing_unit: "minute",
            credits_per_unit: "500",
            limits: { ...DIALOGUE_LIMITS },
          },
        ],
      },
    ],
  };
}

/** GET /v1/catalog/voices in local mode. Gemini voices speak many languages ("mul"). */
export function localVoiceLibrary() {
  return {
    items: GEMINI_VOICES.map(({ id, persona }) => ({
      id,
      display_name: id,
      language_code: "mul",
      persona,
      collection: "classic",
    })),
  };
}

type V0Input = {
  speakers?: { name: string; voice_id?: string }[];
  turns?: { speaker: string; text: string; style?: string }[];
};

export type DialogueRequest = {
  schema_version: 2;
  service: "tts";
  model: "gemini-3.8-flash-tts";
  project_id?: string;
  input: {
    speakers: { id: string; voice_id: string }[];
    turns: { speaker: string; text: string; style?: string }[];
  };
};

/** The backend's v2 request for a v0 TTS request ({ speakers by name, turns }). Speaker names become ids
 *  speaker-1, speaker-2... in order of first use; blank turns and speakers without a turn are left out.
 *  Throws an Error with a message for the person when a speaker has no voice. */
export function dialogueRequest(body: {
  input?: V0Input;
  project_id?: string | null;
}): DialogueRequest {
  const input = body.input ?? {};
  const speakers = new Map<string, { id: string; voice_id: string }>();
  const turns = (input.turns ?? [])
    .filter((turn) => String(turn.text || "").trim())
    .map((turn) => {
      if (!speakers.has(turn.speaker)) {
        const voice = input.speakers?.find(
          ({ name }) => name === turn.speaker,
        )?.voice_id;
        if (!voice) throw new Error("Choose a voice for each speaker.");
        speakers.set(turn.speaker, {
          id: `speaker-${speakers.size + 1}`,
          voice_id: officialVoice(voice),
        });
      }
      return {
        speaker: speakers.get(turn.speaker)!.id,
        text: turn.text,
        ...(turn.style?.trim() ? { style: turn.style } : {}),
      };
    });
  if (!turns.length) throw new Error("Write something for the voice to say.");
  return {
    schema_version: 2,
    service: "tts",
    model: GEMINI_TTS_MODEL,
    input: { speakers: [...speakers.values()], turns },
    ...(body.project_id ? { project_id: body.project_id } : {}),
  };
}

/** Bytes of a JSON request body, as the gateway counts them. */
export const jsonBytes = (body: unknown) =>
  new TextEncoder().encode(JSON.stringify(body)).byteLength;

// The largest max_authorized_credits a job can carry (a PostgreSQL bigint has 19 digits).
const LONGEST_CREDITS = "9".repeat(19);

/** True when the job request for this v0 body would be over the backend's request size limit. The job request is
 *  the larger of the two (the estimate has no max_authorized_credits), so it decides for both. Throws like
 *  dialogueRequest when the body cannot be sent at all. */
export function dialogueTooLarge(
  body: { input?: V0Input; project_id?: string | null },
  maxBytes = MAX_REQUEST_BYTES,
): boolean {
  return (
    jsonBytes({
      ...dialogueRequest(body),
      max_authorized_credits: LONGEST_CREDITS,
    }) > maxBytes
  );
}
