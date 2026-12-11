import { describe, expect, it, vi } from "vitest";
import {
  geminiKeyFrom,
  runWorkerLoop,
  workerEnvironment,
  workerProvider,
} from "../../local/worker-loop.mts";

describe("geminiKeyFrom", () => {
  it("reads only GEMINI_API_KEY from the env file text", () => {
    expect(
      geminiKeyFrom("OTHER=1\nGEMINI_API_KEY=fixture-key\n# comment\n"),
    ).toBe("fixture-key");
  });

  it("asks for backend/.env when the file is missing", () => {
    expect(() => geminiKeyFrom(undefined)).toThrow(
      "backend/.env with GEMINI_API_KEY is required for --gemini",
    );
  });

  it.each(["", "GEMINI_API_KEY=\n", "GEMINI_COUNT_API_KEY=counter\n"])(
    "refuses a file without a key: %j",
    (text) => {
      expect(() => geminiKeyFrom(text)).toThrow("Gemini key is unavailable");
    },
  );

  it("never puts the key in its error text", () => {
    try {
      geminiKeyFrom("GEMINI_API_KEY=\nOTHER=secret-value");
    } catch (error) {
      expect(String(error)).not.toContain("secret-value");
    }
  });
});

describe("workerProvider and workerEnvironment", () => {
  it("defaults to the mock provider", () => {
    expect(workerProvider(["node", "run.mjs", "worker"], {})).toBe("mock");
    expect(
      workerProvider(["node", "run.mjs", "worker"], {
        LOCAL_DIALOGUE_PROVIDER: "mock",
      }),
    ).toBe("mock");
  });

  it("opts in with --gemini or LOCAL_DIALOGUE_PROVIDER=gemini", () => {
    expect(workerProvider(["node", "run.mjs", "worker", "--gemini"], {})).toBe(
      "gemini",
    );
    expect(
      workerProvider(["node", "run.mjs", "worker"], {
        LOCAL_DIALOGUE_PROVIDER: "gemini",
      }),
    ).toBe("gemini");
  });

  it("turns on the dialogue worker, mock worker, dispatch and maintenance", () => {
    expect(workerEnvironment("mock")).toEqual({
      LOCAL_DIALOGUE_PROVIDER: "mock",
      LOCAL_DIALOGUE_WORKER_ENABLED: "true",
      LOCAL_MOCK_WORKER_ENABLED: "true",
      LOCAL_DISPATCH_ENABLED: "true",
      LOCAL_DISPATCH_MAINTENANCE: "true",
    });
    expect(workerEnvironment("gemini").LOCAL_DIALOGUE_PROVIDER).toBe("gemini");
  });
});

describe("runWorkerLoop", () => {
  function steps(rounds: number, overrides = {}) {
    let clock = 0;
    const s = {
      tick: vi.fn(async () => {}),
      pollMain: vi.fn(async () => false),
      pollDeadLetters: vi.fn(async () => false),
      // Stops after the given number of rounds (one main poll per round).
      stopped: vi.fn(() => s.pollMain.mock.calls.length >= rounds),
      wait: vi.fn(async (ms: number) => {
        clock += ms;
      }),
      log: vi.fn(),
      now: () => clock,
      tickEveryMs: 3_000,
      idleMs: 1_000,
      ...overrides,
    };
    return s;
  }

  it("polls both queues each round and runs maintenance on its timer", async () => {
    const s = steps(7);
    await runWorkerLoop(s);
    expect(s.pollMain).toHaveBeenCalledTimes(7);
    expect(s.pollDeadLetters).toHaveBeenCalledTimes(7);
    // At 0 s, 3 s and 6 s of the idle clock.
    expect(s.tick).toHaveBeenCalledTimes(3);
    expect(s.wait).toHaveBeenCalledWith(1_000);
  });

  it("keeps draining without waiting while messages arrive", async () => {
    const pollMain = vi
      .fn()
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(true)
      .mockResolvedValue(false);
    // Two busy rounds, one idle round with a wait, then a final idle round.
    const s = steps(4, { pollMain });
    expect(await runWorkerLoop(s)).toBe(2);
    expect(s.wait).toHaveBeenCalledTimes(1);
  });

  it("logs a failed step with fixed text and carries on", async () => {
    const s = steps(2, {
      tick: vi.fn(async () => {
        throw new Error("x-goog-api-key: secret-value");
      }),
      pollMain: vi
        .fn()
        .mockRejectedValueOnce(new Error("provider said secret-value"))
        .mockResolvedValue(false),
      pollDeadLetters: vi.fn(async () => {
        throw new Error("queue secret-value");
      }),
    });
    await runWorkerLoop(s);
    expect(s.pollMain).toHaveBeenCalledTimes(2);
    expect(s.log).toHaveBeenCalledWith({
      event: "local_worker_error",
      step: "maintenance",
    });
    expect(s.log).toHaveBeenCalledWith({
      event: "local_worker_error",
      step: "generation",
    });
    expect(s.log).toHaveBeenCalledWith({
      event: "local_worker_error",
      step: "dead_letter",
    });
    expect(JSON.stringify(s.log.mock.calls)).not.toContain("secret-value");
  });

  it("does nothing once stopped", async () => {
    const s = steps(0);
    expect(await runWorkerLoop(s)).toBe(0);
    expect(s.tick).not.toHaveBeenCalled();
    expect(s.pollMain).not.toHaveBeenCalled();
  });
});
