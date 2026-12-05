# Deploying Cameron

The production stack is `docker compose --profile full up` (`compose.yaml`). It holds your real
financial records, so it is stricter than the dev stack: no default credentials, nothing but the
app reachable from the network, a refusal to start when misconfigured, a health check, and a
backup before every migration. The dev stack (`docker compose up -d`) keeps its convenient
defaults.

## What you must set

In `.env` (or the shell that runs compose):

| Variable                     | What it is                                                                                          |
| ---------------------------- | --------------------------------------------------------------------------------------------------- |
| `POSTGRES_PROD_PASSWORD`     | The production database password: letters and digits only (`openssl rand -hex 24`). Not `password`. |
| `S3_PROD_ACCESS_KEY_ID`      | The production MinIO root user. Not `minioadmin`.                                                   |
| `S3_PROD_SECRET_ACCESS_KEY`  | The production MinIO root password (8+ characters). Not `minioadmin`.                               |
| `CAMERON_SECRET_KEY`         | Encrypts stored MCP credentials: `openssl rand -base64 32`.                                         |
| `PROD_CAMERON_APP_URL`       | The address you open Cameron at. Defaults to `http://localhost:3200` ([APP_URL.md](APP_URL.md)).    |
| `CAMERON_OIDC_ISSUER`        | Owner sign-in: your OpenID Connect provider's issuer URL ([SIGN_IN.md](SIGN_IN.md)).                |
| `CAMERON_OIDC_CLIENT_ID`     | The OIDC client's id. Its redirect URI is `<app URL>/api/auth/callback`.                            |
| `CAMERON_OIDC_CLIENT_SECRET` | The OIDC client's secret.                                                                           |
| `CAMERON_OWNERS`             | The owner's email address (several: comma-separated). Only these can sign in.                       |

They are `PROD_`-named so the dev values in `.env` (`POSTGRES_PASSWORD=password`,
`S3_ACCESS_KEY_ID=minioadmin`) never reach production.

`POSTGRES_PROD_PASSWORD` goes into the app's database URL as is, so `/ + @ # % : ? &` or a space
would break it (base64 output has `/` and `+`): `prod-env-check` refuses anything outside
`A-Z a-z 0-9 . _ ~ -`.

Optional: `PROD_PORT` (the app's port, default **3200**), `RESEND_API_KEY` (email,
[CHANNELS.md](CHANNELS.md)), the model API keys, `CAMERON_OIDC_DISPLAY_NAME` (the sign-in button's
label), `CAMERON_TRUST_PROXY` (`true` behind a reverse proxy that sets `X-Forwarded-For`,
[SIGN_IN.md](SIGN_IN.md#behind-a-reverse-proxy-client-addresses)), and `CAMERON_API_DOCS` /
`CAMERON_ALLOW_STDIO` (`true` turns on the API docs / stdio MCP servers, both off in production,
[REQUEST_HARDENING.md](REQUEST_HARDENING.md#off-on-a-hosted-install)).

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
   `password`, an S3 credential missing or `minioadmin`, owner sign-in not configured
   (`CAMERON_OIDC_ISSUER`, `CAMERON_OIDC_CLIENT_ID`, `CAMERON_OIDC_CLIENT_SECRET` missing, or
   `CAMERON_OWNERS` empty or with an entry that isn't an email). It prints one error naming each variable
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
`healthy` or `unhealthy`. It is one of the few paths open without signing in
([SIGN_IN.md](SIGN_IN.md#what-stays-open)).

## Backup before migrating

The `migrate` service (`src/lib/database/migrateWithBackup.mjs`) compares drizzle's journal with
the migrations the database has applied, the way drizzle's migrator does. When one is pending
and the database has tables, it runs `pg_dump --clean --if-exists` into `./backups` (bind-mounted,
gitignored) as `cameron-premigrate-<UTC timestamp>.sql`, then runs `drizzle-kit migrate`. No
pending migration, no dump; an empty database, no dump. If the dump fails, nothing is migrated
and `web` does not start. Compose retries `migrate` at most 3 times (`restart: on-failure:3`), so
a dump that keeps failing stops rather than looping: read `docker compose --profile full logs
migrate`.

It lives in the migrate image (with `postgresql17-client`, the server's major version) rather than
in a separate service on the postgres image, because only the migrate step knows whether a
migration is pending, and one container decides and dumps with no handoff between services.

The dump is written readable by its owner only (root, inside the container). On Linux, read it
with `sudo`. Restore as in [AGENTS.md](../AGENTS.md#backing-up-the-production-database).
Uploaded files live in MinIO, not in the dump.

## Files nothing references

Cameron deletes an uploaded file once nothing references it any more: deleting a chat, a run's
transcript, a task or a transaction offers that thing's files for deletion, and each is deleted
only if no remaining thread, logged document, run write or memory still names it
([ARCHITECTURE.md](ARCHITECTURE.md#deleting-files)). Files left before that (uploads attached and
never sent, deletions from older versions) stay until you remove them:

```bash
pnpm files:orphans                      # dry run: lists them, deletes nothing
pnpm files:orphans --delete             # deletes them
pnpm files:orphans --min-age-hours=72   # only files older than 72 hours (default 24)
```

It runs from your clone and reads `DATABASE_URL` and the `S3_*` variables from the shell, then
`.env.local` and `.env`. Those point at the dev stack; for production, set them in the shell to
the production services, which listen on `127.0.0.1`:

```bash
DATABASE_URL="postgresql://user:$POSTGRES_PROD_PASSWORD@127.0.0.1:5546/mydb" S3_ENDPOINT=http://127.0.0.1:9102 S3_FORCE_PATH_STYLE=true S3_ACCESS_KEY_ID="$S3_PROD_ACCESS_KEY_ID" S3_SECRET_ACCESS_KEY="$S3_PROD_SECRET_ACCESS_KEY" pnpm files:orphans
```

In PowerShell (the variables last for that window only):

```powershell
$env:DATABASE_URL = "postgresql://user:<POSTGRES_PROD_PASSWORD>@127.0.0.1:5546/mydb"
$env:S3_ENDPOINT = "http://127.0.0.1:9102"
$env:S3_FORCE_PATH_STYLE = "true"
$env:S3_ACCESS_KEY_ID = "<S3_PROD_ACCESS_KEY_ID>"
$env:S3_SECRET_ACCESS_KEY = "<S3_PROD_SECRET_ACCESS_KEY>"
pnpm files:orphans
```

Close that window (or `Remove-Item Env:DATABASE_URL, Env:S3_*`) before running anything meant
for the dev stack.

- **It never touches a referenced file**: only `<uuid>.<ext>` keys the upload route mints are
  candidates, a file younger than the minimum age is skipped (it may be an attachment waiting for
  its message), and every candidate is checked against the references again just before it is
  deleted.
- **A deleted file can't be restored**, and a database backup doesn't include files. Run the dry
  run first and read the list; copy the bucket (MinIO console on 9103, or `mc mirror`) if in doubt.
- The app can keep running.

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
   - If it is still `password` (or has characters outside letters, digits and `._~-`), pick a
     new one with letters and digits only (`openssl rand -hex 24`) and change it inside the
     database first (a local connection in the
     container needs no password). `user` must be quoted, it is a reserved word:

     ```bash
     docker exec -it cameron-ai-db-prod psql -U user -d mydb -c '\password "user"'
     ```

     (or `-c "ALTER USER \"user\" WITH PASSWORD 'your-new-password';"`, which leaves it in your
     shell history). Then set `POSTGRES_PROD_PASSWORD` to the new password.

   - If you had already set a real `POSTGRES_PASSWORD` of letters and digits, set
     `POSTGRES_PROD_PASSWORD` to the same value.

4. **MinIO credentials.** Set `S3_PROD_ACCESS_KEY_ID` and `S3_PROD_SECRET_ACCESS_KEY`. MinIO
   takes its root credentials from the environment on every start: the new ones replace the old
   on the next start, the old ones stop working, and your bucket and files stay.
   (Checked on a scratch volume: after a restart with new credentials the old ones are refused,
   the bucket, its file and its private policy are unchanged.) Nothing to do inside MinIO.

5. **Port.** The app moves from 3100 to **3200**. Update bookmarks, any reverse proxy, and
   `PROD_CAMERON_APP_URL` if you set it to the old port. The MCP OAuth callback URL changes with
   it, and its path moved in v11 from `/api/oauth/callback` to `/api/mcp/oauth/callback`, so it
   is one update: `<PROD_CAMERON_APP_URL>/api/mcp/oauth/callback` (`/connections` shows it).
   Update it in every OAuth client you registered yourself; their tokens keep working (a refresh
   sends no redirect URI), only the next Connect needs it. Dynamically registered clients need
   nothing: one registered for another redirect URI is ignored and registered again on the next
   Connect. To keep 3100, set `PROD_PORT=3100`, but then don't run `pnpm dev` on 3100 at the same
   time.

6. **Images** are pinned now, never `latest`. MinIO is pinned by tag and digest to the image
   Docker already has, so it is used as is: nothing is pulled (see "MinIO" below). Don't run
   `docker compose pull` or `up --pull always`: the MinIO pull fails. Postgres moves from
   `17-alpine` to `17.12-alpine`, a minor upgrade on the same data directory (checked: a volume
   created by 17.5 starts on 17.12).

7. **Owner sign-in** (v11). Production no longer starts without it. Create an OIDC client at
   your provider with the redirect URI `<PROD_CAMERON_APP_URL>/api/auth/callback`, then set
   `CAMERON_OIDC_ISSUER`, `CAMERON_OIDC_CLIENT_ID`, `CAMERON_OIDC_CLIENT_SECRET` and
   `CAMERON_OWNERS` ([SIGN_IN.md](SIGN_IN.md)). The `migrate` service adds the `owner_session`
   table.

8. **Request hardening** (v11, [REQUEST_HARDENING.md](REQUEST_HARDENING.md)). Nothing to set, but
   two features are now off in production unless you turn them on:
   - `/api-docs` and `/api/openapi` answer 404. Set `CAMERON_API_DOCS=true` to keep them.
   - **Stdio MCP servers are not started.** They stay listed on `/connections` but can't be
     switched on, and the agent isn't offered them. Replace them with HTTP servers, or set
     `CAMERON_ALLOW_STDIO=true` if you trust each one with Cameron's own privileges.

   Every response now carries a Content Security Policy and other security headers, and a
   request that changes something must come from Cameron's own pages. A reverse proxy in front of
   Cameron must pass `Sec-Fetch-Site` and `Origin` through (most do by default) and shouldn't add
   its own CSP.

9. **Start**: `docker compose --profile full up -d --build`, then check that
   `docker compose --profile full ps` shows `web` as `healthy`, open Cameron and sign in.

## Images

Every image in `compose.yaml` and `compose.eval.yaml` carries an explicit release tag, and
Dependabot's `docker-compose` ecosystem proposes updates (`.github/dependabot.yml`), except
Postgres majors (a major upgrade needs a dump and restore, never a tag bump) and MinIO (below).

### MinIO

MinIO's upstream stopped publishing images and archived the project: the Docker Hub images are
gone and `quay.io/minio/*` refuses anonymous pulls (checked: its registry answers 401). Cameron is
pinned to the last official releases, by tag and by the digest of the copy that was in the local
cache, since nobody can pull them again to check:

- `quay.io/minio/minio:RELEASE.2025-09-07T16-13-09Z@sha256:14cea493d9a34af32f524e538b8346cf79f3321eff8e708c1e2960462bd8936e`
- `quay.io/minio/mc:RELEASE.2025-08-13T08-35-41Z@sha256:a7fe349ef4bd8521fb8497f55c6042871b2ae640607cf99d9bede5e9bdf11727`
  (the `mc` image built alongside that server release, on the same day; `mc --version` in it
  prints this release)

What that means:

- **The image is frozen and gets no security patches.** In production MinIO listens on
  `127.0.0.1` only, which limits who can reach it.
- **A fresh install needs `docker login quay.io` or an already-cached copy** of these images
  (`docker save` / `docker load` from a machine that has them). An existing install uses the copy
  it has.
- Dependabot does not track them: there is nothing left to track.
- Replacing MinIO is a separate, later decision. The app needs only the S3 API.
