import { z } from "zod";

export const healthSchema = z.object({ status: z.literal("ok") });
export const healthResponse: z.infer<typeof healthSchema> = { status: "ok" };
