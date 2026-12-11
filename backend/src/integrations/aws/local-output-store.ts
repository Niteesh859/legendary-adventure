import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import {
  GetObjectCommand,
  GetBucketVersioningCommand,
  ListObjectsV2Command,
  DeleteObjectCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from "@aws-sdk/client-s3";
import type { StreamingOutputStore } from "../../modules/jobs/dialogue-execution.js";
import type { OutputStore } from "../../modules/jobs/mock-output.js";
import type { InventoryStore } from "../../modules/jobs/storage-inventory.js";
import { localEmulatorConnection } from "./local-generation-queue.js";

const smallObjectTimeoutMs = 4_000;
/** A deliberately low sustained rate, so only a stalled transfer times out. */
const conservativeBytesPerSecond = 1_048_576;
/** Leaves a 540 s dialogue's put and read-back well inside one 150 s Worker run. */
export const maxOutputTransferTimeoutMs = 60_000;
const streamChunkBytes = 64 * 1024;

/** Time allowed for one streamed transfer of `bytes`: 4 s plus 1 s per MiB, capped. */
export function outputTransferTimeoutMs(bytes: number) {
  if (!Number.isSafeInteger(bytes) || bytes < 0)
    throw new Error("Invalid output transfer size");
  return Math.min(
    maxOutputTransferTimeoutMs,
    smallObjectTimeoutMs +
      Math.ceil((bytes * 1000) / conservativeBytesPerSecond),
  );
}

async function* boundedBody(
  body: Readable,
  length: number,
  maxBytes: number,
  signal: AbortSignal,
) {
  const stop = () => body.destroy(signal.reason);
  signal.addEventListener("abort", stop, { once: true });
  try {
    let total = 0;
    for await (const chunk of body) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += bytes.length;
      if (total > maxBytes) throw new Error("Local object exceeds read bound");
      yield bytes;
    }
    if (total !== length)
      throw new Error("Local object length differs from response");
  } finally {
    signal.removeEventListener("abort", stop);
    body.destroy();
  }
}

function listedObjects(
  entries: Array<{ Key?: string; Size?: number; LastModified?: Date }>,
) {
  return entries.map(({ Key, Size, LastModified }) => {
    if (!Key || Size === undefined || !LastModified)
      throw new Error("Missing local object evidence");
    return { key: Key, bytes: Size, modified: LastModified };
  });
}

export function s3OutputStore(
  client: S3Client,
  bucket: string,
): OutputStore & StreamingOutputStore & InventoryStore {
  return {
    async verifyUnversioned() {
      const result = await client.send(
        new GetBucketVersioningCommand({ Bucket: bucket }),
        { abortSignal: AbortSignal.timeout(4_000) },
      );
      if (result.Status !== undefined)
        throw new Error("Physical deletion requires an unversioned bucket");
    },
    async list(Prefix, MaxKeys) {
      const { Contents = [] } = await client.send(
        new ListObjectsV2Command({
          Bucket: bucket,
          Prefix,
          MaxKeys,
        }),
        { abortSignal: AbortSignal.timeout(4_000) },
      );
      return listedObjects(Contents);
    },
    async page(StartAfter, MaxKeys) {
      const result = await client.send(
        new ListObjectsV2Command({
          Bucket: bucket,
          StartAfter,
          MaxKeys,
        }),
        { abortSignal: AbortSignal.timeout(4_000) },
      );
      const objects = listedObjects(result.Contents ?? []);
      const next = result.IsTruncated ? objects.at(-1)?.key : undefined;
      if (result.IsTruncated && !next)
        throw new Error("Missing local inventory cursor");
      return { objects, next };
    },
    async remove(Key) {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key }), {
        abortSignal: AbortSignal.timeout(4_000),
      });
    },
    async put(Key, bytes, ContentType) {
      try {
        await client.send(
          new PutObjectCommand({
            Bucket: bucket,
            Key,
            Body: bytes,
            ContentType,
            IfNoneMatch: "*",
            ChecksumSHA256: createHash("sha256").update(bytes).digest("base64"),
          }),
          // A dialogue segment can be several MiB; scale like streamed output.
          {
            abortSignal: AbortSignal.timeout(
              outputTransferTimeoutMs(bytes.length),
            ),
          },
        );
      } catch (error) {
        if (
          !(error instanceof S3ServiceException) ||
          error.$metadata.httpStatusCode !== 412
        )
          throw error;
      }
    },
    async read(Key, maxBytes) {
      try {
        const { Body, ContentLength } = await client.send(
          new GetObjectCommand({ Bucket: bucket, Key }),
          {
            abortSignal: AbortSignal.timeout(outputTransferTimeoutMs(maxBytes)),
          },
        );
        if (!(Body instanceof Readable))
          throw new Error("Local object body is not readable");
        if (ContentLength === undefined || ContentLength > maxBytes) {
          Body.destroy();
          throw new Error("Local object exceeds read bound");
        }
        const chunks: Buffer[] = [];
        let total = 0;
        for await (const chunk of Body) {
          const bytes = Buffer.from(chunk);
          total += bytes.length;
          if (total > maxBytes)
            throw new Error("Local object exceeds read bound");
          chunks.push(bytes);
        }
        if (total !== ContentLength)
          throw new Error("Local object length differs from response");
        return Buffer.concat(chunks, total);
      } catch (error) {
        if (
          error instanceof S3ServiceException &&
          error.$metadata.httpStatusCode === 404
        )
          return undefined;
        throw error;
      }
    },
    async putStream(Key, body, { bytes, sha256 }, ContentType) {
      if (
        !Number.isSafeInteger(bytes) ||
        bytes < 1 ||
        !/^[a-f0-9]{64}$/.test(sha256)
      )
        throw new Error("Invalid streamed object evidence");
      // The SDK pipes a stream body without forwarding its errors, so a failed
      // body aborts the request itself. S3 then never sees the declared length
      // or checksum, and publishes nothing.
      const stop = new AbortController();
      let failure: { error: unknown } | undefined;
      async function* exact() {
        let sent = 0;
        for await (const chunk of body) {
          sent += chunk.length;
          if (sent > bytes)
            throw new Error("Streamed object exceeds its length");
          yield chunk;
        }
        if (sent !== bytes)
          throw new Error("Streamed object is shorter than its length");
      }
      const stream = Readable.from(exact(), {
        objectMode: false,
        highWaterMark: streamChunkBytes,
      });
      stream.once("error", (error) => {
        failure ??= { error };
        stop.abort(error);
      });
      try {
        // A stream cannot be replayed, and the SDK never retries a streamed
        // request; a failed put is restarted from the stored segments.
        await client.send(
          new PutObjectCommand({
            Bucket: bucket,
            Key,
            Body: stream,
            ContentLength: bytes,
            ContentType,
            IfNoneMatch: "*",
            ChecksumSHA256: Buffer.from(sha256, "hex").toString("base64"),
          }),
          {
            abortSignal: AbortSignal.any([
              stop.signal,
              AbortSignal.timeout(outputTransferTimeoutMs(bytes)),
            ]),
          },
        );
      } catch (error) {
        if (failure) throw failure.error;
        if (
          !(error instanceof S3ServiceException) ||
          error.$metadata.httpStatusCode !== 412
        )
          throw error;
      } finally {
        stream.destroy();
      }
      if (failure) throw failure.error;
    },
    async readStream(Key, maxBytes) {
      const signal = AbortSignal.timeout(outputTransferTimeoutMs(maxBytes));
      try {
        const { Body, ContentLength } = await client.send(
          new GetObjectCommand({ Bucket: bucket, Key }),
          { abortSignal: signal },
        );
        if (!(Body instanceof Readable))
          throw new Error("Local object body is not readable");
        if (ContentLength === undefined || ContentLength > maxBytes) {
          Body.destroy();
          throw new Error("Local object exceeds read bound");
        }
        return boundedBody(Body, ContentLength, maxBytes, signal);
      } catch (error) {
        if (
          error instanceof S3ServiceException &&
          error.$metadata.httpStatusCode === 404
        )
          return undefined;
        throw error;
      }
    },
  };
}

let opening:
  | Promise<OutputStore & StreamingOutputStore & InventoryStore>
  | undefined;
export function localOutputStore() {
  opening ??= localEmulatorConnection("host")
    .then((config) =>
      s3OutputStore(
        new S3Client({ ...config, forcePathStyle: true }),
        "film-local-assets",
      ),
    )
    .catch((error: unknown) => {
      opening = undefined;
      throw error;
    });
  return opening;
}

let deployedStore:
  | (OutputStore & StreamingOutputStore & InventoryStore)
  | undefined;
export async function deployedOutputStore() {
  const bucket = process.env.S3_BUCKET_NAME;
  if (!bucket) throw new Error("Output bucket unavailable");
  deployedStore ??= s3OutputStore(new S3Client({ maxAttempts: 1 }), bucket);
  return deployedStore;
}
