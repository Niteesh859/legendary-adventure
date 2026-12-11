import { describe, expect, it } from "vitest";
import { ApiError } from "../../src/common/api-error.js";
import { approximateLimit } from "../../src/phase2/api.js";

const tooLong = () =>
  new ApiError(400, "MODEL_INPUT_LIMIT", "Dialogue exceeds model limits");

describe("approximateLimit", () => {
  it("turns a limit error from approximate counts into a retryable 503", async () => {
    const result = approximateLimit(true, async () => {
      throw tooLong();
    });
    await expect(result).rejects.toMatchObject({
      status: 503,
      code: "TOKEN_COUNT_UNAVAILABLE",
    });
  });

  it("keeps the limit error when the counts were real", async () => {
    await expect(
      approximateLimit(false, async () => {
        throw tooLong();
      }),
    ).rejects.toMatchObject({ status: 400, code: "MODEL_INPUT_LIMIT" });
  });

  it("passes other errors and results through unchanged", async () => {
    const other = new ApiError(402, "INSUFFICIENT_CREDITS", "No credits");
    await expect(
      approximateLimit(true, async () => {
        throw other;
      }),
    ).rejects.toBe(other);
    await expect(approximateLimit(true, async () => 7)).resolves.toBe(7);
  });
});
