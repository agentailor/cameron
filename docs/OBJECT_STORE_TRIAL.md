# Object store trial: VersityGW vs RustFS (replacing MinIO)

> **Decision (2026-12-07): VersityGW adopted.** This file is the record of the trial and the
> reasons; the replacement landed with it (`compose.yaml`, `scripts/backup/`,
> [DEPLOYING.md](DEPLOYING.md#moving-production-from-minio-to-versitygw)). The trial files
> (`compose.s3-trial.yaml`, `scripts/s3-trial/`) live on the trial branch only; their
> metadata-aware check became the restore drill.

Trial date: 2026-12-07. A spike: nothing in `compose.yaml`, `scripts/backup/` or the other docs
changed. MinIO's repo was archived on 2026-04-25 and the pinned image can't be pulled again
([DEPLOYING.md](DEPLOYING.md)), so the owner needs a self-hosted replacement before moving to a
VPS. Cameron uses plain S3 (AWS SDK v3): `PutObject`, multipart `Upload`, `GetObject`,
`DeleteObject`, `ListObjectsV2` (in `src/lib/storage/objects.ts`, the orphan cleanup), one
presigned GET, path-style addressing, keys `<uuid>.<ext>`, and it **serves `Content-Type` and
`Content-Disposition` from the store** (`/api/files/[key]`), so object metadata matters.

## What was tested

Docker Desktop 28.3.3 on Windows 11 (WSL2 backend), in the isolated project `cameron-s3trial`
(`compose.s3-trial.yaml`, ports 9210-9222, own volumes, torn down with `down -v` afterwards).
Production, Langfuse and every other container were left alone.

| Candidate | Image (pinned by tag)       | Version | Image size | Mode                     |
| --------- | --------------------------- | ------- | ---------- | ------------------------ |
| VersityGW | `versity/versitygw:v1.12.0` | 1.12.0  | 125 MB     | `posix /data`            |
| RustFS    | `rustfs/rustfs:1.0.7`       | 1.0.7   | 501 MB     | single node, one `/data` |
| (rclone)  | `rclone/rclone:1.70.3`      | 1.70.3  | 108 MB     | RustFS backup only       |

Scripts, run with `tsx` and the same client options as `src/lib/storage/s3-config.ts`:

- `scripts/s3-trial/check.mts` (`check` / `seed` / `verify`): SDK-level checks.
- `scripts/s3-trial/app-code.mts`: Cameron's **own** `src/lib/storage` code (`uploadFile`,
  `openFile`, `getFile`, `getPresignedUrl`, `listFiles`, `deleteFile`) against the store.

## Results

Both candidates passed every S3 check, identically.

| Check                                                                                         | VersityGW                                                                       | RustFS                                                                          |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Create bucket                                                                                 | pass                                                                            | pass                                                                            |
| Private bucket: anonymous GET and anonymous list refused                                      | 403 / 403                                                                       | 403 / 403                                                                       |
| Wrong credentials (`minioadmin`) refused                                                      | 403                                                                             | 403                                                                             |
| Put with `ContentType` + UTF-8 `ContentDisposition`; Get round-trips bytes, type, disposition | pass                                                                            | pass                                                                            |
| HeadObject                                                                                    | pass                                                                            | pass                                                                            |
| ListObjectsV2, paginated (`MaxKeys` 2, continuation token), key/size/lastModified             | pass                                                                            | pass                                                                            |
| DeleteObject (missing key succeeds; deleted key is `NoSuchKey`)                               | pass                                                                            | pass                                                                            |
| Presigned GET (`getSignedUrl`, SDK v3) fetched with plain `fetch`                             | pass                                                                            | pass                                                                            |
| Presigned URL expires (2 s URL, 403 after 4.5 s) and a tampered key is refused                | pass                                                                            | pass                                                                            |
| 300 KB PDF, 450 KB PNG, `<uuid>.<ext>` keys; 12 MB multipart via `lib-storage`                | pass                                                                            | pass                                                                            |
| Cameron's own storage code (8 checks in `app-code.mts`)                                       | 8/8                                                                             | 8/8                                                                             |
| Survives `docker compose restart` (all seeded objects, bytes and types)                       | pass                                                                            | pass                                                                            |
| Credentials from env, no defaults                                                             | **pass**: refuses to start ("root user access and secret key must be provided") | **no**: warns and falls back to `rustfsadmin` / `rustfsadmin`, which then works |
| Idle memory (`docker stats`, after the checks and a restart)                                  | ~13 MiB                                                                         | ~38-44 MiB                                                                      |
| Image size                                                                                    | 125 MB                                                                          | 501 MB                                                                          |
| Runs as                                                                                       | root                                                                            | uid 10001 (`rustfs`)                                                            |

Not run: pointing `pnpm dev` at the stores. It needs the dev Postgres, which is part of the
`cameron-ai` compose project this trial was told to stay out of; `app-code.mts` exercises the
same storage modules the upload route uses instead.

## Backup round-trip

### VersityGW: the backup is a directory copy, if extended attributes travel with it

The posix backend maps `bucket/key` to `<root>/<bucket>/<key>`: objects are plain files you can
`ls`. Object **metadata lives in extended attributes** (`user.content-type`, `user.etag`,
`user.content-disposition`, checksums, multipart metadata), and the bucket's ACL/owner in `user.acl`
and `user.ownership` on the bucket directory. Beside the data it keeps `.vgwlocks/` (root) and
`.sgwtmp/` (inside the bucket, multipart parts). So a copy that drops xattrs keeps the bytes and
**loses the content type**.

Each copy went into a fresh volume, a new gateway started on it, and every object (bytes by
SHA-256, `Content-Type`, `Content-Disposition`) plus the listing was checked:

| Copy method                                                                                                  | Result                                                                                                          |
| ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| `cp -r` (no xattrs)                                                                                          | bytes and listing OK; **every object came back as `text/plain; charset=utf-8`**. A PDF would no longer display. |
| `cp -a` (GNU coreutils, keeps xattrs)                                                                        | all objects, types and dispositions OK                                                                          |
| `cp -a` out to a Windows bind mount and back                                                                 | OK here, only because Docker Desktop's drvfs mount stores xattrs as NTFS EAs; don't rely on it                  |
| `tar --xattrs --xattrs-include='user.*' --format=posix` to a file on the host, extracted into a fresh volume | all OK                                                                                                          |

The archive form is the one to use: a single file survives any destination filesystem (NTFS, an
rclone/S3 remote, another host) because tar carries the xattrs in its PAX headers. A copy made
while the gateway runs holds every completed object (uploads go through `O_TMPFILE`, so a
half-written object isn't visible); the restore drill should still stop the gateway first.

### RustFS: no directory copy, so an S3-level mirror

RustFS stores each object as a directory holding `xl.meta` plus a data part (erasure-coding
layout, even on one disk). That is not a usable plain-file backup; the backup has to go through
the S3 API, as it does with MinIO today. Used the pinned `rclone` image on the trial network:

| Path                                                                                               | Result                                                                                                                                                                                       |
| -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rclone copy SRC:uploads /dir` then `/dir` -> fresh RustFS (the shape of `mc mirror` out and back) | bytes + listing OK; **Content-Disposition lost** on 4 objects (the filename a download offers), content type re-guessed from the extension (`text/csv; charset=utf-8` instead of `text/csv`) |
| `rclone copy SRC:uploads DST:uploads --metadata` (S3 to S3)                                        | everything OK: bytes, type, disposition                                                                                                                                                      |

So the existing script's shape (bucket -> directory -> bucket) is still lossy on metadata, as the
MinIO one is (its manifest hashes bytes only), while keeping metadata needs a direct S3-to-S3
copy or a tool that stores it (rclone has no sidecar format). That is a gap to fix at replacement
time, not a trial failure.

## Surprises

- **RustFS accepts a missing credential**: only a warning, then the published default
  `rustfsadmin`. Cameron's rule is "refuses to start without real credentials", so the
  `prod-env-check` service would have to cover it (as it does for `minioadmin`), and the app's
  `startupCheck.ts` would need `rustfsadmin` in its refused list.
- RustFS is 4x the image size and ~3x the idle memory of VersityGW, still small in absolute terms.
- VersityGW has no `/health` unless started with `--health /health` (404 otherwise); the image has
  `wget` and `nc` for a healthcheck. RustFS answers `/health` out of the box and has `curl`.
- VersityGW runs as root in its image and needs the volume to support xattrs (Docker named
  volumes on Linux ext4/xfs do; a bind mount on a filesystem without xattrs would break it
  at startup or silently lose metadata). RustFS runs as uid 10001.
- Nothing about presigned URLs, which was the main worry: both work with SDK v3 unchanged.

## Recommendation: adopt VersityGW

Both do the job and neither needed any app change (`forcePathStyle: true`, same env). VersityGW
wins because:

1. **The data stays a directory of ordinary files** under owner control. The owner can inspect,
   `rsync`, restore or even read a PDF with no S3 tooling, which fits "your data, your
   infrastructure" better than an erasure-coded `xl.meta` layout.
2. **Backup becomes simple**: the MinIO-specific `mc mirror` + credential extraction in
   `scripts/backup/` turns into one `tar --xattrs` of the volume, and a restore is an extract.
   Metadata (type, filename) is preserved in the archive, which the MinIO path did not do.
3. It **refuses to start without credentials**, is a quarter of the size and a third of the memory.

The cost: the backup must carry xattrs (a plain `cp -r` silently turns every file into
`text/plain`), so the restore drill has to check content types, not just bytes (`verify` in
`check.mts` does). RustFS stays the fallback; it would be fewer changes in compose but needs the
credential guard added and keeps the S3-mirror backup (with `--metadata` to stop losing
filenames).

## What the real replacement involves (VersityGW)

Separate piece of work; not done here.

- **`compose.yaml`**: replace `minio` / `minio-prod` (and their `mc` init containers that create
  the bucket and set it private) with `versitygw` services: `command: ["posix", "/data"]`,
  `--health /health`, root credentials from env, a named volume per stack (`versity_data`,
  `prod_versity_data`; keep the dev and production sets disjoint as today), pinned
  `versity/versitygw:v1.12.0` by tag (and digest, as the repo does for `node`). The bucket is just a
  directory: it still needs creating once (`CreateBucket` through a one-shot init that uses the
  SDK or a pinned `aws`/`rclone` image) and is private by default (no ACL grants). Keep the
  ports on `127.0.0.1`.
- **Credentials**: keep `S3_PROD_ACCESS_KEY_ID` / `_SECRET_ACCESS_KEY` and the `prod-env-check`
  rule; drop the "MinIO root user" wording. The app's env (`S3_*`, `S3_FORCE_PATH_STYLE=true`) is
  unchanged.
- **`scripts/backup/`**: `backup.mjs` replaces `mc mirror` with a `tar --xattrs --xattrs-include='user.*'
--format=posix` of the volume into `files.tar` (a debian-slim or alpine+`tar` image, pinned,
  read-only mount); `restore.mjs` extracts it into a fresh volume and the drill starts a scratch
  gateway on it. The manifest keeps per-file SHA-256 and should also record each object's
  content type, checked on restore. `lib.mjs`'s `mc` host helper goes away.
- **Docs to update**: `DEPLOYING.md` (MinIO section, ports, backing up, the pinned-digest note,
  restoring production), `AGENTS.md` (two stacks table, storage section, ports), `README`,
  `.env.example`, `SECURITY.md` if it names MinIO, `ARCHITECTURE.md` (deleting files, if it
  names it), the orphan-files notes. The MinIO console (9101/9103) disappears; VersityGW has an
  optional WebUI, off by default and not needed.
- **Migrating existing data** (the owner's current MinIO volume): the old image can't be pulled
  again, so copy objects out of the running `minio-prod` container with its own bundled tooling or
  the S3 API (`rclone copy minio:uploads versity:uploads --metadata`) **before** removing it.
  This is the one irreversible step; back up first (`pnpm backup`).
