# Runtime, infrastructure and test wiring

CDK source represents the deployment definition, and the Worker source represents the current executable wiring. The source includes resource names and paths with no real credential values.

## Infrastructure and payload summary

| Boundary | Current definition and runtime evidence |
|---|---|
| Placement and runtime | Sydney `ap-southeast-2`, two ARM64 Node.js 26 Lambdas, API timeout 20s and 256 MB, Worker timeout 150s and 1024 MB. No reserved concurrency by default, configurable for Worker. Lambda and Gateway log groups retain two weeks. |
| Gateway and Cognito | HTTP API v2 Lambda proxy, GET /health public, ANY /v1/{proxy+} JWT with configured issuer, audience and `film-assets/access`. Stage throttle 10/s with burst 20. Exact frontend origin, GET/POST/PATCH/DELETE/OPTIONS, authorization/content-type/idempotency header support, expose request ID, preflight cache 5 min. Public Cognito browser client with authorization code flow and no client secret. Optional Google federation configured through Secrets Manager client secret version. User pool supports email signup, verification and recovery. |
| SQS | Standard encrypted TLS-only main (4 days) and restricted-source DLQ (14 days); visibility 900s each, 5 receives before main redrive. Both mappings disabled by default, batch size 1 and max concurrency 2 independently. Main/DLQ routes differ by ARN, never message content. Lambda async retries 1, max event age 5 min, distinct from SQS retries. |
| Native Worker event | `{"Records":[{"eventSource":"aws:sqs","eventSourceARN":"<expected arn>","messageId":"<id>","body":"{\"schema_version\":1,\"job_id\":\"<uuid>\"}"}]}` is the local representative. Current Worker parses only source, ARN and exact tuple length; known messages deliberately throw. Message payload validation is planned. |
| Scheduler | Every 15 minutes, flexible window off, max delivery age 300s and one retry. Default disabled unless maintenance smoke enabled. Pass exactly `{"source":"film-assets.scheduler","schema_version":1,"environment":"dev"}` (or configured prod). Lambda checks environment; restricted scheduler trust by source account and group, invoke only Worker. |
| S3 | Block all public access, TLS, SSE-S3, bucket owner enforced, retain bucket, abort incomplete multipart after one day. GET/HEAD CORS for configured origin, Range permitted, expose Accept-Ranges/Content-Length/Content-Range/ETag. API role only GetObject for original.wav under canonical org/job/attempt pattern. Worker Get/Put/Delete under attempt paths and ListBucket with org-prefix restriction. API signs endpoint URL for 300s. |
| SSM and KMS | Scope to `/film-assets/{dev|prod}`. Separate live-generation StringParameter defaults false. Restricted GetParameter and KMS decrypt via SSM + parameter-ARN encryption context, with rotating key. API IAM database URL and job-digest subtree, Worker IAM DB URL and Gemini API key. Actual API retrieves only `/secrets/database-url`; admission HMAC has local-only load. IAM permissions for Worker secrets do not imply an active bootstrap. |
| Runtime env names | Shared `APP_ENV, PROVIDER_MODE, LIVE_GENERATION_ENABLED, S3_BUCKET_NAME, SQS_QUEUE_URL, SSM_PARAMETER_PREFIX`. API `COGNITO_ISSUER, COGNITO_CLIENT_ID, COGNITO_API_SCOPE`, Worker `SQS_GENERATION_ARN, SQS_DLQ_ARN`, local `LOCAL_PHASE2, JOB_DISPATCH_DEADLINE_MINUTES, MAX_RECONCILING_JOBS_PER_ORG`. AWS runtime uses presence of `AWS_LAMBDA_FUNCTION_NAME`. |
| Monitoring | SNS alarms for Lambda errors/throttles, Gateway server errors, main visible backlog ≥10 and age ≥900s, first visible DLQ and DLQ age ≥900s, Scheduler target errors/drops/throttles; FilmAssets Environment dimension for JobDeadLettered, DlqHandlerErrors, ProviderAuthError, TerminalFailures and LedgerMismatch. Current DLQ branch emits first two before intentionally throwing. MaintenanceMissing watches `MaintenanceSucceeded` for two 15-minute evaluation periods, missing data breaches, alarm actions disabled pending implementation. |

### `backend/src/handlers/worker.handler.ts`

Source lines 1–64.

````ts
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
````

### `infra/src/app.ts`

Source lines 1–30.

````ts
import { App, DefaultStackSynthesizer, Tags } from "aws-cdk-lib";
import { readConfig, region, type Config } from "./config.js";
import { PlatformStack } from "./platform-stack.js";
import { pathToFileURL } from "node:url";

export function createApp(config: Config) {
  const app = new App({ analyticsReporting: false });
  const qualifier = config.stage === "dev" ? "filmdev" : "filmprod";
  const stack = new PlatformStack(
    app,
    `FilmAssets-${config.stage}`,
    config,
    qualifier,
    {
      env: { region, account: config.account },
      synthesizer: new DefaultStackSynthesizer({ qualifier }),
      terminationProtection: config.stage === "prod",
    },
  );
  Tags.of(stack).add("Application", "FilmAssets");
  Tags.of(stack).add("Environment", config.stage);
  return { app, stack };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  createApp(readConfig(process.env)).app.synth();
}
````

### `infra/src/auth.ts`

Source lines 1–89.

````ts
import { CfnOutput, RemovalPolicy, SecretValue, type Stack } from "aws-cdk-lib";
import * as cognito from "aws-cdk-lib/aws-cognito";
import { type Config } from "./config.js";

export function configureAuth(stack: Stack, config: Config, name: string) {
  const pool = new cognito.UserPool(stack, "Users", {
    userPoolName: name,
    featurePlan: cognito.FeaturePlan.ESSENTIALS,
    selfSignUpEnabled: true,
    signInAliases: { email: true },
    autoVerify: { email: true },
    standardAttributes: { email: { required: true, mutable: true } },
    accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,
    email: cognito.UserPoolEmail.withCognito(),
    signInCaseSensitive: false,
    deletionProtection: config.stage === "prod",
    removalPolicy:
      config.stage === "prod" ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
  });
  const domain = pool.addDomain("ManagedLogin", {
    cognitoDomain: {
      domainPrefix: config.domainPrefix ?? `${name}-${stack.account}`,
    },
    managedLoginVersion: cognito.ManagedLoginVersion.NEWER_MANAGED_LOGIN,
  });
  const scope = new cognito.ResourceServerScope({
    scopeName: "access",
    scopeDescription: "Access the film assets API",
  });
  const resource = pool.addResourceServer("ApiScopes", {
    identifier: "film-assets",
    scopes: [scope],
  });
  const providers = [cognito.UserPoolClientIdentityProvider.COGNITO];
  let google: cognito.UserPoolIdentityProviderGoogle | undefined;
  if (config.googleClientId && config.googleSecretVersion) {
    google = new cognito.UserPoolIdentityProviderGoogle(stack, "Google", {
      userPool: pool,
      clientId: config.googleClientId,
      clientSecretValue: SecretValue.secretsManager(`${name}/cognito/google`, {
        versionId: config.googleSecretVersion,
      }),
      scopes: ["openid", "email", "profile"],
      attributeMapping: {
        email: cognito.ProviderAttribute.GOOGLE_EMAIL,
        emailVerified: cognito.ProviderAttribute.other("email_verified"),
      },
    });
    providers.push(cognito.UserPoolClientIdentityProvider.GOOGLE);
  }
  const client = pool.addClient("Browser", {
    generateSecret: false,
    authFlows: { userSrp: false },
    preventUserExistenceErrors: true,
    disableOAuth: false,
    supportedIdentityProviders: providers,
    oAuth: {
      flows: { authorizationCodeGrant: true },
      scopes: [
        cognito.OAuthScope.OPENID,
        cognito.OAuthScope.EMAIL,
        cognito.OAuthScope.PROFILE,
        cognito.OAuthScope.resourceServer(resource, scope),
      ],
      callbackUrls: [config.callbackUrl],
      logoutUrls: [config.logoutUrl],
    },
  });
  if (google) client.node.addDependency(google);
  const managedLogin = new cognito.CfnManagedLoginBranding(
    stack,
    "ManagedLoginBranding",
    {
      clientId: client.userPoolClientId,
      userPoolId: pool.userPoolId,
      useCognitoProvidedValues: true,
    },
  );
  managedLogin.node.addDependency(domain);

  new CfnOutput(stack, "CognitoPoolId", { value: pool.userPoolId });
  new CfnOutput(stack, "CognitoClientId", { value: client.userPoolClientId });
  new CfnOutput(stack, "CognitoDomain", { value: domain.baseUrl() });
  return {
    issuer: pool.userPoolProviderUrl,
    audience: client.userPoolClientId,
    scope: "film-assets/access",
  };
}
````

### `infra/src/config.ts`

Source lines 1–131.

````ts
import { z } from "zod";

export const region = "ap-southeast-2" as const;

const exactUrl = z.url().refine((value) => {
  const url = new URL(value);
  return (
    !url.username &&
    !url.password &&
    !url.hash &&
    !url.search &&
    (url.protocol === "https:" ||
      (url.protocol === "http:" && url.hostname === "localhost"))
  );
});

const configSchema = z
  .object({
    stage: z.enum(["dev", "prod"]).default("dev"),
    account: z
      .string()
      .regex(/^\d{12}$/)
      .optional(),
    frontendOrigin: exactUrl
      .refine((value) => URL.parse(value)?.origin === value)
      .optional(),
    callbackUrl: exactUrl.optional(),
    logoutUrl: exactUrl.optional(),
    domainPrefix: z
      .string()
      .regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/)
      .optional(),
    googleClientId: z
      .string()
      .regex(/^[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/)
      .optional(),
    googleSecretVersion: z
      .string()
      .regex(/^[a-zA-Z0-9-]{32,64}$/)
      .optional(),
    alertEmail: z.email().optional(),
    githubRepo: z
      .string()
      .regex(/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/)
      .optional(),
    maintenanceSmoke: z
      .enum(["true", "false"])
      .default("false")
      .transform((value) => value === "true"),
    workerReservedConcurrency: z.coerce.number().int().min(6).optional(),
  })
  .superRefine((config, ctx) => {
    if (!!config.googleClientId !== !!config.googleSecretVersion) {
      ctx.addIssue({
        code: "custom",
        path: ["googleSecretVersion"],
        message: "Google client ID and secret version are required together",
      });
    }
    if (config.githubRepo && !config.account) {
      ctx.addIssue({
        code: "custom",
        path: ["account"],
        message: "GitHub deployment requires an explicit account",
      });
    }
    if (config.stage === "prod") {
      if (!config.account || config.maintenanceSmoke) {
        ctx.addIssue({
          code: "custom",
          path: ["stage"],
          message:
            "Production needs an explicit account and forbids the maintenance wiring smoke",
        });
      }
      for (const field of [
        "frontendOrigin",
        "callbackUrl",
        "logoutUrl",
      ] as const) {
        if (!config[field]?.startsWith("https://")) {
          ctx.addIssue({
            code: "custom",
            path: [field],
            message: "Production requires an explicit HTTPS URL",
          });
        }
      }
    }
    {
      const frontendOrigin = config.frontendOrigin ?? "http://localhost:3000";
      for (const field of ["callbackUrl", "logoutUrl"] as const) {
        if (
          config[field] &&
          URL.parse(config[field])?.origin !== frontendOrigin
        ) {
          ctx.addIssue({
            code: "custom",
            path: [field],
            message: "URL must match the frontend origin",
          });
        }
      }
    }
  });

export function readConfig(env: NodeJS.ProcessEnv) {
  const config = configSchema.parse({
    stage: env.FILM_ASSETS_STAGE,
    account: env.FILM_ASSETS_ACCOUNT,
    frontendOrigin: env.FILM_ASSETS_FRONTEND_ORIGIN,
    callbackUrl: env.FILM_ASSETS_CALLBACK_URL,
    logoutUrl: env.FILM_ASSETS_LOGOUT_URL,
    domainPrefix: env.FILM_ASSETS_COGNITO_PREFIX,
    googleClientId: env.FILM_ASSETS_GOOGLE_CLIENT_ID,
    googleSecretVersion: env.FILM_ASSETS_GOOGLE_SECRET_VERSION,
    alertEmail: env.FILM_ASSETS_ALERT_EMAIL,
    githubRepo: env.FILM_ASSETS_GITHUB_REPO,
    maintenanceSmoke: env.FILM_ASSETS_MAINTENANCE_SMOKE,
    workerReservedConcurrency: env.FILM_ASSETS_WORKER_RESERVED_CONCURRENCY,
  });
  const frontendOrigin = config.frontendOrigin ?? "http://localhost:3000";
  return {
    ...config,
    frontendOrigin,
    callbackUrl: config.callbackUrl ?? `${frontendOrigin}/auth/callback`,
    logoutUrl: config.logoutUrl ?? frontendOrigin,
  };
}

export type Config = ReturnType<typeof readConfig>;
````

### `infra/src/deployment-role.ts`

Source lines 1–38.

````ts
import { CfnOutput, type Stack } from "aws-cdk-lib";
import * as iam from "aws-cdk-lib/aws-iam";

export function configureDeploymentRole(
  stack: Stack,
  repo: string,
  stage: string,
  qualifier: string,
) {
  const provider = stack.formatArn({
    service: "iam",
    region: "",
    resource: "oidc-provider",
    resourceName: "token.actions.githubusercontent.com",
  });
  const role = new iam.Role(stack, "GitHubDeployment", {
    assumedBy: new iam.WebIdentityPrincipal(provider, {
      StringEquals: {
        "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
        "token.actions.githubusercontent.com:sub": `repo:${repo}:environment:${stage}`,
      },
    }),
  });
  role.addToPolicy(
    new iam.PolicyStatement({
      actions: ["sts:AssumeRole"],
      resources: ["deploy", "file-publishing"].map((kind) =>
        stack.formatArn({
          service: "iam",
          region: "",
          resource: "role",
          resourceName: `cdk-${qualifier}-${kind}-role-${stack.account}-${stack.region}`,
        }),
      ),
    }),
  );
  new CfnOutput(stack, "GitHubDeploymentRoleArn", { value: role.roleArn });
}
````

### `infra/src/monitoring.ts`

Source lines 1–135.

````ts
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
````

### `infra/src/platform-stack.test.ts`

Source lines 1–355.

````ts
import assert from "node:assert/strict";
import test from "node:test";
import { Match, Template } from "aws-cdk-lib/assertions";
import { createApp } from "./app.js";
import { readConfig, region } from "./config.js";

const { stack } = createApp(readConfig({}));
const template = Template.fromStack(stack);
const absent = Match.absent();

test("Sydney has exactly two ARM64 Node 26 functions outside a VPC, with spending disabled", () => {
  assert.equal(stack.region, "ap-southeast-2");
  for (const resource of [
    "AWS::Lambda::Function",
    "AWS::EC2::VPC",
    "AWS::EC2::NatGateway",
    "AWS::StepFunctions::StateMachine",
  ]) {
    template.resourceCountIs(
      resource,
      resource === "AWS::Lambda::Function" ? 2 : 0,
    );
  }
  for (const [name, seconds, memory] of [
    ["api", 20, 256],
    ["worker", 150, 1024],
  ]) {
    template.hasResourceProperties("AWS::Lambda::Function", {
      FunctionName: `film-assets-dev-${name}`,
      Runtime: "nodejs26.x",
      Architectures: ["arm64"],
      Handler: "index.handler",
      Timeout: seconds,
      MemorySize: memory,
      ReservedConcurrentExecutions: absent,
      VpcConfig: absent,
      Environment: {
        Variables: {
          LIVE_GENERATION_ENABLED: "false",
          PROVIDER_MODE: "mock",
          DATABASE_URL: absent,
          GEMINI_API_KEY: absent,
        },
      },
    });
  }
  template.hasResourceProperties("AWS::SSM::Parameter", {
    Name: "/film-assets/dev/config/live-generation-enabled",
    Value: "false",
  });
  template.resourcePropertiesCountIs(
    "AWS::Logs::LogGroup",
    { RetentionInDays: 14 },
    3,
  );
});

test("S3 serves private TLS-only audio with scoped origin and no object expiration", () => {
  template.hasResource("AWS::S3::Bucket", {
    DeletionPolicy: "Retain",
    Properties: {
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        IgnorePublicAcls: true,
        BlockPublicPolicy: true,
        RestrictPublicBuckets: true,
      },
      BucketEncryption: {
        ServerSideEncryptionConfiguration: [
          { ServerSideEncryptionByDefault: { SSEAlgorithm: "AES256" } },
        ],
      },
      OwnershipControls: {
        Rules: [{ ObjectOwnership: "BucketOwnerEnforced" }],
      },
      CorsConfiguration: {
        CorsRules: [
          Match.objectLike({
            AllowedOrigins: ["http://localhost:3000"],
            AllowedMethods: ["GET", "HEAD"],
            AllowedHeaders: ["Range"],
          }),
        ],
      },
      LifecycleConfiguration: {
        Rules: [
          Match.objectLike({
            AbortIncompleteMultipartUpload: { DaysAfterInitiation: 1 },
            ExpirationInDays: absent,
          }),
        ],
      },
    },
  });
  template.hasResourceProperties("AWS::S3::BucketPolicy", {
    PolicyDocument: {
      Statement: Match.arrayWith([
        Match.objectLike({
          Effect: "Deny",
          Action: "s3:*",
          Condition: { Bool: { "aws:SecureTransport": "false" } },
        }),
      ]),
    },
  });
});

test("only the main queue redrives and both disabled mappings target the same worker", () => {
  const worker = template.getResourceId("AWS::Lambda::Function", {
    Properties: { FunctionName: "film-assets-dev-worker" },
  });
  const dlq = template.getResourceId("AWS::SQS::Queue", {
    Properties: { QueueName: "film-assets-dev-generation-dlq" },
  });
  const queue = template.getResourceId("AWS::SQS::Queue", {
    Properties: { QueueName: "film-assets-dev-generation" },
  });
  template.resourceCountIs("AWS::SQS::Queue", 2);
  template.hasResourceProperties("AWS::SQS::Queue", {
    QueueName: "film-assets-dev-generation",
    VisibilityTimeout: 900,
    MessageRetentionPeriod: 345600,
    SqsManagedSseEnabled: true,
    RedrivePolicy: {
      deadLetterTargetArn: { "Fn::GetAtt": [dlq, "Arn"] },
      maxReceiveCount: 5,
    },
  });
  template.hasResourceProperties("AWS::SQS::Queue", {
    QueueName: "film-assets-dev-generation-dlq",
    VisibilityTimeout: 900,
    MessageRetentionPeriod: 1209600,
    SqsManagedSseEnabled: true,
    RedrivePolicy: absent,
    RedriveAllowPolicy: {
      redrivePermission: "byQueue",
      sourceQueueArns: [Match.anyValue()],
    },
  });
  template.resourceCountIs("AWS::Lambda::EventSourceMapping", 2);
  for (const source of [queue, dlq]) {
    template.hasResourceProperties("AWS::Lambda::EventSourceMapping", {
      BatchSize: 1,
      MaximumBatchingWindowInSeconds: absent,
      Enabled: false,
      ScalingConfig: { MaximumConcurrency: 2 },
      FunctionName: { Ref: worker },
      EventSourceArn: { "Fn::GetAtt": [source, "Arn"] },
    });
  }
});

test("roles scope S3, queue and runtime secret access by operation", () => {
  const policyFor = (name: string) => {
    const fn = template.getResourceId("AWS::Lambda::Function", {
      Properties: { FunctionName: `film-assets-dev-${name}` },
    });
    const role =
      template.toJSON().Resources[fn].Properties.Role["Fn::GetAtt"][0];
    const policy = template.getResourceId("AWS::IAM::Policy", {
      Properties: { Roles: [{ Ref: role }] },
    });
    return template.toJSON().Resources[policy].Properties.PolicyDocument
      .Statement as {
      Action: string | string[];
      Resource: unknown;
      Condition?: unknown;
    }[];
  };
  const api = policyFor("api");
  const worker = policyFor("worker");
  const actions = (policy: ReturnType<typeof policyFor>) =>
    policy.flatMap(({ Action }) => Action);
  for (const action of [
    "sqs:SendMessage",
    "s3:GetObject",
    "ssm:GetParameter",
    "kms:Decrypt",
  ]) {
    assert.ok(actions(api).includes(action));
    assert.ok(actions(worker).includes(action));
  }
  for (const action of [
    "sqs:ReceiveMessage",
    "sqs:DeleteMessage",
    "s3:PutObject",
    "s3:DeleteObject",
    "s3:ListBucket",
    "sns:Publish",
  ]) {
    assert.ok(!actions(api).includes(action));
    assert.ok(actions(worker).includes(action));
  }
  for (const policy of [api, worker]) {
    assert.ok(policy.every(({ Resource }) => ![Resource].flat().includes("*")));
    assert.ok(policy.find(({ Action }) => Action === "kms:Decrypt")?.Condition);
  }
  const ssmResources = (policy: typeof api) =>
    JSON.stringify(
      policy.find(({ Action }) => Action === "ssm:GetParameter")?.Resource,
    );
  assert.match(ssmResources(api), /secrets\/job-digest\/\*/);
  assert.doesNotMatch(ssmResources(api), /gemini-api-key/);
  assert.match(ssmResources(worker), /secrets\/gemini-api-key/);
  assert.doesNotMatch(ssmResources(worker), /job-digest/);
  assert.match(
    JSON.stringify(api.find(({ Action }) => Action === "s3:GetObject")),
    /org\/\*\/jobs\/\*\/attempts\/\*\/original\.wav/,
  );
});

test("Cognito and HTTP API require a custom OAuth scope on the v1 routes", () => {
  template.hasResourceProperties("AWS::Cognito::UserPool", {
    UserPoolTier: "ESSENTIALS",
    AutoVerifiedAttributes: ["email"],
    EmailConfiguration: { EmailSendingAccount: "COGNITO_DEFAULT" },
    AdminCreateUserConfig: { AllowAdminCreateUserOnly: false },
    AccountRecoverySetting: {
      RecoveryMechanisms: [{ Name: "verified_email", Priority: 1 }],
    },
  });
  const resource = template.getResourceId(
    "AWS::Cognito::UserPoolResourceServer",
    {
      Properties: {
        Identifier: "film-assets",
        Scopes: [Match.objectLike({ ScopeName: "access" })],
      },
    },
  );
  template.hasResourceProperties("AWS::Cognito::UserPoolClient", {
    GenerateSecret: false,
    AllowedOAuthFlows: ["code"],
    AllowedOAuthFlowsUserPoolClient: true,
    ExplicitAuthFlows: ["ALLOW_REFRESH_TOKEN_AUTH"],
    AllowedOAuthScopes: Match.arrayWith([
      { "Fn::Join": ["", [{ Ref: resource }, "/access"]] },
    ]),
    CallbackURLs: ["http://localhost:3000/auth/callback"],
    LogoutURLs: ["http://localhost:3000"],
  });
  template.resourceCountIs("AWS::Cognito::ManagedLoginBranding", 1);
  template.hasResourceProperties("AWS::ApiGatewayV2::Authorizer", {
    AuthorizerType: "JWT",
    JwtConfiguration: {
      Audience: [Match.anyValue()],
      Issuer: Match.anyValue(),
    },
  });
  template.hasResourceProperties("AWS::ApiGatewayV2::Route", {
    RouteKey: "ANY /v1/{proxy+}",
    AuthorizationType: "JWT",
    AuthorizationScopes: ["film-assets/access"],
  });
  template.hasResourceProperties("AWS::ApiGatewayV2::Route", {
    RouteKey: "GET /health",
    AuthorizationType: "NONE",
  });
  template.hasResourceProperties("AWS::ApiGatewayV2::Stage", {
    DefaultRouteSettings: { ThrottlingRateLimit: 10, ThrottlingBurstLimit: 20 },
    AccessLogSettings: {
      Format:
        '{"requestId":"$context.requestId","routeKey":"$context.routeKey","status":"$context.status","latency":"$context.responseLatency"}',
    },
  });
});

test("scheduler targets worker only with bounded retries and alarms reach SNS", () => {
  const worker = template.getResourceId("AWS::Lambda::Function", {
    Properties: { FunctionName: "film-assets-dev-worker" },
  });
  template.hasResourceProperties("AWS::Scheduler::Schedule", {
    State: "DISABLED",
    ScheduleExpression: "rate(15 minutes)",
    FlexibleTimeWindow: { Mode: "OFF" },
    Target: {
      Arn: { "Fn::GetAtt": [worker, "Arn"] },
      RetryPolicy: { MaximumEventAgeInSeconds: 300, MaximumRetryAttempts: 1 },
      Input:
        '{"source":"film-assets.scheduler","schema_version":1,"environment":"dev"}',
    },
  });
  for (const metric of [
    "Errors",
    "ApproximateNumberOfMessagesVisible",
    "JobDeadLettered",
    "DlqHandlerErrors",
    "TargetErrorCount",
    "InvocationDroppedCount",
  ]) {
    template.hasResourceProperties("AWS::CloudWatch::Alarm", {
      MetricName: metric,
      Threshold: 1,
      AlarmActions: [Match.anyValue()],
    });
  }
  template.hasResourceProperties("AWS::CloudWatch::Alarm", {
    MetricName: "MaintenanceSucceeded",
    ActionsEnabled: false,
    TreatMissingData: "breaching",
    EvaluationPeriods: 2,
  });
});

test("production has retained data and an explicit account and optional environment-bound OIDC and Google", () => {
  assert.throws(() => readConfig({ FILM_ASSETS_STAGE: "prod" }));
  assert.throws(() =>
    readConfig({ FILM_ASSETS_WORKER_RESERVED_CONCURRENCY: "5" }),
  );
  const { stack: prod } = createApp(
    readConfig({
      FILM_ASSETS_STAGE: "prod",
      FILM_ASSETS_ACCOUNT: "111111111111",
      FILM_ASSETS_FRONTEND_ORIGIN: "https://film.example.com",
      FILM_ASSETS_CALLBACK_URL: "https://film.example.com/auth/callback",
      FILM_ASSETS_LOGOUT_URL: "https://film.example.com",
      FILM_ASSETS_GITHUB_REPO: "example/films",
      FILM_ASSETS_GOOGLE_CLIENT_ID: "example.apps.googleusercontent.com",
      FILM_ASSETS_GOOGLE_SECRET_VERSION: "a".repeat(32),
    }),
  );
  assert.equal(prod.region, region);
  assert.equal(prod.terminationProtection, true);
  const prodTemplate = Template.fromStack(prod);
  prodTemplate.hasResource("AWS::Cognito::UserPool", {
    DeletionPolicy: "Retain",
    Properties: { DeletionProtection: "ACTIVE" },
  });
  prodTemplate.hasResourceProperties("AWS::Cognito::UserPoolIdentityProvider", {
    ProviderName: "Google",
    AttributeMapping: { email: "email", email_verified: "email_verified" },
    ProviderDetails: {
      client_secret: Match.stringLikeRegexp(
        "\\{\\{resolve:secretsmanager:film-assets-prod/cognito/google:SecretString:::",
      ),
      client_id: "example.apps.googleusercontent.com",
    },
  });
  prodTemplate.hasResourceProperties("AWS::IAM::Role", {
    AssumeRolePolicyDocument: {
      Statement: [
        Match.objectLike({
          Action: "sts:AssumeRoleWithWebIdentity",
          Condition: {
            StringEquals: {
              "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
              "token.actions.githubusercontent.com:sub":
                "repo:example/films:environment:prod",
            },
          },
        }),
      ],
    },
  });
});
````

### `infra/src/platform-stack.ts`

Source lines 1–356.

````ts
import {
  ArnFormat,
  CfnOutput,
  Duration,
  RemovalPolicy,
  Stack,
  type StackProps,
} from "aws-cdk-lib";
import * as gateway from "aws-cdk-lib/aws-apigatewayv2";
import { HttpJwtAuthorizer } from "aws-cdk-lib/aws-apigatewayv2-authorizers";
import { HttpLambdaIntegration } from "aws-cdk-lib/aws-apigatewayv2-integrations";
import * as iam from "aws-cdk-lib/aws-iam";
import * as kms from "aws-cdk-lib/aws-kms";
import * as lambda from "aws-cdk-lib/aws-lambda";
import { SqsEventSource } from "aws-cdk-lib/aws-lambda-event-sources";
import * as logs from "aws-cdk-lib/aws-logs";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as scheduler from "aws-cdk-lib/aws-scheduler";
import * as sns from "aws-cdk-lib/aws-sns";
import { EmailSubscription } from "aws-cdk-lib/aws-sns-subscriptions";
import * as sqs from "aws-cdk-lib/aws-sqs";
import * as ssm from "aws-cdk-lib/aws-ssm";
import type { Construct } from "constructs";
import { fileURLToPath } from "node:url";
import { configureAuth } from "./auth.js";
import type { Config } from "./config.js";
import { configureDeploymentRole } from "./deployment-role.js";
import { configureMonitoring } from "./monitoring.js";

export class PlatformStack extends Stack {
  constructor(
    scope: Construct,
    id: string,
    config: Config,
    qualifier: string,
    props: StackProps,
  ) {
    super(scope, id, props);
    const { stage } = config;
    const name = `film-assets-${stage}`;
    const retainInProd =
      stage === "prod" ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY;
    const parameterPrefix = `/film-assets/${stage}`;

    const auth = configureAuth(this, config, name);
    const bucket = new s3.Bucket(this, "Assets", {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
      removalPolicy: RemovalPolicy.RETAIN,
      lifecycleRules: [
        { abortIncompleteMultipartUploadAfter: Duration.days(1) },
      ],
      cors: [
        {
          allowedOrigins: [config.frontendOrigin],
          allowedMethods: [s3.HttpMethods.GET, s3.HttpMethods.HEAD],
          allowedHeaders: ["Range"],
          exposedHeaders: [
            "Accept-Ranges",
            "Content-Length",
            "Content-Range",
            "ETag",
          ],
          maxAge: 300,
        },
      ],
    });

    bucket.policy?.applyRemovalPolicy(RemovalPolicy.RETAIN);

    const queueName = `${name}-generation`;
    const queueArn = this.formatArn({ service: "sqs", resource: queueName });
    const queueDefaults = {
      visibilityTimeout: Duration.seconds(900),
      encryption: sqs.QueueEncryption.SQS_MANAGED,
      enforceSSL: true,
      removalPolicy: retainInProd,
    };
    const deadLetter = new sqs.Queue(this, "DeadLetter", {
      ...queueDefaults,
      queueName: `${name}-generation-dlq`,
      retentionPeriod: Duration.days(14),
    });
    const queueResource = deadLetter.node.defaultChild as sqs.CfnQueue;
    queueResource.redriveAllowPolicy = {
      redrivePermission: "byQueue",
      sourceQueueArns: [queueArn],
    };
    const generation = new sqs.Queue(this, "Generation", {
      ...queueDefaults,
      queueName,
      retentionPeriod: Duration.days(4),
      deadLetterQueue: { queue: deadLetter, maxReceiveCount: 5 },
    });

    const secretsKey = new kms.Key(this, "RuntimeSecretsKey", {
      alias: `alias/${name}-runtime`,
      enableKeyRotation: true,
      removalPolicy: retainInProd,
    });
    const topic = new sns.Topic(this, "Alerts", {
      topicName: `${name}-alerts`,
      enforceSSL: true,
    });
    if (config.alertEmail)
      topic.addSubscription(new EmailSubscription(config.alertEmail));

    const settings = {
      APP_ENV: stage,
      PROVIDER_MODE: "mock",
      LIVE_GENERATION_ENABLED: "false",
      S3_BUCKET_NAME: bucket.bucketName,
      SQS_QUEUE_URL: generation.queueUrl,
      SSM_PARAMETER_PREFIX: parameterPrefix,
    };
    new ssm.StringParameter(this, "LiveGenerationConfiguration", {
      parameterName: `${parameterPrefix}/config/live-generation-enabled`,
      stringValue: "false",
    });

    const createFunction = (
      kind: "Api" | "Worker",
      options: Pick<
        lambda.FunctionProps,
        | "timeout"
        | "memorySize"
        | "environment"
        | "reservedConcurrentExecutions"
      >,
    ) => {
      const role = new iam.Role(this, `${kind}Role`, {
        assumedBy: new iam.ServicePrincipal("lambda.amazonaws.com"),
      });
      const logGroup = new logs.LogGroup(this, `${kind}Logs`, {
        retention: logs.RetentionDays.TWO_WEEKS,
        removalPolicy: retainInProd,
      });
      logGroup.grantWrite(role);
      return new lambda.Function(this, kind, {
        ...options,
        role,
        logGroup,
        functionName: `${name}-${kind.toLowerCase()}`,
        architecture: lambda.Architecture.ARM_64,
        runtime: lambda.Runtime.NODEJS_26_X,
        handler: "index.handler",
        code: lambda.Code.fromAsset(
          fileURLToPath(
            new URL(
              `../../backend/build/lambda/${kind.toLowerCase()}/`,
              import.meta.url,
            ),
          ),
        ),
      });
    };
    const api = createFunction("Api", {
      timeout: Duration.seconds(20),
      memorySize: 256,
      environment: {
        ...settings,
        COGNITO_ISSUER: auth.issuer,
        COGNITO_CLIENT_ID: auth.audience,
        COGNITO_API_SCOPE: auth.scope,
      },
    });
    const worker = createFunction("Worker", {
      timeout: Duration.seconds(150),
      memorySize: 1024,
      reservedConcurrentExecutions: config.workerReservedConcurrency,
      environment: {
        ...settings,
        SQS_GENERATION_ARN: generation.queueArn,
        SQS_DLQ_ARN: deadLetter.queueArn,
      },
    });
    generation.grantSendMessages(api);
    generation.grantSendMessages(worker);
    api.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ["s3:GetObject"],
        resources: [
          bucket.arnForObjects("org/*/jobs/*/attempts/*/original.wav"),
        ],
      }),
    );
    worker.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
        resources: [bucket.arnForObjects("org/*/jobs/*/attempts/*")],
      }),
    );
    worker.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ["s3:ListBucket"],
        resources: [bucket.bucketArn],
        conditions: { StringLike: { "s3:prefix": ["org/*"] } },
      }),
    );
    const readSecrets = (fn: lambda.Function, names: string[]) => {
      const resources = names.map((secret) =>
        this.formatArn({
          service: "ssm",
          resource: "parameter",
          resourceName: `${parameterPrefix.slice(1)}/secrets/${secret}`,
        }),
      );
      fn.addToRolePolicy(
        new iam.PolicyStatement({ actions: ["ssm:GetParameter"], resources }),
      );
      fn.addToRolePolicy(
        new iam.PolicyStatement({
          actions: ["kms:Decrypt"],
          resources: [secretsKey.keyArn],
          conditions: {
            StringEquals: {
              "kms:ViaService": `ssm.${this.region}.${this.urlSuffix}`,
            },
            StringLike: { "kms:EncryptionContext:PARAMETER_ARN": resources },
          },
        }),
      );
    };
    readSecrets(api, ["database-url", "job-digest/*"]);
    readSecrets(worker, ["database-url", "gemini-api-key"]);
    topic.grantPublish(worker);
    const mapping = { batchSize: 1, maxConcurrency: 2, enabled: false };
    worker.addEventSource(new SqsEventSource(generation, mapping));
    worker.addEventSource(new SqsEventSource(deadLetter, mapping));
    worker.configureAsyncInvoke({
      retryAttempts: 1,
      maxEventAge: Duration.minutes(5),
    });

    const group = new scheduler.CfnScheduleGroup(this, "MaintenanceGroup", {
      name,
    });
    const schedulerRole = new iam.Role(this, "SchedulerRole", {
      assumedBy: new iam.ServicePrincipal("scheduler.amazonaws.com", {
        conditions: {
          StringEquals: { "aws:SourceAccount": this.account },
          ArnEquals: {
            "aws:SourceArn": this.formatArn({
              service: "scheduler",
              resource: "schedule-group",
              resourceName: group.ref,
              arnFormat: ArnFormat.SLASH_RESOURCE_NAME,
            }),
          },
        },
      }),
      inlinePolicies: {
        InvokeWorker: new iam.PolicyDocument({
          statements: [
            new iam.PolicyStatement({
              actions: ["lambda:InvokeFunction"],
              resources: [worker.functionArn],
            }),
          ],
        }),
      },
    });
    new scheduler.CfnSchedule(this, "Maintenance", {
      name: `${name}-maintenance`,
      groupName: group.ref,
      state: config.maintenanceSmoke ? "ENABLED" : "DISABLED",
      scheduleExpression: "rate(15 minutes)",
      flexibleTimeWindow: { mode: "OFF" },
      target: {
        arn: worker.functionArn,
        roleArn: schedulerRole.roleArn,
        input: JSON.stringify({
          source: "film-assets.scheduler",
          schema_version: 1,
          environment: stage,
        }),
        retryPolicy: { maximumEventAgeInSeconds: 300, maximumRetryAttempts: 1 },
      },
    });

    const http = new gateway.HttpApi(this, "HttpApi", {
      apiName: name,
      corsPreflight: {
        allowOrigins: [config.frontendOrigin],
        allowMethods: [
          gateway.CorsHttpMethod.GET,
          gateway.CorsHttpMethod.POST,
          gateway.CorsHttpMethod.PATCH,
          gateway.CorsHttpMethod.DELETE,
          gateway.CorsHttpMethod.OPTIONS,
        ],
        allowHeaders: ["Authorization", "Content-Type", "Idempotency-Key"],
        exposeHeaders: ["X-Request-Id"],
        maxAge: Duration.minutes(5),
      },
    });
    const integration = new HttpLambdaIntegration("Express", api, {
      payloadFormatVersion: gateway.PayloadFormatVersion.VERSION_2_0,
    });
    http.addRoutes({
      path: "/health",
      methods: [gateway.HttpMethod.GET],
      integration,
    });
    http.addRoutes({
      path: "/v1/{proxy+}",
      methods: [gateway.HttpMethod.ANY],
      integration,
      authorizer: new HttpJwtAuthorizer("CognitoJwt", auth.issuer, {
        jwtAudience: [auth.audience],
      }),
      authorizationScopes: [auth.scope],
    });
    const accessLogs = new logs.LogGroup(this, "GatewayLogs", {
      retention: logs.RetentionDays.TWO_WEEKS,
      removalPolicy: retainInProd,
    });
    const httpStage = http.defaultStage?.node.defaultChild as gateway.CfnStage;
    httpStage.accessLogSettings = {
      destinationArn: accessLogs.logGroupArn,
      format: JSON.stringify({
        requestId: "$context.requestId",
        routeKey: "$context.routeKey",
        status: "$context.status",
        latency: "$context.responseLatency",
      }),
    };
    httpStage.defaultRouteSettings = {
      throttlingBurstLimit: 20,
      throttlingRateLimit: 10,
    };

    configureMonitoring(this, {
      api,
      worker,
      gateway: http,
      generation,
      deadLetter,
      group: group.ref,
      stage,
      topic,
    });
    if (config.githubRepo)
      configureDeploymentRole(this, config.githubRepo, stage, qualifier);

    new CfnOutput(this, "ApiUrl", { value: http.apiEndpoint });
    new CfnOutput(this, "AssetBucket", { value: bucket.bucketName });
    new CfnOutput(this, "GenerationQueueUrl", { value: generation.queueUrl });
    new CfnOutput(this, "DeadLetterQueueUrl", { value: deadLetter.queueUrl });
    new CfnOutput(this, "WorkerName", { value: worker.functionName });
    new CfnOutput(this, "RuntimeSecretsKeyArn", { value: secretsKey.keyArn });
    new CfnOutput(this, "AlertsTopicArn", { value: topic.topicArn });
  }
}
````

### `backend/local/gateway.mjs`

Source lines 1–143.

````mjs
import { createServer } from "node:http";
import {
  generateKeyPair,
  exportJWK,
  SignJWT,
  jwtVerify,
  createLocalJWKSet,
} from "jose";
import { handler } from "../build/lambda/api/index.cjs";

export async function gateway(port = 0, bind = "127.0.0.1") {
  const keys = await generateKeyPair("RS256");
  const jwks = {
    keys: [
      {
        ...(await exportJWK(keys.publicKey)),
        kid: "local",
        alg: "RS256",
        use: "sig",
      },
    ],
  };
  const resolveKey = createLocalJWKSet(jwks);
  let issuer;
  const sign = (claims = {}) =>
    new SignJWT({
      sub: "local-owner",
      token_use: "access",
      client_id: "film-local",
      scope: "film-assets/access",
      ...claims,
    })
      .setProtectedHeader({ alg: "RS256", kid: "local" })
      .setIssuer(claims.iss ?? issuer)
      .setExpirationTime(claims.exp ?? "5m")
      .sign(keys.privateKey);
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, issuer);
      const path = url.pathname;
      if (req.headers.origin === "http://localhost:3000") {
        res.setHeader("access-control-allow-origin", req.headers.origin);
        res.setHeader(
          "access-control-allow-headers",
          "Authorization, Content-Type, Idempotency-Key",
        );
        res.setHeader(
          "access-control-allow-methods",
          "GET, POST, PATCH, DELETE, OPTIONS",
        );
      }
      if (req.method === "OPTIONS") {
        res.writeHead(204).end();
        return;
      }
      if (path === "/.well-known/jwks.json") {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify(jwks));
        return;
      }
      if (
        path === "/local/token" &&
        req.method === "POST" &&
        req.headers["x-local-test"] === "1"
      ) {
        res.setHeader("cache-control", "no-store");
        res.end(await sign());
        return;
      }
      let claims;
      if (path !== "/health") {
        try {
          const match = /^Bearer (\S+)$/.exec(req.headers.authorization ?? "");
          if (!match) throw Error();
          ({ payload: claims } = await jwtVerify(match[1], resolveKey, {
            issuer,
            algorithms: ["RS256"],
            requiredClaims: ["exp", "sub"],
          }));
          if (
            !claims.sub ||
            claims.token_use !== "access" ||
            claims.client_id !== "film-local"
          )
            throw Error();
        } catch {
          res.writeHead(401).end();
          return;
        }
        if (!String(claims.scope).split(" ").includes("film-assets/access")) {
          res.writeHead(403).end();
          return;
        }
      }
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 16 * 1024) {
          res.writeHead(413).end();
          return;
        }
        chunks.push(chunk);
      }
      const result = await handler(
        {
          version: "2.0",
          routeKey: req.method + " " + path,
          rawPath: path,
          rawQueryString: url.search.slice(1),
          queryStringParameters: Object.fromEntries(url.searchParams),
          headers: Object.fromEntries(
            Object.entries(req.headers).map(([name, value]) => [
              name,
              Array.isArray(value) ? value.join(",") : value,
            ]),
          ),
          body: chunks.length
            ? Buffer.concat(chunks).toString("utf8")
            : undefined,
          isBase64Encoded: false,
          requestContext: {
            http: { method: req.method, path, sourceIp: "127.0.0.1" },
            authorizer: claims ? { jwt: { claims } } : undefined,
          },
        },
        {},
      );
      res.writeHead(result.statusCode, result.headers).end(result.body);
    } catch {
      res.writeHead(500).end();
    }
  });
  await new Promise((resolve, reject) =>
    server.once("error", reject).listen(port, bind, resolve),
  );
  issuer = "http://127.0.0.1:" + server.address().port;
  return {
    issuer,
    sign,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
````

### `backend/src/config/env.ts`

Source lines 1–18.

````ts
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
````

### `backend/.env.example`

Template keys only.

````text
PORT
PROVIDER_MODE
LIVE_GENERATION_ENABLED
DATABASE_URL_POOLED
DATABASE_URL
DATABASE_DIRECT_URL
````

### `backend/package.json`

Source lines 1–61.

````json
{
  "name": "backend",
  "version": "1.0.0",
  "private": true,
  "license": "ISC",
  "type": "module",
  "main": "build/server.js",
  "scripts": {
    "dev": "tsx watch src/server.ts",
    "build": "tsc",
    "start": "node build/server.js",
    "typecheck": "tsc -p tsconfig.check.json",
    "format:check": "prettier --check src scripts tests local/*.mjs",
    "lint": "eslint src scripts tests local",
    "test": "vitest run tests/unit",
    "test:phase2": "vitest run tests/phase2",
    "test:phase3": "vitest run tests/phase3",
    "test:integration": "vitest run tests/integration",
    "openapi": "node --import tsx scripts/generate-openapi.ts",
    "db:check": "node --dns-result-order=ipv4first --no-network-family-autoselection scripts/check-database.ts",
    "dev:neon": "pnpm db:check && tsx watch --env-file=.env src/server.ts",
    "bundle:lambda": "node scripts/bundle-lambda.mjs",
    "test:lambda": "pnpm bundle:lambda && node tests/lambda.test.mjs"
  },
  "dependencies": {
    "@asteasolutions/zod-to-openapi": "8.1.0",
    "@codegenie/serverless-express": "4.17.0",
    "dotenv": "^18.0.10",
    "drizzle-kit": "^0.31.11",
    "drizzle-orm": "^0.45.4",
    "express": "5.3.0",
    "pg": "8.16.3",
    "yaml": "2.8.1",
    "zod": "4.1.12"
  },
  "devDependencies": {
    "@aws-sdk/client-s3": "3.1185.0",
    "@aws-sdk/client-secrets-manager": "3.1185.0",
    "@aws-sdk/client-sns": "3.1185.0",
    "@aws-sdk/client-sqs": "3.1185.0",
    "@aws-sdk/client-ssm": "3.1185.0",
    "@aws-sdk/s3-request-presigner": "3.1185.0",
    "@types/express": "5.0.6",
    "@types/node": "26.6.11",
    "@types/pg": "8.15.6",
    "@types/supertest": "6.0.3",
    "esbuild": "0.28.2",
    "eslint": "10.16.0",
    "jose": "6.3.0",
    "prettier": "3.6.2",
    "supertest": "7.1.4",
    "tsx": "4.20.6",
    "typescript": "5.9.3",
    "typescript-eslint": "8.74.0",
    "vitest": "3.2.4"
  },
  "engines": {
    "node": "26.x"
  },
  "packageManager": "pnpm@11.25.0"
}
````

### `.github/workflows/backend-ci.yml`

Source lines 1–47.

````yml
name: Backend and infra
on:
  pull_request:
    paths: &paths
      - 'backend/**'
      - 'infra/**'
      - 'local/**'
      - 'scripts/local'
      - 'docs/openapi.yaml'
      - 'docker-compose.yml'
      - '.github/workflows/backend-ci.yml'
      - '.nvmrc'
      - '.editorconfig'
  push:
    paths: *paths
permissions:
  contents: read
jobs:
  verify:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version-file: .nvmrc
      - run: npm install --global pnpm@11.25.0
      - run: |
          for pkg in backend infra; do
            pnpm --dir "$pkg" install --frozen-lockfile
            pnpm --dir "$pkg" format:check
            pnpm --dir "$pkg" lint
            pnpm --dir "$pkg" typecheck
            pnpm --dir "$pkg" build
          done
      - run: pnpm --dir backend openapi && git diff --exit-code -- docs/openapi.yaml
      - run: pnpm --dir backend test
      - run: pnpm --dir backend test:lambda
      - run: pnpm --dir infra test
      - run: pnpm --dir infra synth
      - run: docker compose up -d --wait postgres
      - run: pnpm --dir backend test:integration
      - run: sudo apt-get update && sudo apt-get install -y ffmpeg
      - run: scripts/local up && scripts/local seed-scenarios && scripts/local seed && scripts/local test
      - run: pnpm --dir backend test:phase2
      - run: pnpm --dir backend test:phase3
      - if: always()
        run: scripts/local down
````
