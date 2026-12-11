import { z } from "zod";

const verifiedProfile = z.object({
  sub: z.string(),
  email: z.email().max(254),
  email_verified: z.union([z.literal("true"), z.literal(true)]),
});

export function cognitoEmail(domain: string | undefined, send = fetch) {
  const origin = domain && URL.parse(domain);
  if (!origin || origin.protocol !== "https:" || origin.origin !== domain)
    return undefined;
  const endpoint = new URL("/oauth2/userInfo", origin);

  return async (token: string, subject: string): Promise<string | null> => {
    try {
      const response = await send(endpoint, {
        headers: { Authorization: `Bearer ${token}` },
        redirect: "error",
        signal: AbortSignal.timeout(2500),
      });
      if (!response.ok) return null;
      const result = verifiedProfile.safeParse(await response.json());
      return result.success && result.data.sub === subject
        ? result.data.email
        : null;
    } catch {
      return null;
    }
  };
}
