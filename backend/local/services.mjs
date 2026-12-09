import { readFile } from "node:fs/promises";
import { SQS } from "@aws-sdk/client-sqs";
import { S3 } from "@aws-sdk/client-s3";
import { SNS } from "@aws-sdk/client-sns";
import { SSM } from "@aws-sdk/client-ssm";
import { SecretsManager } from "@aws-sdk/client-secrets-manager";

export const endpoint = "https://127.0.0.1:9297";
export function localUrl(value) {
  const url = new URL(value);
  if (url.origin !== endpoint || url.username || url.password)
    throw Error("Unexpected local endpoint");
  return url.href;
}
export async function clients() {
  if (
    process.env.AWS_PROFILE ||
    process.env.AWS_ACCESS_KEY_ID ||
    process.env.AWS_ENDPOINT_URL ||
    process.env.LIVE_GENERATION_ENABLED !== "false" ||
    process.env.PROVIDER_MODE !== "mock"
  )
    throw Error("Unsafe local environment");
  const ini = await readFile(
    new URL(
      "../../.phase1b/emulator-home/.aws/emulator/9297/emulator_credentials",
      import.meta.url,
    ),
    "utf8",
  );
  const field = (name) => {
    const match = ini.match(new RegExp("^" + name + "\\s*=\\s*(\\S+)$", "m"));
    if (!match) throw Error("Missing emulator credentials");
    return match[1];
  };
  const config = {
    endpoint: localUrl(endpoint),
    region: "ap-southeast-2",
    credentials: {
      accessKeyId: field("aws_access_key_id"),
      secretAccessKey: field("aws_secret_access_key"),
    },
    maxAttempts: 1,
  };
  return {
    sqs: new SQS({ ...config, useQueueUrlAsEndpoint: false }),
    s3: new S3({ ...config, forcePathStyle: true }),
    ssm: new SSM(config),
    secrets: new SecretsManager(config),
    sns: new SNS(config),
  };
}
export const Bucket = "film-local-assets";
export async function queues(sqs, prefix) {
  const create = async (suffix, Attributes) => {
    const { QueueUrl } = await sqs.createQueue({
      QueueName: prefix + suffix,
      Attributes,
    });
    localUrl(QueueUrl);
    const result = await sqs.getQueueAttributes({
      QueueUrl,
      AttributeNames: ["QueueArn"],
    });
    return { QueueUrl, arn: result.Attributes.QueueArn };
  };
  const dlq = await create("-dlq", { VisibilityTimeout: "1" });
  const main = await create("-generation", {
    VisibilityTimeout: "1",
    RedrivePolicy: JSON.stringify({
      deadLetterTargetArn: dlq.arn,
      maxReceiveCount: 2,
    }),
  });
  return { main, dlq };
}
export async function seed(c) {
  await queues(c.sqs, "film-local");
  try {
    await c.s3.headBucket({ Bucket });
  } catch (e) {
    if (e.$metadata?.httpStatusCode !== 404) throw e;
    await c.s3.createBucket({
      Bucket,
      CreateBucketConfiguration: { LocationConstraint: "ap-southeast-2" },
    });
  }
  await c.ssm.putParameter({
    Name: "/film-assets/local/secrets/example",
    Type: "SecureString",
    Value: "dummy",
    Overwrite: true,
  });
  try {
    await c.secrets.createSecret({
      Name: "film-assets-local/cognito/google",
      SecretString: "dummy",
    });
  } catch (e) {
    if (e.name !== "ResourceExistsException") throw e;
  }
  await c.sns.createTopic({ Name: "film-local-alerts" });
}
