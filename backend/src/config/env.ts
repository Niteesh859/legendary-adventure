import { z } from "zod";

const settings = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(5000),
  PROVIDER_MODE: z.literal("mock").default("mock"),
  LIVE_GENERATION_ENABLED: z.literal("false").default("false"),
});

export function readConfig(env: NodeJS.ProcessEnv) {
  const result = settings.safeParse(env);
  if (!result.success) {
    throw new Error(
      "Invalid configuration: " +
        result.error.issues.map((issue) => issue.path.join(".")).join(", "),
    );
  }
  return result.data;
}
