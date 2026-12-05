import { BUCKET_NAME, createS3Client } from "./s3-config";

/** The shared client. Importing this module throws without S3 credentials. */
export const s3Client = createS3Client();

export { BUCKET_NAME };
