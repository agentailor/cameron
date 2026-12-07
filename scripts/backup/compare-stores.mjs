// Compares two object stores' buckets object by object: bytes, content type and content
// disposition. For moving files from MinIO to VersityGW (docs/DEPLOYING.md, "Upgrading"):
// `rclone copy --metadata` does the copy, this proves it. Read-only on both.
//
//   node scripts/backup/compare-stores.mjs --from cameron-ai-minio-prod --to cameron-ai-versitygw-prod
//
// Both containers must be running on one Docker network. Every object in --from must be in --to
// with identical bytes and metadata; extra objects in --to are reported, not failed.
import {
  GATEWAY_PORT,
  compareObjects,
  inspectContainer,
  parseArgs,
  readComposeImages,
  readObjects,
  requireLocalImage,
} from "./lib.mjs";

/** MinIO takes MINIO_ROOT_*, VersityGW ROOT_*; MinIO listens on 9000. */
function endpointOf(name, info) {
  const minio = info.env.MINIO_ROOT_USER !== undefined;
  return {
    host: name,
    user: minio ? info.env.MINIO_ROOT_USER : info.env.ROOT_ACCESS_KEY_ID,
    password: minio ? info.env.MINIO_ROOT_PASSWORD : info.env.ROOT_SECRET_ACCESS_KEY,
    port: minio ? 9000 : GATEWAY_PORT,
  };
}

async function main() {
  const { flags } = parseArgs(process.argv.slice(2));
  if (typeof flags.from !== "string" || typeof flags.to !== "string") {
    throw new Error(
      "Usage: compare-stores.mjs --from <container> --to <container> [--bucket name]",
    );
  }
  const bucket = String(flags.bucket ?? process.env.S3_BUCKET_NAME ?? "uploads");
  const [from, to] = await Promise.all([inspectContainer(flags.from), inspectContainer(flags.to)]);
  const network = from.networks.find((n) => to.networks.includes(n));
  if (!network) throw new Error(`${flags.from} and ${flags.to} share no Docker network.`);
  const images = await readComposeImages();
  await requireLocalImage(images.rclone);

  const read = (name, info) => readObjects({ images, network, bucket, ...endpointOf(name, info) });
  console.log(`Reading ${flags.from} and ${flags.to} (bucket ${bucket}) …`);
  const [before, after] = [await read(flags.from, from), await read(flags.to, to)];
  const problems = compareObjects(before, after);
  const known = new Set(before.map((o) => o.key));
  const extra = after.filter((o) => !known.has(o.key));
  if (extra.length > 0) console.log(`  note: ${extra.length} object(s) only in ${flags.to}.`);
  if (problems.length > 0) {
    throw new Error(`The stores differ:\n  ${problems.join("\n  ")}`);
  }
  console.log(
    `Identical: ${before.length} object(s) with the same bytes, content type and download filename.`,
  );
}

main().catch((error) => {
  console.error(`Compare failed: ${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
});
