# Deploying Cameron

The production stack is `docker compose --profile full up` (`compose.yaml`). It holds your real
financial records, so it is stricter than the dev stack: no default credentials, nothing but the
app reachable from the network, a refusal to start when misconfigured, a health check, and a
backup before every migration. The dev stack (`docker compose up -d`) keeps its convenient
defaults.

## What you must set

In `.env` (or the shell that runs compose):

| Variable                    | What it is                                                                                       |
| --------------------------- | ------------------------------------------------------------------------------------------------ |
| `POSTGRES_PROD_PASSWORD`    | The production database password. Not `password`.                                                |
| `S3_PROD_ACCESS_KEY_ID`     | The production MinIO root user. Not `minioadmin`.                                                |
| `S3_PROD_SECRET_ACCESS_KEY` | The production MinIO root password (8+ characters). Not `minioadmin`.                            |
| `CAMERON_SECRET_KEY`        | Encrypts stored MCP credentials: `openssl rand -base64 32`.                                      |
| `PROD_CAMERON_APP_URL`      | The address you open Cameron at. Defaults to `http://localhost:3200` ([APP_URL.md](APP_URL.md)). |

They are `PROD_`-named so the dev values in `.env` (`POSTGRES_PASSWORD=password`,
`S3_ACCESS_KEY_ID=minioadmin`) never reach production.

Optional: `PROD_PORT` (the app's port, default **3200**), `RESEND_API_KEY` (email,
[CHANNELS.md](CHANNELS.md)), the model API keys.

## Refusing to start

Two checks, each listing every problem at once:

1. **Compose**: the one-shot `prod-env-check` service, which every production service waits on,
   exits non-zero when one of the three credentials above is unset or still the old default.
   Not `${VAR:?}`: compose interpolates every service whatever its profile, so a required
   variable there would break `docker compose up -d` for the dev stack too.
2. **The app**: with `NODE_ENV=production` (the Docker image), the server checks its environment
   before starting the scheduler, the inbox or the outbox (`src/lib/config/startupCheck.ts`,
   called first from `src/instrumentation.ts`): `CAMERON_SECRET_KEY` missing or malformed,
   `CAMERON_APP_URL` missing or invalid, `DATABASE_URL` missing or with the old password
   `password`, an S3 credential missing or `minioadmin`. It prints one error naming each variable
   (and the compose variable that sets it), then exits with status 1. This also covers running the
   image without compose, or `pnpm start` on the host.

## Ports

| Service         | Published on                         |
| --------------- | ------------------------------------ |
| Cameron (`web`) | `${PROD_PORT:-3200}`, all interfaces |
| Postgres        | `127.0.0.1:5546`                     |
| MinIO API       | `127.0.0.1:9102`                     |
| MinIO console   | `127.0.0.1:9103`                     |
| Phoenix         | `127.0.0.1:6016`                     |

Only the app is reachable from another machine; backups (`pg_dump`, `psql`) and the MinIO
console still work from this one. Production is on **3200**, not dev's 3100: with both on 3100, a
dev link could reach the production container.

## Health

`GET /api/health` returns `200 {"ok":true}` when the database answers a trivial query within two
seconds, `503 {"ok":false}` otherwise, and nothing else: no versions, no config, no data. The
`web` service's compose `healthcheck` calls it with busybox `wget`, so `docker compose ps` shows
`healthy` or `unhealthy`.

## Backup before migrating

The `migrate` service (`src/lib/database/migrateWithBackup.mjs`) compares drizzle's journal with
the migrations the database has applied, the way drizzle's migrator does. When one is pending
and the database has tables, it runs `pg_dump --clean --if-exists` into `./backups` (bind-mounted,
gitignored) as `cameron-premigrate-<UTC timestamp>.sql`, then runs `drizzle-kit migrate`. No
pending migration, no dump; an empty database, no dump. If the dump fails, nothing is migrated
and `web` does not start.

It lives in the migrate image (with `postgresql17-client`, the server's major version) rather than
in a separate service on the postgres image, because only the migrate step knows whether a
migration is pending, and one container decides and dumps with no handoff between services.

The dump is written readable by its owner only (root, inside the container). On Linux, read it
with `sudo`. Restore as in [AGENTS.md](../AGENTS.md#backing-up-the-production-database).
Uploaded files live in MinIO, not in the dump.

## Upgrading an existing production stack

Do these in order, from your clone, before `docker compose --profile full up --build`.

1. **Back up**:

   ```bash
   docker exec cameron-ai-db-prod pg_dump -U user -d mydb --clean --if-exists \
     > backups/cameron-$(date +%Y%m%d-%H%M%S).sql
   ```

2. **Stop the app** (keeps the data): `docker compose --profile full stop web`.

3. **Database password.** Postgres sets `POSTGRES_PASSWORD` only when it creates the volume, so
   your existing `prod_db_data` keeps the password it was created with (`password` unless you set
   `POSTGRES_PASSWORD` before the first start). Changing the variable alone locks the app out.
   - If it is still `password`, change it inside the database first (a local connection in the
     container needs no password). `user` must be quoted, it is a reserved word:

     ```bash
     docker exec -it cameron-ai-db-prod psql -U user -d mydb -c '\password "user"'
     ```

     (or `-c "ALTER USER \"user\" WITH PASSWORD 'your-new-password';"`, which leaves it in your
     shell history). Then set `POSTGRES_PROD_PASSWORD` to the new password.

   - If you had already set a real `POSTGRES_PASSWORD`, set `POSTGRES_PROD_PASSWORD` to the same
     value.

4. **MinIO credentials.** Set `S3_PROD_ACCESS_KEY_ID` and `S3_PROD_SECRET_ACCESS_KEY`. MinIO
   takes its root credentials from the environment on every start: the new ones replace the old
   on the next start, the old ones stop working, and your bucket and files stay.
   (Checked on a scratch volume: after a restart with new credentials the old ones are refused,
   the bucket, its file and its private policy are unchanged.) Nothing to do inside MinIO.

5. **Port.** The app moves from 3100 to **3200**. Update bookmarks, any reverse proxy, and
   `PROD_CAMERON_APP_URL` if you set it to the old port. The OAuth callback URL changes with it
   (`/connections` shows the new one): update it in every OAuth client you registered, or sign-in
   to those MCP servers fails. To keep 3100, set `PROD_PORT=3100`, but then don't run `pnpm dev`
   on 3100 at the same time.

6. **Images** are pinned now, never `latest`. MinIO's can no longer be pulled anonymously (below),
   so give the copies you already have their pinned names first. Check they are the expected
   releases (`docker inspect --format '{{index .Config.Labels "version"}}' quay.io/minio/minio:latest`
   prints `RELEASE.2025-09-07T16-13-09Z`; `docker run --rm quay.io/minio/mc:latest --version`
   prints `RELEASE.2025-08-13T08-35-41Z`), then:

   ```bash
   docker tag quay.io/minio/minio:latest quay.io/minio/minio:RELEASE.2025-09-07T16-13-09Z
   docker tag quay.io/minio/mc:latest quay.io/minio/mc:RELEASE.2025-08-13T08-35-41Z
   ```

   Compose pulls only a missing image, so it uses these. Postgres moves from `17-alpine` to
   `17.12-alpine`, a minor upgrade on the same data directory (checked: a volume created by
   17.5 starts on 17.12).

7. **Start**: `docker compose --profile full up -d --build`, then check that
   `docker compose --profile full ps` shows `web` as `healthy`.

## Images

Every image in `compose.yaml` and `compose.eval.yaml` carries an explicit release tag, and
Dependabot's `docker-compose` ecosystem proposes updates (`.github/dependabot.yml`), except
Postgres majors: a major upgrade needs a dump and restore, never a tag bump. Dependabot can't read
the MinIO tags either (below), so those stay where they are.

### MinIO

Upstream no longer publishes MinIO images. Docker Hub's `minio/minio` and `minio/mc` were
deleted in September 2026, the project was archived in April 2026, and `quay.io/minio/*` now
refuses anonymous pulls (checked: its registry answers 401). The last published releases are
pinned: `quay.io/minio/minio:RELEASE.2025-09-07T16-13-09Z` and
`quay.io/minio/mc:RELEASE.2025-08-13T08-35-41Z`.

What that means:

- **An existing install keeps working** from the images Docker already has (tag them, step 6
  above). A new machine can't pull them anonymously: it needs a copy of the images
  (`docker save` / `docker load`), or reportedly a `docker login quay.io` (not verified here).
- **They get no more security fixes.** MinIO listens on `127.0.0.1` only in production, which
  limits who can reach it, but not what a local process can do.
- **Replacing it is its own change**: a community fork such as `pgsty/minio` (a drop-in on the
  same data, but a third-party binary over your files) or another S3-compatible store (Garage,
  SeaweedFS), which means copying the bucket. The app needs only the S3 API, so either works
  without code changes.
