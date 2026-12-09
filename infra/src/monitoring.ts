import { Duration, type Stack } from "aws-cdk-lib";
import * as cw from "aws-cdk-lib/aws-cloudwatch";
import { SnsAction } from "aws-cdk-lib/aws-cloudwatch-actions";
import type { HttpApi } from "aws-cdk-lib/aws-apigatewayv2";
import type { Function } from "aws-cdk-lib/aws-lambda";
import type { Topic } from "aws-cdk-lib/aws-sns";
import type { Queue } from "aws-cdk-lib/aws-sqs";

export function configureMonitoring(
  stack: Stack,
  {
    api,
    worker,
    gateway,
    generation,
    deadLetter,
    group,
    stage,
    topic,
  }: {
    api: Function;
    worker: Function;
    gateway: HttpApi;
    generation: Queue;
    deadLetter: Queue;
    group: string;
    stage: string;
    topic: Topic;
  },
) {
  const minute = Duration.minutes(1);
  const alarm = (
    id: string,
    metric: cw.IMetric,
    threshold = 1,
    heartbeat = false,
  ) => {
    const rule = new cw.Alarm(stack, id, {
      metric,
      threshold,
      evaluationPeriods: heartbeat ? 2 : 1,
      comparisonOperator: heartbeat
        ? cw.ComparisonOperator.LESS_THAN_THRESHOLD
        : cw.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      treatMissingData: heartbeat
        ? cw.TreatMissingData.BREACHING
        : cw.TreatMissingData.NOT_BREACHING,
      // Enable when the worker emits a heartbeat after successful maintenance.
      actionsEnabled: !heartbeat,
    });
    rule.addAlarmAction(new SnsAction(topic));
  };
  for (const [id, fn] of [
    ["Api", api],
    ["Worker", worker],
  ] as const) {
    alarm(`${id}Errors`, fn.metricErrors({ period: minute, statistic: "Sum" }));
    alarm(
      `${id}Throttles`,
      fn.metricThrottles({ period: minute, statistic: "Sum" }),
    );
  }
  alarm(
    "GatewayErrors",
    gateway.metricServerError({ period: minute, statistic: "Sum" }),
  );
  alarm(
    "GenerationBacklog",
    generation.metricApproximateNumberOfMessagesVisible({ period: minute }),
    10,
  );
  alarm(
    "GenerationAge",
    generation.metricApproximateAgeOfOldestMessage({ period: minute }),
    900,
  );
  alarm(
    "DeadLetterVisible",
    deadLetter.metricApproximateNumberOfMessagesVisible({
      period: minute,
      statistic: "Maximum",
    }),
  );
  alarm(
    "DeadLetterAge",
    deadLetter.metricApproximateAgeOfOldestMessage({ period: minute }),
    900,
  );
  for (const metricName of [
    "TargetErrorCount",
    "InvocationDroppedCount",
    "InvocationThrottleCount",
  ]) {
    alarm(
      `Scheduler${metricName}`,
      new cw.Metric({
        namespace: "AWS/Scheduler",
        metricName,
        dimensionsMap: { ScheduleGroup: group },
        period: minute,
        statistic: "Sum",
      }),
    );
  }
  for (const metricName of [
    "JobDeadLettered",
    "DlqHandlerErrors",
    "ProviderAuthError",
    "TerminalFailures",
    "LedgerMismatch",
  ]) {
    alarm(
      metricName,
      new cw.Metric({
        namespace: "FilmAssets",
        metricName,
        dimensionsMap: { Environment: stage },
        period: minute,
        statistic: "Sum",
      }),
    );
  }
  alarm(
    "MaintenanceMissing",
    new cw.Metric({
      namespace: "FilmAssets",
      metricName: "MaintenanceSucceeded",
      dimensionsMap: { Environment: stage },
      period: Duration.minutes(15),
      statistic: "Sum",
    }),
    1,
    true,
  );
}
