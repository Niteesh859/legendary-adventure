import { expect, test, vi } from "vitest";
import { cognitoEmail } from "../../src/phase2/cognito-email.js";

const domain = "https://pool.example.test";
const email = "customer@example.test";

test("uses only the configured UserInfo endpoint with the verified bearer and a deadline", async () => {
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValue(
      Response.json({ sub: "subject", email, email_verified: "true" }),
    );
  await expect(
    cognitoEmail(domain, send)?.("fixture-token", "subject"),
  ).resolves.toBe(email);
  expect(send).toHaveBeenCalledExactlyOnceWith(
    new URL("/oauth2/userInfo", domain),
    {
      headers: { Authorization: "Bearer fixture-token" },
      redirect: "error",
      signal: expect.any(AbortSignal),
    },
  );
});

test.each([
  { sub: "other", email, email_verified: "true" },
  { sub: "subject", email, email_verified: "false" },
  { sub: "subject", email, email_verified: 1 },
  { sub: "subject", email: "invalid", email_verified: true },
])("rejects a mismatched or unverified profile %#", async (profile) => {
  const send = vi.fn<typeof fetch>().mockResolvedValue(Response.json(profile));
  await expect(
    cognitoEmail(domain, send)?.("fixture-token", "subject"),
  ).resolves.toBeNull();
});

test("an upstream failure leaves the profile retryable", async () => {
  const send = vi
    .fn<typeof fetch>()
    .mockRejectedValueOnce(new Error("fixture connection failure"))
    .mockResolvedValueOnce(new Response("unavailable", { status: 503 }))
    .mockResolvedValueOnce(
      Response.json({ sub: "subject", email, email_verified: true }),
    );
  const resolve = cognitoEmail(domain, send)!;
  expect(await resolve("fixture-token", "subject")).toBeNull();
  expect(await resolve("fixture-token", "subject")).toBeNull();
  expect(await resolve("fixture-token", "subject")).toBe(email);
  expect(cognitoEmail("http://pool.example.test", send)).toBeUndefined();
});
