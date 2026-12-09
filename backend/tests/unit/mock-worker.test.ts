import { expect, test } from "vitest";
import {
  mockExecutionSettings,
  mockProvider,
} from "../../src/modules/jobs/mock-execution.js";

test("uses the lease and reconciliation defaults with a deterministic synthetic expense", async () => {
  expect(mockExecutionSettings({})).toEqual({
    WORKER_LEASE_SECONDS: 180,
    TTS_RECONCILIATION_MINUTES: 15,
  });
  expect(() => mockExecutionSettings({ WORKER_LEASE_SECONDS: "150" })).toThrow(
    "Invalid mock execution configuration",
  );
  expect(() =>
    mockExecutionSettings({ TTS_RECONCILIATION_MINUTES: "0" }),
  ).toThrow("Invalid mock execution configuration");
  await expect(
    mockProvider({
      estimated_provider_micro_usd: "5",
      estimated_input_units: "29",
      estimated_output_ms: "580",
    }),
  ).resolves.toEqual({
    kind: "confirmed",
    actualMicroUsd: "5",
    usage: { input_units: "29", output_ms: "580" },
  });
});
