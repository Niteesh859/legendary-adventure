import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { request } from "node:https";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const endpoint =
  "https://generativelanguage.googleapis.com/v1beta/interactions";
const model = "gemini-3.8-flash-tts";
const voice = "Kore";
const maxResponseBytes = 1024 * 1024;

class SpikeError extends Error {}

export async function submitSpike({
  apiKey,
  timeoutMs = 20_000,
  send = request,
}) {
  const payload = Buffer.from(
    JSON.stringify({
      model,
      input: [
        {
          type: "user_input",
          content: [{ type: "text", text: "The sound check is complete." }],
        },
      ],
      response_format: { type: "audio", mime_type: "audio/wav" },
      generation_config: { speech_config: [{ voice }], max_output_tokens: 250 },
      store: false,
      stream: false,
    }),
  );
  const started = performance.now();
  const result = await new Promise((resolve, reject) => {
    const req = send(
      endpoint,
      {
        method: "POST",
        agent: false,
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          "x-goog-api-key": apiKey,
          "content-type": "application/json",
          "content-length": payload.length,
        },
      },
      async (response) => {
        try {
          if (response.statusCode !== 200) {
            throw new SpikeError(`Gemini returned HTTP ${response.statusCode}`);
          }
          let length = 0;
          const chunks = [];
          for await (const chunk of response) {
            length += chunk.length;
            if (length > maxResponseBytes)
              throw new SpikeError("Gemini response exceeded 1 MiB");
            chunks.push(chunk);
          }
          resolve(JSON.parse(Buffer.concat(chunks, length).toString("utf8")));
        } catch (error) {
          response.destroy();
          reject(error);
        }
      },
    );
    req.once("error", reject);
    req.end(payload);
  });
  const elapsedMs = Math.round(performance.now() - started);
  const audio = result.steps
    ?.filter((step) => step.type === "model_output")
    .flatMap((step) => step.content)
    .filter((part) => part?.type === "audio");
  if (
    result.status !== "completed" ||
    audio?.length !== 1 ||
    audio[0].mime_type !== "audio/wav" ||
    typeof audio[0].data !== "string"
  ) {
    throw new SpikeError("Gemini did not return one completed WAV");
  }
  const wav = Buffer.from(audio[0].data, "base64");
  if (
    wav.toString("base64") !== audio[0].data ||
    wav.length < 44 ||
    wav.toString("ascii", 0, 4) !== "RIFF" ||
    wav.toString("ascii", 8, 12) !== "WAVE" ||
    wav.readUInt32LE(4) !== wav.length - 8
  ) {
    throw new SpikeError("Gemini returned an invalid RIFF envelope");
  }
  const usage = {};
  for (const field of [
    "total_input_tokens",
    "total_output_tokens",
    "total_thought_tokens",
    "total_tokens",
  ]) {
    const count = result.usage?.[field];
    if (Number.isSafeInteger(count) && count >= 0) usage[field] = count;
  }
  return {
    wav,
    evidence: {
      model,
      voice,
      elapsedMs,
      httpStatus: 200,
      status: "completed",
      bytes: wav.length,
      sha256: createHash("sha256").update(wav).digest("hex"),
      usage,
    },
  };
}

async function main() {
  const [mode, output, ...rest] = process.argv.slice(2);
  const apiKey = process.env.GEMINI_API_KEY;
  if (mode !== "--live" || !output || rest.length || !apiKey) {
    throw new SpikeError(
      "Set GEMINI_API_KEY and pass --live followed by a private WAV output path",
    );
  }
  // Reserve the destination before sending so an existing file cannot waste a call.
  await writeFile(output, "", { flag: "wx", mode: 0o600 });
  const { wav, evidence } = await submitSpike({ apiKey });
  await writeFile(output, wav);
  console.log(JSON.stringify(evidence));
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  main().catch((error) => {
    if (error instanceof SpikeError) console.error(error.message);
    else if (error?.name === "AbortError")
      console.error("Gemini request timed out");
    console.error(
      "Gemini spike failed. Check the output path and provider dashboard before authorizing another attempt.",
    );
    process.exitCode = 1;
  });
}
