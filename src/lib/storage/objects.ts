import { DeleteObjectCommand, ListObjectsV2Command, type S3Client } from "@aws-sdk/client-s3";
import { BUCKET_NAME, createS3Client } from "./s3-config";

/**
 * Deleting and listing stored objects, for the file cleanup. Its client is made on first use, so
 * this module loads without S3 credentials (tool modules reach it).
 */

let client: S3Client | null = null;
const s3 = () => (client ??= createS3Client());

/** Delete one object. Deleting a key that doesn't exist succeeds, as S3 does. */
export async function deleteFile(key: string): Promise<void> {
  await s3().send(new DeleteObjectCommand({ Bucket: BUCKET_NAME, Key: key }));
}

export interface ListedFile {
  key: string;
  lastModified?: Date;
  size?: number;
}

/** Every object in the bucket, page by page. */
export async function listFiles(): Promise<ListedFile[]> {
  const files: ListedFile[] = [];
  let token: string | undefined;
  do {
    const page = await s3().send(
      new ListObjectsV2Command({ Bucket: BUCKET_NAME, ContinuationToken: token }),
    );
    for (const o of page.Contents ?? []) {
      if (o.Key) files.push({ key: o.Key, lastModified: o.LastModified, size: o.Size });
    }
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  return files;
}
