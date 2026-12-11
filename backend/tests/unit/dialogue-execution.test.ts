import type { Pool } from "pg";
import { expect, test, vi } from "vitest";
import { geminiDialogueTts } from "../../src/integrations/gemini/tts.js";
import {
  inspectDialogueWav,
  maxDialogueWavFrames,
} from "../../src/modules/audio/native-wav.js";
import { geminiDialoguePayload } from "../../src/modules/jobs/dialogue.js";
import { repairDialogueJobs } from "../../src/modules/jobs/dialogue-dispatch.js";
import type { DialogueProvider } from "../../src/modules/jobs/dialogue-execution.js";
import { mockExecutionSettings } from "../../src/modules/jobs/mock-execution.js";
import { mockDialogueProvider } from "../../src/modules/jobs/dialogue-mock-provider.js";
import { createFakePool } from "./helpers/fake-pool.js";
import {
  dialogueFixture,
  listChunk,
  pcm,
  segmentWav,
  sha,
} from "./helpers/dialogue-execution.helpers.js";

// The live adapter must satisfy the executor's provider contract.
const live: DialogueProvider = geminiDialogueTts("unused");
void live;

const model = "gemini-3.8-flash-tts";
const input = {
  speakers: [
    { id: "ana", voice_id: "Kore" },
    { id: "ben", voice_id: "Puck" },
  ],
  turns: [
    { speaker: "ana", text: "Good morning to you" },
    { speaker: "ben", text: "And to you" },
  ],
};

function beginWith(
  fixture: ReturnType<typeof dialogueFixture>,
  ready = "0",
  ordinal = 0,
) {
  fixture.fake
    .respondOnce(/begin_dialogue_call/, [
      {
        claim: {
          attempt_id: fixture.ids.attempt,
          token: fixture.ids.token,
          ordinal,
          input,
          policy: {},
          call: { start_turn: 0, end_turn: 2, max_output_tokens: 120 },
        },
      },
    ])
    .respond(/FROM jobs WHERE id=\$1/, [
      { org_id: fixture.ids.org, model, ready },
    ]);
}

const usable =
  (samples: Buffer, extra?: Buffer): DialogueProvider =>
  async (_payload, remaining) => {
    const wav = segmentWav(samples, extra);
    return {
      kind: "usable",
      inputTokens: 300,
      outputTokens: 40,
      wav,
      pcm: inspectDialogueWav(wav, remaining),
    };
  };

test("one call is submitted, recorded, stored, verified, checkpointed and woken", async () => {
  const samples = pcm(9, 4);
  const fixture = dialogueFixture(usable(samples, listChunk));
  beginWith(fixture, "1000", 3);
  fixture.fake
    .respond(/record_dialogue_call/, [{ status: "metered" }])
    .respond(/checkpoint_dialogue_call/, [{ status: "next_call" }]);

  await expect(fixture.run()).resolves.toEqual({
    status: "call_checkpointed",
  });

  expect(fixture.generate).toHaveBeenCalledOnce();
  expect(fixture.generate).toHaveBeenCalledWith(
    geminiDialoguePayload(
      { schema_version: 2, service: "tts", model, input },
      0,
      2,
      120,
    ),
    maxDialogueWavFrames - 1000,
  );
  expect(fixture.fake.find(/begin_dialogue_call/)[0].values).toEqual([
    fixture.ids.job,
    180,
    "5000000",
  ]);
  const record = fixture.fake.find(/record_dialogue_call/);
  expect(record).toHaveLength(1);
  expect(record[0].values).toEqual([
    fixture.ids.job,
    fixture.ids.attempt,
    fixture.ids.token,
    3,
    "usable",
    300,
    40,
    15,
  ]);
  const stored = fixture.store.objects.get(fixture.key(3));
  expect(fixture.key(3)).toMatch(/\/calls\/003\.wav$/);
  expect(stored?.equals(segmentWav(samples, listChunk))).toBe(true);
  expect(fixture.fake.find(/checkpoint_dialogue_call/)[0].values).toEqual([
    fixture.ids.job,
    fixture.ids.attempt,
    fixture.ids.token,
    3,
    9,
    sha(stored!),
  ]);
  // The continuation wake follows the committed checkpoint.
  const order = fixture.fake.texts();
  expect(
    order.findIndex((text) => /claim_dialogue_wake/.test(text)),
  ).toBeGreaterThan(
    order.findIndex((text) => /checkpoint_dialogue_call/.test(text)),
  );
  expect(fixture.send).toHaveBeenCalledWith(fixture.ids.job);
});

test("the last checkpoint wakes finalization", async () => {
  const fixture = dialogueFixture(usable(pcm(2, 1)));
  beginWith(fixture);
  fixture.fake
    .respond(/record_dialogue_call/, [{ status: "metered" }])
    .respond(/checkpoint_dialogue_call/, [{ status: "ready_to_finalize" }]);
  await expect(fixture.run()).resolves.toEqual({
    status: "ready_to_finalize",
  });
  expect(fixture.send).toHaveBeenCalledOnce();
});

test("a provider exception is recorded once as unknown and never retried", async () => {
  const fixture = dialogueFixture(async () => {
    throw new Error("socket hang up");
  });
  beginWith(fixture);
  fixture.fake.respond(/record_dialogue_call/, [{ status: "reconciling" }]);

  await expect(fixture.run()).resolves.toEqual({ status: "reconciling" });

  expect(fixture.generate).toHaveBeenCalledOnce();
  const record = fixture.fake.find(/record_dialogue_call/);
  expect(record).toHaveLength(1);
  expect(record[0].values?.slice(4)).toEqual(["unknown", null, null, 15]);
  expect(fixture.store.put).not.toHaveBeenCalled();
  expect(fixture.send).not.toHaveBeenCalled();
});

test.each([
  [{ kind: "unusable", inputTokens: 10, outputTokens: 5 }, [10, 5]],
  [{ kind: "non_billable" }, [null, null]],
  [{ kind: "credential_error" }, [null, null]],
] as const)("records a %o outcome without storage", async (outcome, tokens) => {
  const fixture = dialogueFixture(async () => outcome);
  beginWith(fixture);
  fixture.fake.respond(/record_dialogue_call/, [{ status: "refunded" }]);
  await expect(fixture.run()).resolves.toEqual({ status: "refunded" });
  expect(fixture.fake.find(/record_dialogue_call/)[0].values?.slice(4)).toEqual(
    [outcome.kind, ...tokens, 15],
  );
  expect(fixture.store.put).not.toHaveBeenCalled();
});

test("a stale record stores nothing", async () => {
  const fixture = dialogueFixture(usable(pcm(2, 1)));
  beginWith(fixture);
  fixture.fake.respond(/record_dialogue_call/, [{ status: "stale" }]);
  await expect(fixture.run()).resolves.toEqual({ status: "stale" });
  expect(fixture.store.put).not.toHaveBeenCalled();
  expect(fixture.fake.find(/checkpoint_dialogue_call/)).toHaveLength(0);
});

test("an unplannable call is recorded as non-billable without contacting the provider", async () => {
  const fixture = dialogueFixture(usable(pcm(2, 1)));
  beginWith(fixture, String(maxDialogueWavFrames));
  fixture.fake.respond(/record_dialogue_call/, [{ status: "refunded" }]);
  await expect(fixture.run()).resolves.toEqual({ status: "refunded" });
  expect(fixture.generate).not.toHaveBeenCalled();
  expect(fixture.fake.find(/record_dialogue_call/)[0].values?.[4]).toBe(
    "non_billable",
  );
});

test("a segment that cannot be read back leaves the metered call for recovery", async () => {
  const fixture = dialogueFixture(usable(pcm(2, 1)));
  beginWith(fixture);
  fixture.fake.respond(/record_dialogue_call/, [{ status: "metered" }]);
  fixture.store.read.mockResolvedValueOnce(undefined);
  await expect(fixture.run()).rejects.toThrow(
    "Stored dialogue segment is missing",
  );
  expect(fixture.generate).toHaveBeenCalledOnce();
  expect(fixture.fake.find(/record_dialogue_call/)).toHaveLength(1);
  expect(fixture.fake.find(/checkpoint_dialogue_call/)).toHaveLength(0);
});

function checkpointClaim(fixture: ReturnType<typeof dialogueFixture>) {
  fixture.fake.respond(/claim_dialogue_output/, [
    {
      output: {
        ...fixture.evidence,
        mode: "checkpoint",
        token: fixture.ids.token,
        ordinal: 1,
        remaining_frames: 5000,
      },
    },
  ]);
}

test("a stored segment of a crashed call is checkpointed without a provider call", async () => {
  const fixture = dialogueFixture();
  checkpointClaim(fixture);
  const wav = segmentWav(pcm(12, 2), listChunk);
  fixture.store.objects.set(fixture.key(1), wav);
  fixture.fake.respond(/checkpoint_dialogue_call/, [{ status: "next_call" }]);

  await expect(fixture.run()).resolves.toEqual({
    status: "call_checkpointed",
  });
  expect(fixture.generate).not.toHaveBeenCalled();
  expect(fixture.fake.find(/checkpoint_dialogue_call/)[0].values).toEqual([
    fixture.ids.job,
    fixture.ids.attempt,
    fixture.ids.token,
    1,
    12,
    sha(wav),
  ]);
  expect(fixture.fake.find(/fail_dialogue_output/)).toHaveLength(0);
  expect(fixture.send).toHaveBeenCalledWith(fixture.ids.job);
});

test("an absent segment of a crashed call refunds at once", async () => {
  const fixture = dialogueFixture();
  checkpointClaim(fixture);
  fixture.fake.respond(/fail_dialogue_output/, [{ status: "refunded" }]);

  await expect(fixture.run()).resolves.toEqual({ status: "refunded" });
  expect(fixture.fake.find(/fail_dialogue_output/)[0].values).toEqual([
    fixture.ids.job,
    fixture.ids.attempt,
    fixture.ids.token,
    1,
  ]);
  expect(fixture.fake.find(/checkpoint_dialogue_call/)).toHaveLength(0);
  expect(fixture.generate).not.toHaveBeenCalled();
  expect(fixture.send).not.toHaveBeenCalled();
});

test("nothing claimable is skipped", async () => {
  const fixture = dialogueFixture();
  await expect(fixture.run()).resolves.toEqual({ status: "skipped" });
  expect(fixture.generate).not.toHaveBeenCalled();
});

test("the mock provider derives deterministic audio below the output cap", async () => {
  const payload = (text: string, cap: number) =>
    geminiDialoguePayload(
      {
        schema_version: 2,
        service: "tts",
        model,
        input: {
          speakers: [{ id: "ana", voice_id: "Kore" }],
          turns: [{ speaker: "ana", text }],
        },
      },
      0,
      1,
      cap,
    );
  // Planned caps are ceil(tokens * 550 * 26 / 1000).
  for (const words of [1, 2, 7, 40]) {
    const cap = Math.ceil((words * 550 * 26) / 1000);
    const text = Array.from({ length: words }, () => "word").join(" ");
    const outcome = await mockDialogueProvider(
      payload(text, cap),
      maxDialogueWavFrames,
    );
    expect(outcome).toMatchObject({ kind: "usable" });
    if (outcome.kind !== "usable") return;
    expect(outcome.pcm.frames).toBe(words * 550 * 24);
    expect(outcome.outputTokens).toBeGreaterThan(0);
    expect(outcome.outputTokens).toBeLessThan(cap);
    expect(outcome.inputTokens).toBeLessThanOrEqual(8192);
    expect(inspectDialogueWav(outcome.wav).sha256).toBe(outcome.pcm.sha256);
    const again = await mockDialogueProvider(
      payload(text, cap),
      maxDialogueWavFrames,
    );
    expect(again.kind === "usable" && again.wav.equals(outcome.wav)).toBe(true);
  }
  // A small cap and the remaining allowance both bound the audio.
  const capped = await mockDialogueProvider(
    payload("a b c d e f", 3),
    1_000_000,
  );
  expect(capped).toMatchObject({ kind: "usable", outputTokens: 2 });
  const short = await mockDialogueProvider(payload("a b c d e f", 1000), 100);
  expect(short).toMatchObject({ kind: "usable", pcm: { frames: 100 } });
  await expect(mockDialogueProvider(payload("a", 1), 100)).resolves.toEqual({
    kind: "non_billable",
  });
});

test("repair passes the reconciliation window used for stored-output recovery and finalization", async () => {
  const fake = createFakePool();
  await repairDialogueJobs(
    fake.pool as unknown as Pool,
    vi.fn(),
    { batch: 5, cooldown: 60, reconciliationMinutes: 15 },
    Date.now() + 10_000,
  );
  const [due, wakes] = fake.find(/WITH candidates/);
  expect(due.text).toMatch(
    /CASE WHEN a\.phase='SUCCEEDED'[\s\S]+='METERED'\s+THEN least\(greatest\(j\.dialogue_continue_until,[\s\S]+make_interval\(mins => \$2::integer\)\s+ELSE j\.dialogue_continue_until END <= statement_timestamp\(\), true\)/,
  );
  expect(due.values).toEqual([5, 15]);
  expect(wakes.values).toEqual([5, 15]);
});

test("rejects a Worker lease longer than one reconciliation window", () => {
  // A lease taken just before the continuation deadline must end before the
  // capped output window does, or stored audio could be refunded unchecked.
  expect(
    mockExecutionSettings({
      WORKER_LEASE_SECONDS: "900",
      TTS_RECONCILIATION_MINUTES: "15",
    }),
  ).toEqual({ WORKER_LEASE_SECONDS: 900, TTS_RECONCILIATION_MINUTES: 15 });
  expect(() =>
    mockExecutionSettings({
      WORKER_LEASE_SECONDS: "600",
      TTS_RECONCILIATION_MINUTES: "9",
    }),
  ).toThrow("Invalid mock execution configuration");
  expect(() =>
    mockExecutionSettings({ TTS_RECONCILIATION_MINUTES: "1" }),
  ).toThrow("Invalid mock execution configuration");
  expect(
    mockExecutionSettings({
      WORKER_LEASE_SECONDS: "180",
      TTS_RECONCILIATION_MINUTES: "3",
    }),
  ).toEqual({ WORKER_LEASE_SECONDS: 180, TTS_RECONCILIATION_MINUTES: 3 });
});
