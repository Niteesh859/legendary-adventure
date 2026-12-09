import { expect, test } from "vitest";
import {
  inspectMockWav,
  mockWav,
  maxWavBytes,
  maxWavDurationMs,
} from "../../src/modules/audio/mock-wav.js";

test("builds an original bounded PCM WAV and rejects corrupt or mismatched data", () => {
  const wav = mockWav(320);
  expect(wav.subarray(0, 4).toString()).toBe("RIFF");
  expect(inspectMockWav(wav, 320)).toMatchObject({
    bytes: 5164,
    duration_ms: 320,
    sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
  });
  expect(mockWav(maxWavDurationMs).length).toBe(maxWavBytes);
  expect(() => mockWav(maxWavDurationMs + 1)).toThrow("bounds");
  expect(() => inspectMockWav(wav.subarray(0, wav.length - 1), 320)).toThrow(
    "Invalid mock WAV",
  );
  wav.writeUInt32LE(44100, 24);
  expect(() => inspectMockWav(wav, 320)).toThrow("Invalid mock WAV");
});
