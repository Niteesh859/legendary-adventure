import { z } from "zod";

const configuration = z.object({
  LOCAL_DISPATCH_ENABLED: z.enum(["true", "false"]).default("false"),
  DISPATCH_COOLDOWN_SECONDS: z.coerce
    .number()
    .int()
    .min(5)
    .max(900)
    .default(60),
  DISPATCH_MAINTENANCE_BATCH: z.coerce.number().int().min(1).max(7).default(5),
});

export function dispatchSettings(env: NodeJS.ProcessEnv) {
  const result = configuration.safeParse(env);
  if (!result.success) throw new Error("Invalid dispatch configuration");
  return result.data;
}
