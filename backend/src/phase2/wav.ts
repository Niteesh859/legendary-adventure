import { readFile } from "node:fs/promises";
import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { ApiError } from "../common/api-error.js";

export async function signWav(key: string, expiresIn = 300) {
  const local = process.env.LOCAL_PHASE2 === "true";
  const bucket = local ? "film-local-assets" : process.env.S3_BUCKET_NAME;
  if (!bucket || (!local && !process.env.AWS_LAMBDA_FUNCTION_NAME)) {
    throw new ApiError(503, "UNAVAILABLE", "File signer unavailable");
  }
  let credentials;
  if (local) {
    const ini = await readFile(
      "/emulator-home/.aws/emulator/9297/emulator_credentials",
      "utf8",
    );
    const accessKeyId = /^aws_access_key_id\s*=\s*(\S+)$/m.exec(ini)?.[1];
    const secretAccessKey = /^aws_secret_access_key\s*=\s*(\S+)$/m.exec(
      ini,
    )?.[1];
    if (!accessKeyId || !secretAccessKey)
      throw new ApiError(503, "UNAVAILABLE", "File signer unavailable");
    credentials = { accessKeyId, secretAccessKey };
  }
  const client = new S3Client(
    local
      ? {
          region: "ap-southeast-2",
          endpoint: "https://127.0.0.1:9297",
          forcePathStyle: true,
          credentials,
        }
      : {},
  );
  try {
    return await getSignedUrl(
      client,
      new GetObjectCommand({ Bucket: bucket, Key: key }),
      { expiresIn },
    );
  } finally {
    client.destroy();
  }
}
