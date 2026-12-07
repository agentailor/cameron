import { S3Client } from "@aws-sdk/client-s3";

/**
 * S3 client configured for the bundled VersityGW or any S3-compatible store (AWS S3, Cloudflare R2).
 * Configuration automatically switches based on environment variables. Throws without
 * credentials. `s3-client.ts` calls it at load; a module that must load without credentials
 * (one a tool module imports) calls it on first use instead.
 */
export function createS3Client(): S3Client {
  const accessKeyId = process.env.S3_ACCESS_KEY_ID;
  const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY;
  if (!accessKeyId || !secretAccessKey) {
    throw new Error(
      "S3 credentials are not configured. Please set both S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY environment variables.",
    );
  }
  return new S3Client({
    endpoint: process.env.S3_ENDPOINT,
    region: process.env.S3_REGION || "us-east-1",
    credentials: { accessKeyId, secretAccessKey },
    // CRITICAL: forcePathStyle must be true for VersityGW and other self-hosted stores, false for AWS S3
    forcePathStyle: process.env.S3_FORCE_PATH_STYLE === "true",
  });
}

export const BUCKET_NAME = process.env.S3_BUCKET_NAME || "uploads";
