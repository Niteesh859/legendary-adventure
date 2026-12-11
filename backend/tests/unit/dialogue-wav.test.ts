import { expect, test } from "vitest";
import {
  dialogueWavHeader,
  inspectDialogueWav,
  inspectNativeWav,
  maxDialogueWavFrames,
} from "../../src/modules/audio/native-wav.js";

function wav(frames: number) {
  const result = Buffer.alloc(44 + frames * 2);
  dialogueWavHeader(frames).copy(result);
  return result;
}

test("legacy audio stays bounded while a dialogue segment may exceed 120 seconds", () => {
  const twoSpeakers = wav(240 * 24_000);
  expect(() => inspectNativeWav(twoSpeakers)).toThrow("Invalid Gemini WAV");
  expect(inspectDialogueWav(twoSpeakers)).toMatchObject({
    offset: 44,
    frames: 5_760_000,
    duration_ms: 240_000,
  });
});

test("accepts exactly 540 seconds and rejects one excess frame", () => {
  const maximum = wav(maxDialogueWavFrames);
  expect(inspectDialogueWav(maximum)).toMatchObject({
    frames: 12_960_000,
    duration_ms: 540_000,
  });
  const overflow = Buffer.concat([maximum, Buffer.alloc(2)]);
  overflow.writeUInt32LE(overflow.length - 8, 4);
  overflow.writeUInt32LE((maxDialogueWavFrames + 1) * 2, 40);
  expect(() => inspectDialogueWav(overflow)).toThrow("Invalid Gemini WAV");
  expect(() => dialogueWavHeader(maxDialogueWavFrames + 1)).toThrow(
    "Invalid dialogue WAV frame count",
  );
});

test("locates the PCM after odd padded metadata and rejects incompatible PCM", () => {
  const header = dialogueWavHeader(1);
  const metadata = Buffer.from("4a554e4b01000000ab00", "hex");
  const pcm = Buffer.from([0xfe, 0x7f]);
  const withMetadata = Buffer.concat([
    header.subarray(0, 36),
    metadata,
    header.subarray(36),
    pcm,
  ]);
  withMetadata.writeUInt32LE(withMetadata.length - 8, 4);
  expect(inspectDialogueWav(withMetadata)).toMatchObject({
    offset: 54,
    frames: 1,
    duration_ms: 1,
  });
  withMetadata.writeUInt16LE(2, 22);
  expect(() => inspectDialogueWav(withMetadata)).toThrow("Invalid Gemini WAV");
});
