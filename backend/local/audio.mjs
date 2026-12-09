import { execFileSync } from "node:child_process";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";

export function generateMockAudio() {
  return readFileSync(new URL("./tone.wav", import.meta.url));
}
export function checkEncoding() {
  const dir = mkdtempSync(join(tmpdir(), "film-local-"));
  try {
    const file = join(dir, "playback.mp3");
    execFileSync(
      "ffmpeg",
      [
        "-v",
        "error",
        "-f",
        "wav",
        "-i",
        "pipe:0",
        "-c:a",
        "libmp3lame",
        "-b:a",
        "128k",
        file,
      ],
      { input: generateMockAudio(), timeout: 5000 },
    );
    const metadata = JSON.parse(
      execFileSync(
        "ffprobe",
        ["-v", "error", "-show_streams", "-of", "json", file],
        { timeout: 5000 },
      ),
    );
    assert.equal(metadata.streams[0].codec_name, "mp3");
    assert.equal(metadata.streams[0].bit_rate, "128000");
    assert.ok(Number(metadata.streams[0].duration) > 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
