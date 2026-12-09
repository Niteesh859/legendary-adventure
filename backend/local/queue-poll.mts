import {
  DeleteMessageCommand,
  ReceiveMessageCommand,
  type SQSClient,
} from "@aws-sdk/client-sqs";

export async function pollLocalQueue(
  sqs: SQSClient,
  queue: { QueueUrl: string; arn: string },
  invoke: (event: unknown) => Promise<unknown>,
) {
  const url = new URL(queue.QueueUrl);
  if (url.origin !== "https://127.0.0.1:9297" || url.username || url.password)
    throw new Error("Unexpected local queue endpoint");

  const { Messages = [] } = await sqs.send(
    new ReceiveMessageCommand({
      QueueUrl: queue.QueueUrl,
      MaxNumberOfMessages: 1,
    }),
  );
  const message = Messages[0];
  if (!message) return false;
  if (!message.ReceiptHandle) throw new Error("Missing local queue receipt");

  await invoke({
    Records: [
      {
        eventSource: "aws:sqs",
        eventSourceARN: queue.arn,
        messageId: message.MessageId,
        body: message.Body,
      },
    ],
  });
  await sqs.send(
    new DeleteMessageCommand({
      QueueUrl: queue.QueueUrl,
      ReceiptHandle: message.ReceiptHandle,
    }),
  );
  return true;
}
