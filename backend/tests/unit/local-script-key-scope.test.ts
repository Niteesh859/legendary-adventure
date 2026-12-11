import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const script = fileURLToPath(
  new URL("../../../scripts/local", import.meta.url),
);

// Runs only the key-scoping block of scripts/local, with counter_key stubbed,
// and reports whether GEMINI_COUNT_API_KEY is exported for the command.
function keyFor(command: string) {
  const text = readFileSync(script, "utf8");
  const start = text.indexOf(
    "# Only the commands that (re)create the API container",
  );
  const end = text.indexOf("esac", start) + "esac".length;
  expect(start).toBeGreaterThan(0);
  const block = text.slice(start, end);
  const result = spawnSync(
    "bash",
    [
      "--noprofile",
      "--norc",
      "-c",
      `set -euo pipefail; counter_key() { printf fixture-key; }; set -- "$1"; ${block}
       printenv GEMINI_COUNT_API_KEY || echo unset`,
      "scope-test",
      command,
    ],
    {
      encoding: "utf8",
      env: { PATH: process.env.PATH ?? "", BASH_ENV: "/dev/null" },
    },
  );
  expect(result.status).toBe(0);
  return result.stdout.trim();
}

describe("scripts/local counter key scope", () => {
  it.each(["up", "reset", "restart-api"])(
    "exports the counter key for %s, which (re)creates the API container",
    (command) => {
      expect(keyFor(command)).toBe("fixture-key");
    },
  );

  it.each(["worker", "poll", "tick", "seed-dialogue", "down", "migrate"])(
    "keeps the key out of %s",
    (command) => {
      expect(keyFor(command)).toBe("unset");
    },
  );
});
