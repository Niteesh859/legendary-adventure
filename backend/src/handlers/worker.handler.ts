import { z } from "zod";
import { createPool } from "../database/client.js";
import { localGenerationSender } from "../integrations/aws/local-generation-queue.js";
import { repairAcceptedJobs } from "../modules/jobs/dispatch.js";
import { dispatchSettings } from "../modules/jobs/dispatch-settings.js";

const localSend = localGenerationSender("host");
let localPool: ReturnType<typeof createPool> | undefined;

const maintenance = z.strictObject({
  source: z.literal("film-assets.scheduler"),
  schema_version: z.literal(1),
  environment: z.enum(["dev", "prod"]),
});

const queueDelivery = z.object({
  Records: z.tuple([
    z.object({
      eventSource: z.literal("aws:sqs"),
      eventSourceARN: z.string().min(1),
    }),
  ]),
});

function reportDlqDelivery(environment: string) {
  console.log(
    JSON.stringify({
      _aws: {
        Timestamp: Date.now(),
        CloudWatchMetrics: [
          {
            Namespace: "FilmAssets",
            Dimensions: [["Environment"]],
            Metrics: ["JobDeadLettered", "DlqHandlerErrors"].map((Name) => ({
              Name,
              Unit: "Count",
            })),
          },
        ],
      },
      Environment: environment,
      JobDeadLettered: 1,
      DlqHandlerErrors: 1,
    }),
  );
}

export async function handler(event: unknown) {
  const environment = process.env.APP_ENV;
  const scheduled = maintenance.safeParse(event);
  if (scheduled.success && scheduled.data.environment === environment) {
    if (
      environment === "dev" &&
      process.env.LOCAL_DISPATCH_MAINTENANCE === "true" &&
      process.env.PROVIDER_MODE === "mock" &&
      process.env.LIVE_GENERATION_ENABLED === "false" &&
      !process.env.AWS_LAMBDA_FUNCTION_NAME
    ) {
      const config = dispatchSettings(process.env);
      localPool ??= createPool(
        "postgres://film_runtime:film_runtime@127.0.0.1:55433/film_local",
        true,
      );
      const result = await repairAcceptedJobs(
        localPool,
        config.LOCAL_DISPATCH_ENABLED === "true" ? localSend : undefined,
        config.DISPATCH_COOLDOWN_SECONDS,
        config.DISPATCH_MAINTENANCE_BATCH,
      );
      console.log(JSON.stringify({ event: "dispatch_maintenance", ...result }));
      return { status: "dispatch_maintenance", ...result };
    }
    console.log(
      JSON.stringify({ event: "maintenance_wiring_smoke", environment }),
    );
    return { status: "wiring_only" };
  }

  const delivery = queueDelivery.safeParse(event);
  if (delivery.success) {
    const [{ eventSourceARN }] = delivery.data.Records;
    if (eventSourceARN === process.env.SQS_DLQ_ARN) {
      reportDlqDelivery(environment ?? "unknown");
      throw new Error("Dead-letter handling is disabled");
    }
    if (eventSourceARN === process.env.SQS_GENERATION_ARN) {
      throw new Error("Generation handling is disabled");
    }
  }

  throw new Error("Unsupported worker event");
}
