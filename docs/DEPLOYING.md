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
| `S3_PROD_ACCESS_KEY_ID`      | The production object store (VersityGW) root user. A known default is refused.                      |
| `S3_PROD_SECRET_ACCESS_KEY`  | The production object store root password. A known default is refused.                              |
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
   `password`, an S3 credential missing or a known default (`minioadmin`, `rustfsadmin`, `admin`, `password`), owner sign-in not configured
   (`CAMERON_OIDC_ISSUER`, `CAMERON_OIDC_CLIENT_ID`, `CAMERON_OIDC_CLIENT_SECRET` missing, or
   `CAMERON_OWNERS` empty or with an entry that isn't an email). It prints one error naming each variable
   (and the compose variable that sets it), then exits with status 1. This also covers running the
   image without compose, or `pnpm start` on the host.

## Ports

| Service            | Published on                         |
| ------------------ | ------------------------------------ |
| Cameron (`web`)    | `${PROD_PORT:-3200}`, all interfaces |
| Postgres           | `127.0.0.1:5546`                     |
| S3 API (VersityGW) | `127.0.0.1:9102`                     |
| Phoenix            | `127.0.0.1:6016`                     |

Only the app is reachable from another machine; backups (`pg_dump`, `psql`) and S3 tools still
work from this one. Production is on **3200**, not dev's 3100: with both on 3100, a
dev link could reach the production container.

## Health

`GET /api/health` returns `200 {"ok":true,"version":"11.3.0"}` when the database answers a trivial
query within two seconds, `503 {"ok":false,"version":"11.3.0"}` otherwise, and nothing else: no
config, no data. `version` is the release the code is (`CAMERON_RELEASE`,
`src/lib/version.ts`), also shown at the bottom of the sidebar, so you can tell what runs without
shell access. It is not the `CAMERON_VERSION` in `.env`, which only picks an image tag (it can be
a commit while testing); the two agree on a release image. The
`web` service's compose `healthcheck` calls it with busybox `wget`, so `docker compose ps` shows
`healthy` or `unhealthy`. It is one of the few paths open without signing in
([SIGN_IN.md](SIGN_IN.md#what-stays-open)).

## Backup before migrating

The `migrate` service (`src/lib/database/migrateWithBackup.mjs`) compares drizzle's journal with
the migrations the database has applied, the way drizzle's migrator does. When one is pending
and the database has tables, it runs `pg_dump --clean --if-exists` into `./backups` (bind-mounted,
gitignored) as `cameron-premigrate-<UTC timestamp>.sql`, then runs `drizzle-kit migrate` from the
image's own files, so it needs no network beyond the database. No
pending migration, no dump; an empty database, no dump. If the dump fails, nothing is migrated
and `web` does not start. Compose retries `migrate` at most 3 times (`restart: on-failure:3`), so
a dump that keeps failing stops rather than looping: read `docker compose --profile full logs
migrate`.

It lives in the migrate image (with `postgresql17-client`, the server's major version) rather than
in a separate service on the postgres image, because only the migrate step knows whether a
migration is pending, and one container decides and dumps with no handoff between services.

The dump is written readable by its owner only (root, inside the container). On Linux, read it
with `sudo`. Restore it as in [Restoring production](#restoring-production). Uploaded files live
in the object store, not in the dump: [Backups](#backups) copies both.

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
# Linux / macOS (bash)
DATABASE_URL="postgresql://user:$POSTGRES_PROD_PASSWORD@127.0.0.1:5546/mydb" S3_ENDPOINT=http://127.0.0.1:9102 S3_FORCE_PATH_STYLE=true S3_ACCESS_KEY_ID="$S3_PROD_ACCESS_KEY_ID" S3_SECRET_ACCESS_KEY="$S3_PROD_SECRET_ACCESS_KEY" pnpm files:orphans
```

In PowerShell (the variables last for that window only):

```powershell
# Windows (PowerShell)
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
  run first and read the list; take a [backup](#backups) first if in doubt.
- The app can keep running.

## Backups

Cameron keeps your records in two stores, and a backup needs both: the database (every
transaction, thread, task run and setting) and the uploaded files in the object store (receipts, statements,
the CSVs you imported). `pnpm backup` copies both into one folder.

```bash
pnpm backup                 # the production stack
pnpm backup --stack dev     # the dev stack
```

Production is the default, and the first line it prints names the stack and its containers. It
needs Docker and Node 20+, nothing else: no `pnpm install` (it uses no dependencies), so
`node scripts/backup/backup.mjs` works the same from a fresh clone. The same command works in
PowerShell, bash and zsh.

It writes `backups/<stack>-<UTC time>/` (`backups/` is gitignored), readable by you only on
Linux and macOS:

| File            | What it is                                                                                                                                          |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `database.sql`  | `pg_dump --clean --if-exists` of the whole database, Cameron's tables and the conversation checkpoints.                                             |
| `files.tar`     | The object store's data volume as one tar archive, extended attributes included (see below).                                                        |
| `manifest.json` | When, which stack, the dump's and archive's SHA-256, its row count per table, and every object's size, SHA-256, content type and download filename. |

How it works, and why it is safe to run against a live stack:

- **Read-only.** `pg_dump` reads one consistent snapshot while the app keeps running, and the
  object store's volume is mounted read-only into the archiver. Nothing is stopped, restarted or
  written to the stack.
- **The files are the gateway's data directory, archived with GNU tar.** VersityGW's posix
  backend keeps each object as a plain file under its key and each object's metadata (content
  type, download filename, checksums) in the file's _extended attributes_. A copy that drops
  them (`cp -r`, a sync to a filesystem without xattrs) keeps every byte and serves every file as
  `text/plain`: the trial measured exactly that. So the archive is made with
  `tar --xattrs --xattrs-include='user.*' --format=posix`, which carries them inside the archive
  whatever filesystem it is stored on, in the pinned `debian` image (`backup-tar` in
  `compose.yaml`; busybox tar can't do it). The manifest lists every object as the S3 API
  serves it (the pinned `rclone`, hashing each object's bytes), so the drill below has something
  to compare metadata against.
- **Pinned images, pulled once if missing.** The dump runs inside the database container
  (`docker exec … pg_dump`), so it always matches the server's version. `rclone` and `debian` are
  read from `compose.yaml` by digest; `docker compose up` already pulled `rclone`, and the script
  pulls the `debian` one the first time.
- **No credentials to type.** The database and object store credentials are read from the running
  containers (`docker inspect`) and passed to `rclone` in its environment, never on a command
  line. It doesn't read `.env`.
- **One Node script rather than a script per shell**, because the dump has to reach the disk byte
  for byte: in Windows PowerShell, `docker exec … pg_dump > file.sql` re-encodes the output as
  UTF-16, which `psql` can't restore. Node writes the stream untouched, on every platform.
- A failed backup deletes its folder, so a folder with a `manifest.json` is a complete one.

A file deleted in Cameron since the backup comes back with a restore; a file uploaded since is
not in it (the archive is taken just after the manifest is read, so an upload in between is in the
archive only, which the drill tolerates). `CAMERON_SECRET_KEY` is not in the backup, and shouldn't be: keep it apart (stored MCP
credentials can't be read without it).

### The restore drill

A backup you haven't restored is a hope. `pnpm backup:restore` restores one into a **scratch
stack** and checks it:

```bash
pnpm backup:restore backups/production-20261205-102030
```

1. It checks the backup against its own manifest: the dump's hash and the archive's hash.
2. It starts a throwaway Postgres and a throwaway VersityGW from the images compose pins (no
   published port), restores the dump in one transaction, extracts the archive into a scratch
   volume and starts the gateway on it.
3. It compares every table's row count with the dump's and reads every object back through the
   gateway's S3 API, comparing **bytes, content type and download filename** with the manifest.
   A drill that checked bytes alone would pass a restore that lost the metadata.
4. It removes the scratch containers, their network and their volumes. `--keep` leaves them for
   a look around (`docker exec -it <name> psql …`) and prints how to remove them.

It ends with `Restore drill passed: …` or names each table and object that doesn't match, and exits
non-zero. `--into dev` restores into the dev stack instead, so you can open the restored data in
the app with `pnpm dev`; it **replaces** the dev database and the dev object store's files (the dev gateway is stopped while it extracts). It
refuses a backup of production unless you add `--allow-production-data`: the dev stack publishes
Postgres (5544) on every interface with the default `password` credential (and the S3 API on
loopback with `minioadmin`), so your real records would be on the network. Use the private scratch
drill for those.

**It never restores into production.** There is no flag for that: replacing production is the
steps below, run by hand.

### Restoring production

This replaces the production database with the backup's: everything written since is lost. That
includes the security log, which rolls back to the backup's point: events after it are lost, so
keep the current log (the fresh `pnpm backup` in step 1) if you need it. Run the drill on the
backup first, then:

1. **Back up what is there now**, in case you need it back: `pnpm backup`.
2. **Stop the app**, keeping the database running:

   ```bash
   docker compose --profile full stop web
   ```

3. **Restore the database**, in one transaction (a failure leaves it as it was). Replace
   `<folder>` with the backup's folder name. `docker cp` rather than a `<` redirect, which
   PowerShell doesn't have:

   ```bash
   docker cp backups/<folder>/database.sql cameron-ai-db-prod:/tmp/restore.sql
   docker exec cameron-ai-db-prod psql -U user -d mydb -v ON_ERROR_STOP=1 --single-transaction -q -f /tmp/restore.sql
   docker exec cameron-ai-db-prod rm /tmp/restore.sql
   ```

4. **Restore the files** by extracting the archive over the object store's volume, with the
   gateway stopped (the volume is `cameron-ai_prod_versity_data`; `<abs path>` is the full path of
   your clone, and the image is the `backup-tar` one in `compose.yaml`). This **replaces** the
   volume's contents:

   ```bash
   docker compose --profile full stop versitygw-prod
   docker run --rm --mount type=volume,src=cameron-ai_prod_versity_data,dst=/dst --mount type=bind,src=<abs path>/backups/<folder>,dst=/in,readonly debian:12.15-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e sh -c 'find /dst -mindepth 1 -delete && tar --xattrs --xattrs-include="user.*" -C /dst -xpf /in/files.tar'
   docker compose --profile full start versitygw-prod
   ```

   Don't extract with anything that drops extended attributes: every file would come back as
   `text/plain`.

5. **Start the app** and check it: `docker compose --profile full start web`, then
   `docker compose --profile full ps` shows `web` as `healthy`. Sign in and open a transaction
   list and an uploaded receipt.

The dump's `run_sql` grants name the `cameron_analytics` role, which lives outside the database
and already exists in production. On a brand-new Postgres, create it first
(`CREATE ROLE cameron_analytics NOLOGIN;`), as the drill does.

## Upgrading an existing production stack

Do these in order, from your clone, before `docker compose --profile full up --build`.

1. **Back up** the database and the files ([Backups](#backups)):

   ```bash
   pnpm backup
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

4. **Object store credentials.** Set `S3_PROD_ACCESS_KEY_ID` and `S3_PROD_SECRET_ACCESS_KEY`: they
   are VersityGW's root credentials, and a missing or default one stops production from
   starting. If this stack still runs MinIO (v10, and v11 before v11.0.1), the object store changed
   in this release: follow [MOVING_TO_VERSITYGW.md](MOVING_TO_VERSITYGW.md)
   before step 9.

5. **Port.** The app moves from 3100 to **3200**. Update bookmarks, any reverse proxy, and
   `PROD_CAMERON_APP_URL` if you set it to the old port. The MCP OAuth callback URL changes with
   it, and its path moved in v11 from `/api/oauth/callback` to `/api/mcp/oauth/callback`, so it
   is one update: `<PROD_CAMERON_APP_URL>/api/mcp/oauth/callback` (`/settings/connections` shows it).
   Update it in every OAuth client you registered yourself; their tokens keep working (a refresh
   sends no redirect URI), only the next Connect needs it. Dynamically registered clients need
   nothing: one registered for another redirect URI is ignored and registered again on the next
   Connect. To keep 3100, set `PROD_PORT=3100`, but then don't run `pnpm dev` on 3100 at the same
   time.

6. **Images** are pinned by tag and digest, never `latest`. Postgres moves from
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
   - **Stdio MCP servers are not started.** They stay listed on `/settings/connections` but can't be
     switched on, and the agent isn't offered them. Replace them with HTTP servers, or set
     `CAMERON_ALLOW_STDIO=true` if you trust each one with Cameron's own privileges.

   Every response now carries a Content Security Policy and other security headers, and a
   request that changes something must come from Cameron's own pages. A reverse proxy in front of
   Cameron must pass `Sec-Fetch-Site` and `Origin` through (most do by default) and shouldn't add
   its own CSP.

9. **Start**: `docker compose --profile full up -d --build`, then check that
   `docker compose --profile full ps` shows `web` as `healthy`, open Cameron and sign in.

## Images

Every image in `compose.yaml` and `compose.eval.yaml` carries an explicit release tag and its
digest, and Dependabot's `docker-compose` ecosystem proposes updates
(`.github/dependabot.yml`), except Postgres majors (a major upgrade needs a dump and restore,
never a tag bump).

The object store, `versity/versitygw` ([why](MOVING_TO_VERSITYGW.md#why-versitygw)), and the two helpers the backups use,
`rclone/rclone` and `debian` (GNU tar), are pinned the same way. A VersityGW update is a tag bump
on the same data: read its release notes, then run `pnpm backup` and the restore drill. Keep its
data on a Docker named volume: it stores each file's content type and download filename in
extended attributes, which a bind mount on a filesystem without them would lose.

## Releases and paused runs

`CAMERON_RELEASE` is bumped by hand in each release, and the release workflow fails the tag
unless it is `v` + that value (`scripts/check-release-tag.mjs`, tested), so the tag, the images
and the version Cameron reports cannot drift.

### Runs paused across an upgrade

Every checkpoint a run writes carries the release in its metadata (`cameronRelease`). When you
resume a run that paused on an approval (or a server question) after an upgrade, Cameron reads the
release from the thread's latest checkpoint; if it differs it logs `thread <id> resumes on release
<to>, paused on <from>` and the approval card says "Asked on v<from>, you're on v<to>".

An approved call then runs only if its arguments still fit the tool as it is now
(`src/lib/agent/pausedCallCheck.ts`). They don't when a value is no longer valid, a required one is
missing, or the tool no longer knows an argument: it would drop that one without a word and run
anyway, so you would have approved something else than what happened. Such a call isn't run. It goes
back to Cameron with the reason, along with the other calls of its step, and Cameron asks again with
the current arguments. The log says which call and why. A denial works as always. "Always allow" on
such a step grants nothing, or the call that replaces it would run unseen; its card offers it again.
If the release can't be read, the approval is refused and the run stays paused.

Not checked: a connected server's tools, which Cameron doesn't version, and a change in what an
argument means while its name and type stay the same. A pause written before releases were recorded
shows nothing and runs as it was asked.

## On another host

The stack above runs anywhere Docker does: a VPS, a home server, a cloud VM. What a host has to
provide, whatever it is:

- **One copy, always on.** The scheduler and run recovery assume one process per database. A
  platform that scales to zero, or that runs two copies during a deploy, doesn't fit.
- **The database**: `DATABASE_URL` reaching PostgreSQL 17, **as a superuser for migrations**. The
  `db-prod` container provides one. Most managed services don't (see below).
- **The files**: the `S3_*` variables reaching an S3-compatible store that keeps each object's
  content type and download filename.
- **The images**: built on the host (`--build`), or pulled. Each release publishes
  `ghcr.io/agentailor/cameron-web` and `cameron-migrate`, tagged with the release.
- **The secrets**: environment variables. Where they come from (`.env`, a secrets manager) is up to
  the host.

A small host shouldn't build Next.js. `compose.prebuilt.yaml` runs the published images instead,
and keeps the dev stack off a host that runs production only:

```bash
# Any shell (bash or PowerShell), with CAMERON_VERSION=<release> in .env
docker compose -f compose.yaml -f compose.prebuilt.yaml --profile full up -d
```

Set `CAMERON_IMAGE_REPO` to pull from your own registry instead (images pushed there as
`cameron-web` and `cameron-migrate`, same tags). Your host's own changes (a secrets manager,
memory limits) go in another overlay after these two, in your own repository: Cameron's
`compose.yaml` stays the same everywhere.

**A managed database: not yet.** Migration `0006_analytics_readonly_role` revokes `EXECUTE` on
`pg_catalog.set_config` from `PUBLIC`, so a `run_sql` query, running as the read-only
`cameron_analytics` role, can't call `set_config('role', …)` to switch back to the app's user. Only
a superuser can revoke it, and the migration checks the revoke took effect, refusing to continue
otherwise (`run this migration as a superuser`). Managed services generally give no superuser
(seen on Cloud SQL), so migrations stop there, on an empty database, before anything is written.
Keep Postgres in `db-prod` until `run_sql` connects as its own login role, which needs no superuser.

The backup is ready for that case already: point `DATABASE_URL` at the database from your overlay,
and drop `db-prod` or put a proxy in its place. `pnpm backup` notices the database isn't a Postgres
container of this stack and
dumps it with the pinned postgres image on the app's network, as the app's own user, using the
`sslmode` in `DATABASE_URL` when libpq understands it. It leaves object owners out (a managed
service owns some objects with its own admin role) and keeps grants. The restore drill is
unchanged. A provider's own backups come on top of this one, not instead.

## Hardening your install

What Cameron enforces itself is in the app and in `compose.yaml` ([SECURITY.md](SECURITY.md)).
What follows depends on the machine and network you run it on, so it is advice: nothing checks
it. Each item says why.

### Reach it over a private network, or behind TLS

**The strongest option is no public URL at all**: reach Cameron over a private network (a VPN or
an overlay network between your own devices) and leave its port closed to the internet. Nothing in
Cameron needs to be reachable from outside: the inbox polls for mail, and sign-in and MCP OAuth
callbacks come back through your own browser. Nobody can try to sign in to a page they can't reach.

**If it has a public URL, put a reverse proxy in front that terminates TLS**, and set
`PROD_CAMERON_APP_URL` to the `https://` address. Cameron reads the scheme from it: the session
cookie becomes `Secure` and `__Host-`, and responses carry HSTS
([REQUEST_HARDENING.md](REQUEST_HARDENING.md#security-headers)). Without TLS, the session cookie
and everything Cameron shows you cross the network in the clear. Then:

- Let only the proxy reach Cameron's port (`PROD_PORT`, published on every interface): a firewall
  rule, or the proxy on the same host.
- Set `CAMERON_TRUST_PROXY=true` only if that proxy appends `X-Forwarded-For`, so sign-in is
  rate-limited per address ([SIGN_IN.md](SIGN_IN.md#behind-a-reverse-proxy-client-addresses)).
- Pass `Sec-Fetch-Site` and `Origin` through and don't add a Content Security Policy of the
  proxy's own ([REQUEST_HARDENING.md](REQUEST_HARDENING.md)).

### Keep encrypted copies of the backups off this machine, and drill them

A backup on the same disk goes with the disk. Copy each `backups/` folder somewhere else, **encrypted
before it leaves**: it holds every record in the clear, and the off-host copy is the one you
control least. Any tool that encrypts on your side with a key you keep will do. Run `pnpm backup`
on a schedule (your system's task scheduler or cron), and the restore drill
([The restore drill](#the-restore-drill)) on a schedule too, on a copy you fetched back: a backup
nobody has restored is unproven. Keep `CAMERON_SECRET_KEY` and the OIDC client secret somewhere
other than the backups.

### Rotate `CAMERON_SECRET_KEY` by hand

The key encrypts only the credentials you give MCP servers: their env values, headers, OAuth
tokens, dynamic registrations and pre-registered clients ([OAUTH.md](OAUTH.md#token-storage-security)).
Nothing else uses it: sign-in sessions, the database and the files don't. There is one key and
no re-encryption step, so after a change the old values can't be opened: the server list on
`/settings/connections` fails to load (the API's error names `CAMERON_SECRET_KEY`), and the agent is
offered no connected server, until they are gone.

1. Back up (`pnpm backup`), and note each server's credentials you'll need again (the JSON tab on
   `/settings/connections` shows env values and headers; secrets and tokens you'll re-enter or re-authorize).
2. On `/settings/connections`, delete every server that holds a credential.
3. Set the new key (`openssl rand -base64 32`) and restart: `docker compose --profile full up -d`.
4. Add the servers again and Connect the OAuth ones.

If you already changed the key, clear the stored credentials as the database owner instead
(`docker exec -it cameron-ai-db-prod psql -U user -d mydb`), then re-enter them on `/settings/connections`:

```sql
UPDATE mcp_server SET env = NULL, headers = NULL, auth_tokens = NULL, client_info = NULL,
  oauth_client = NULL,
  oauth_status = CASE WHEN oauth_status = 'CONNECTED' THEN 'REQUIRED' ELSE oauth_status END;
```

Rotate when the key may have leaked (a copied `.env`, a shared screen), not on a calendar.

### Encrypt the host's disk

The database, the files, the traces, the container logs and `backups/` all sit on the host's disk
unencrypted: Cameron encrypts stored MCP credentials, not your records
([SECURITY.md](SECURITY.md#out-of-scope)). Full-disk encryption protects them on a lost or stolen
machine or a discarded drive. It does nothing while the machine is running and unlocked.

### Keep Phoenix private

Phoenix has no login, and a trace describes your finances: tool names, timings and token counts by
default, and with `PROD_OTEL_INSTRUMENTATION_GENAI_CAPTURE_MESSAGE_CONTENT=true` every message,
tool argument and tool result ([OBSERVABILITY.md](OBSERVABILITY.md#what-a-trace-contains)).
Production publishes it on `127.0.0.1:6016` only. Keep it that way: to look from another machine,
forward the port over SSH or your private network rather than publishing it. Leave content capture
off unless you are debugging, and turn it off again after. Traces live in `prod_phoenix_data` and
are not in `pnpm backup`. A new install deletes them after 90 days; an existing one keeps them until
you set that in Phoenix ([OBSERVABILITY.md](OBSERVABILITY.md#how-long-traces-are-kept)).

### Treat container logs as financial data

When a tool fails, the agent gets a short error and the full one goes to the server log, which is
the `web` container's output. An error can quote what the tool was working on: a query, a value,
a file name. Docker keeps that output on the host until the container is removed, so set your
Docker daemon's log rotation (the `json-file` driver's `max-size` and `max-file`), and don't ship
the logs to a third-party log service you wouldn't give the database to.

### Trim the security log by hand, if you want to

Cameron never deletes from the security log, and its triggers refuse `UPDATE`, `DELETE` and
`TRUNCATE` for every role ([SECURITY_LOG.md](SECURITY_LOG.md)). It grows by a few rows per sign-in
and approval. To keep, say, a year: back up (`pnpm backup`), open `psql` as the database owner
(`docker exec -it cameron-ai-db-prod psql -U user -d mydb`) and run the transaction in
[SECURITY_LOG.md](SECURITY_LOG.md#retention), which lifts the trigger, deletes and restores it in
one go. Cameron has no prune of its own on purpose: an app that can delete its log can be made to.

### Deleting everything

To remove Cameron and every record it holds: back up first if there is any chance you'll want it
(`pnpm backup`), then remove the production stack with its volumes (the database, the files and
the traces). **There is no undo.**

```bash
docker compose --profile full down -v
```

Then delete what lives outside those volumes: the `backups/` folder and any off-host copies, and
`.env`. Revoke what other services hold for it: the OIDC client at your provider, the model API
keys, the email provider's key, and the OAuth grants you gave connected MCP servers.
