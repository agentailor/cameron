# Moving production from MinIO to VersityGW

For a production stack that still runs MinIO (Cameron v10, and v11 before v11.0.1). A fresh install needs none
of this. The rest of running Cameron is in [DEPLOYING.md](DEPLOYING.md).

## Why VersityGW

Cameron's object store was MinIO. Its project was archived on 2026-04-25: no more images, no
security fixes, and the pinned image could no longer even be pulled for a new install. Cameron
needs a store it can keep running for years, on the owner's own machine, so it moved to
[VersityGW](https://github.com/versity/versitygw):

- **Open source and maintained**: Apache-2.0, with regular releases.
- **Your files stay files.** Its posix backend keeps each upload as a plain file in a directory,
  readable without any S3 tool. That fits "your data, your infrastructure" better than a format
  only the store understands.
- **Simpler backups.** The uploads become one `tar` archive of that directory, which keeps each
  file's content type and download filename. The old backup copied bytes and never checked them.
- **Safe by default**: it refuses to start without credentials, instead of falling back to a
  well-known default.
- **Small**: a 125 MB image, about 13 MiB of memory at idle.

Before switching, VersityGW passed the checks Cameron depends on: a private bucket, uploads with
content type and filename, listing, deletes, expiring signed links, large uploads, restarts, and
Cameron's own storage code.

## Moving the files

The app is unchanged: same `S3_*` variables, same bucket name, same S3 API. **A fresh install needs
none of this.** On an existing production stack, the uploaded files have to move across, with
their metadata (content type, download filename): a plain file copy loses it, and the old
`mc mirror` backup never checked it. Run this by hand, in order; nothing here is automatic and nothing deletes MinIO until the
last step.

The old stack keeps running while you copy: after you pull the new `compose.yaml`, the running
`cameron-ai-minio-prod` container is no longer in the file (Compose calls it an orphan and only
warns), so **never pass `--remove-orphans` until the last step**: it would delete it.

1. **Back up, with the version you are running now** (before `git pull`), and drill it. This
   backup is the old format: keep it until the move is done and a new one passes.

   ```bash
   # Any shell (bash or PowerShell)
   pnpm backup
   pnpm backup:restore backups/<that folder>
   ```

2. **Update the clone** (`git pull`). Your existing `S3_PROD_ACCESS_KEY_ID` and
   `S3_PROD_SECRET_ACCESS_KEY` carry over unchanged: they become VersityGW's root credentials.

3. **Stop the app** so nothing is written during the copy, and start only the new object store,
   on a temporary port (MinIO still holds 9102):

   ```bash
   # Linux / macOS (bash)
   docker compose --profile full stop web
   S3_PROD_API_PORT=9104 docker compose --profile full up -d versitygw-prod createbucket-prod
   ```

   ```powershell
   # Windows (PowerShell)
   docker compose --profile full stop web
   $env:S3_PROD_API_PORT = "9104"
   docker compose --profile full up -d versitygw-prod createbucket-prod
   ```

   `docker compose --profile full ps` should show `versitygw-prod` as `healthy`. Compose warns
   about the orphan `minio-prod`: expected.

4. **Copy the objects with their metadata**, store to store, in the pinned `rclone` image
   (the same one `createbucket-prod` uses, so Docker has it). Put your credentials in the shell
   first, then pass them by name so they stay off the command line:

   ```bash
   # Linux / macOS (bash)
   export RCLONE_CONFIG_OLD_ACCESS_KEY_ID=<S3_PROD_ACCESS_KEY_ID> RCLONE_CONFIG_OLD_SECRET_ACCESS_KEY=<S3_PROD_SECRET_ACCESS_KEY>
   export RCLONE_CONFIG_NEW_ACCESS_KEY_ID=<S3_PROD_ACCESS_KEY_ID> RCLONE_CONFIG_NEW_SECRET_ACCESS_KEY=<S3_PROD_SECRET_ACCESS_KEY>
   docker run --rm --network cameron-ai_default -e RCLONE_CONFIG_OLD_TYPE=s3 -e RCLONE_CONFIG_OLD_PROVIDER=Other -e RCLONE_CONFIG_OLD_ENDPOINT=http://minio-prod:9000 -e RCLONE_CONFIG_OLD_ACCESS_KEY_ID -e RCLONE_CONFIG_OLD_SECRET_ACCESS_KEY -e RCLONE_CONFIG_NEW_TYPE=s3 -e RCLONE_CONFIG_NEW_PROVIDER=Other -e RCLONE_CONFIG_NEW_ENDPOINT=http://versitygw-prod:7070 -e RCLONE_CONFIG_NEW_ACCESS_KEY_ID -e RCLONE_CONFIG_NEW_SECRET_ACCESS_KEY rclone/rclone:1.70.3@sha256:34c729127386abec1c610b2aa024e39b4498dc2b4a72a0798ae21fbdc1b0493b copy OLD:uploads NEW:uploads --metadata
   ```

   ```powershell
   # Windows (PowerShell)
   $env:RCLONE_CONFIG_OLD_ACCESS_KEY_ID = "<S3_PROD_ACCESS_KEY_ID>"; $env:RCLONE_CONFIG_OLD_SECRET_ACCESS_KEY = "<S3_PROD_SECRET_ACCESS_KEY>"
   $env:RCLONE_CONFIG_NEW_ACCESS_KEY_ID = "<S3_PROD_ACCESS_KEY_ID>"; $env:RCLONE_CONFIG_NEW_SECRET_ACCESS_KEY = "<S3_PROD_SECRET_ACCESS_KEY>"
   docker run --rm --network cameron-ai_default -e RCLONE_CONFIG_OLD_TYPE=s3 -e RCLONE_CONFIG_OLD_PROVIDER=Other -e RCLONE_CONFIG_OLD_ENDPOINT=http://minio-prod:9000 -e RCLONE_CONFIG_OLD_ACCESS_KEY_ID -e RCLONE_CONFIG_OLD_SECRET_ACCESS_KEY -e RCLONE_CONFIG_NEW_TYPE=s3 -e RCLONE_CONFIG_NEW_PROVIDER=Other -e RCLONE_CONFIG_NEW_ENDPOINT=http://versitygw-prod:7070 -e RCLONE_CONFIG_NEW_ACCESS_KEY_ID -e RCLONE_CONFIG_NEW_SECRET_ACCESS_KEY rclone/rclone:1.70.3@sha256:34c729127386abec1c610b2aa024e39b4498dc2b4a72a0798ae21fbdc1b0493b copy OLD:uploads NEW:uploads --metadata
   ```

   (If you set `S3_BUCKET_NAME`, use it in place of `uploads`.) It only reads from MinIO.

5. **Verify**: every object, byte for byte, with the same content type and download filename.
   It reads both stores and fails, naming each difference, if anything is off:

   ```bash
   # Any shell (bash or PowerShell)
   node scripts/backup/compare-stores.mjs --from cameron-ai-minio-prod --to cameron-ai-versitygw-prod
   ```

   Don't go on until it prints `Identical: …`. (Run it again after step 4 if the copy was
   interrupted: `rclone copy` skips what already matches.)

6. **Switch over.** Stop MinIO (stopped, not removed), then bring everything up so
   `versitygw-prod` is recreated on its normal port and `web` points at it. Use a new shell, so
   the `S3_PROD_API_PORT` from step 3 is gone:

   ```bash
   # Any shell (bash or PowerShell)
   docker stop cameron-ai-minio-prod
   docker compose --profile full up -d --build
   docker compose --profile full ps
   ```

   `web` should be `healthy`. Sign in, open an uploaded receipt (it should display, not
   download as plain text), upload a new one, then run `pnpm backup` and
   `pnpm backup:restore backups/<new folder>`: the first backup in the new format, and its drill
   checks every object's metadata.

   **Back out**, if something is wrong before step 7: `docker stop cameron-ai-versitygw-prod`,
   check out the previous release of the clone, `docker start cameron-ai-minio-prod`, then
   `docker compose --profile full up -d --build` so `web` is rebuilt against MinIO again. MinIO's
   volume has not been touched; files uploaded after the switch exist only in VersityGW.

7. **Remove MinIO** only after the new backup's drill has passed and you have run it for a while.
   This deletes the old copy of your files and can't be undone:

   ```bash
   # Any shell (bash or PowerShell)
   docker rm cameron-ai-minio-prod cameron-ai-createbuckets-prod-1
   docker volume rm cameron-ai_prod_minio_data
   ```

   The old image stays in Docker's cache (`docker image ls quay.io/minio/minio`) until you
   `docker image rm` it. Old backups in the MinIO-era format (`manifest.json` `"format": 1`) can
   still be restored by hand, with the release that made them.

**Dev stack**: nothing to move (dev data is disposable). Stop the old containers first or the
S3 port stays taken: `docker rm -f cameron-ai-minio cameron-ai-createbuckets-1`, then
`docker compose up -d`. Remove the old volume with `docker volume rm cameron-ai_minio_data`.
