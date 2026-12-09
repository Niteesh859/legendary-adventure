import { readFile } from "node:fs/promises";
import { Agent } from "node:https";
import { checkServerIdentity } from "node:tls";
import {
  GetQueueUrlCommand,
  SendMessageCommand,
  SQSClient,
} from "@aws-sdk/client-sqs";
import type { SendGeneration } from "../../modules/jobs/dispatch.js";

export type EmulatorLocation = "host" | "container";
const hostEndpoint = "https://127.0.0.1:9297";
const containerEndpoint = "https://emulator:9297";

export async function localEmulatorConnection(
  location: EmulatorLocation,
  hostStatePath = ".phase1b/emulator-home",
) {
  const base = location === "host" ? hostStatePath : "/emulator-home";
  const ini = await readFile(
    base + "/.aws/emulator/9297/emulator_credentials",
    "utf8",
  );
  const accessKeyId = /^aws_access_key_id\s*=\s*(\S+)$/m.exec(ini)?.[1];
  const secretAccessKey = /^aws_secret_access_key\s*=\s*(\S+)$/m.exec(ini)?.[1];
  if (!accessKeyId || !secretAccessKey)
    throw new Error("Missing local emulator credentials");

  return {
    region: "ap-southeast-2",
    endpoint: location === "host" ? hostEndpoint : containerEndpoint,
    credentials: { accessKeyId, secretAccessKey },
    maxAttempts: 1,
    requestHandler: {
      connectionTimeout: 1_000,
      requestTimeout: 2_000,
      httpsAgent: new Agent({
        keepAlive: true,
        ca: await readFile(base + "/.aws/emulator/9297/ca.pem"),
        // The same local emulator certificate is used on the Compose bridge.
        checkServerIdentity: (_, certificate) =>
          checkServerIdentity("127.0.0.1", certificate),
      }),
    },
  };
}

export async function localSqs(
  location: EmulatorLocation,
  hostStatePath?: string,
) {
  return new SQSClient({
    ...(await localEmulatorConnection(location, hostStatePath)),
    useQueueUrlAsEndpoint: false,
  });
}

export function generationSender(
  getClient: () => Promise<SQSClient>,
  queueName: string,
): SendGeneration {
  let queueUrl: string | undefined;
  return async (jobId) => {
    const abortSignal = AbortSignal.timeout(2_500);
    const client = await getClient();
    if (!queueUrl) {
      const { QueueUrl } = await client.send(
        new GetQueueUrlCommand({ QueueName: queueName }),
        { abortSignal },
      );
      const parsed = new URL(QueueUrl ?? "");
      if (
        ![hostEndpoint, containerEndpoint].includes(parsed.origin) ||
        parsed.username ||
        parsed.password
      )
        throw new Error("Unexpected local queue endpoint");
      queueUrl = parsed.href;
    }
    await client.send(
      new SendMessageCommand({
        QueueUrl: queueUrl,
        MessageBody: JSON.stringify({ schema_version: 1, job_id: jobId }),
      }),
      { abortSignal },
    );
  };
}

export function localGenerationSender(location: EmulatorLocation) {
  let opening: Promise<SQSClient> | undefined;
  const scratch = process.env.LOCAL_GENERATION_QUEUE_NAME;
  const queue =
    scratch && /^film-local-gemini-[0-9]{4,5}-generation$/.test(scratch)
      ? scratch
      : "film-local-generation";
  return generationSender(() => {
    opening ??= localSqs(location).catch((error: unknown) => {
      opening = undefined;
      throw error;
    });
    return opening;
  }, queue);
}

let deployedClient: SQSClient | undefined;
export const sendDeployedGeneration: SendGeneration = async (jobId) => {
  const queueUrl = process.env.SQS_QUEUE_URL;
  if (!queueUrl) throw new Error("Generation queue unavailable");
  deployedClient ??= new SQSClient({ maxAttempts: 1 });
  await deployedClient.send(
    new SendMessageCommand({
      QueueUrl: queueUrl,
      MessageBody: JSON.stringify({ schema_version: 1, job_id: jobId }),
    }),
    { abortSignal: AbortSignal.timeout(2_500) },
  );
};
