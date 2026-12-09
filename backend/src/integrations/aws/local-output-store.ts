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
import type { OutputStore } from "../../modules/jobs/mock-output.js";
import type { InventoryStore } from "../../modules/jobs/storage-inventory.js";
import { localEmulatorConnection } from "./local-generation-queue.js";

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
): OutputStore & InventoryStore {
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
          { abortSignal: AbortSignal.timeout(4_000) },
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
          { abortSignal: AbortSignal.timeout(4_000) },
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
  };
}

let opening: Promise<OutputStore & InventoryStore> | undefined;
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

let deployedStore: (OutputStore & InventoryStore) | undefined;
export async function deployedOutputStore() {
  const bucket = process.env.S3_BUCKET_NAME;
  if (!bucket) throw new Error("Output bucket unavailable");
  deployedStore ??= s3OutputStore(new S3Client({ maxAttempts: 1 }), bucket);
  return deployedStore;
}
