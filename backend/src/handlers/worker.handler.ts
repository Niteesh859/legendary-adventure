import { z } from "zod";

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
