# AGENTS.md

This file provides guidance to AI coding agents when working with code in this repository.

## Essential Development Commands

```bash
# PRODUCTION — the whole app on 3200, its own Postgres (5546) + VersityGW (S3 on 9102), loopback only.
# This stack holds REAL FINANCIAL DATA. See "Two stacks" below before tearing it down.
docker compose --profile full up

# DEV dependencies (contributor path) — Postgres `mydb_dev` (5544), VersityGW (S3 on 9100). Disposable.
docker compose up -d
pnpm install
pnpm db:migrate               # Apply pending Drizzle migrations

# Development
pnpm dev                      # Next.js with Turbopack, bound to 127.0.0.1 (http://localhost:3100)
pnpm build                    # Production build (needs Postgres up — collects API route data)
pnpm lint                     # ESLint, flat config (eslint.config.mjs); errors fail CI, warnings don't
pnpm format                   # Prettier formatting
pnpm format:check             # Check formatting

# Tests (free, offline — no DB, no model, no API keys)
pnpm test                     # Vitest, run once
pnpm test:watch               # Vitest, watch mode

# Database (Drizzle)
pnpm db:generate              # Generate a migration after editing schema.ts
pnpm db:migrate               # Apply pending migrations
pnpm db:push                  # Push schema directly (dev convenience, no migration file)
pnpm db:pull                  # Introspect an existing DB into schema
pnpm db:studio                # Database UI

# Files
pnpm files:orphans            # List uploads nothing references (dry run); --delete removes them

# Backups (both stores: database + uploaded files) — see "Backing up" below
pnpm backup                   # PRODUCTION by default; --stack dev for the dev stack
pnpm backup:restore <folder>  # restore drill into a scratch stack; --into dev

# File Storage
# S3 API (VersityGW, no console): http://localhost:9100
```

## Two stacks: dev is disposable, `--profile full` is production

`compose.yaml` defines **two stacks that share no data**. The separation is physical — separate
services, separate named volumes — not a naming convention.

|              | Default (`up -d`)                               | `--profile full`                                                                     |
| ------------ | ----------------------------------------------- | ------------------------------------------------------------------------------------ |
| App          | on the host, `pnpm dev`, 3100                   | `web`, **3200** (`PROD_PORT`), healthcheck on `/api/health`                          |
| Postgres     | `db` → `mydb_dev`, port 5544                    | `db-prod` → `mydb`, **127.0.0.1:5546**                                               |
| Object store | `versitygw`, 127.0.0.1:9100                     | `versitygw-prod`, **127.0.0.1:9102**                                                 |
| Phoenix      | `phoenix`, 6006 (only with `--profile tracing`) | `phoenix-prod`, **127.0.0.1:6016**                                                   |
| Credentials  | defaults (`password`, `minioadmin`)             | **required**: `POSTGRES_PROD_PASSWORD`, `S3_PROD_ACCESS_KEY_ID`/`_SECRET_ACCESS_KEY` |
| Migrations   | `pnpm db:migrate`                               | `migrate` service, `pg_dump` into `./backups` first when one is pending              |
| Volumes      | `db_data`, `versity_data`, `phoenix_data`       | `prod_db_data`, `prod_versity_data`, `prod_phoenix_data`                             |
| Contents     | seed/scratch data                               | **real financial records and their traces**                                          |

**Production refuses to start when misconfigured**, twice: the compose service `prod-env-check`
(every production service waits on it) fails on a missing or default credential, and the app
(`NODE_ENV=production`) exits before starting anything when `CAMERON_SECRET_KEY`,
`CAMERON_APP_URL`, `DATABASE_URL`, the S3 credentials or owner sign-in (`CAMERON_OIDC_*`,
`CAMERON_OWNERS`) are missing, invalid or the old defaults (`src/lib/config/startupCheck.ts`, first
thing in `src/instrumentation.ts`). Each lists every problem at once. Not `${VAR:?}` in compose: compose interpolates
every service whatever its profile, so it would break the dev stack. Every image is pinned to a
release tag, never `latest`. Full detail and the upgrade steps: [docs/DEPLOYING.md](docs/DEPLOYING.md).
Each release also publishes `ghcr.io/agentailor/cameron-web` and `cameron-migrate` (`.github/workflows/release.yml`);
`compose.prebuilt.yaml` runs them on a production-only host, and a host's own choices go in a further overlay in
its own repository ([On another host](docs/DEPLOYING.md#on-another-host)). `pnpm backup` also dumps a database that
isn't a container of the stack, through the app's `DATABASE_URL`.

**`docker compose down -v` deletes named volumes.** Because the volume sets are disjoint, a `-v`
teardown of the dev stack cannot reach production. Removing production data requires naming that
stack explicitly:

```bash
docker compose down                        # stop dev, keep data
docker compose down -v                     # DESTROY dev data (safe — dev only)
docker compose --profile full down         # stop production, KEEP data  ← the safe one
docker compose --profile full down -v      # DESTROYS REAL FINANCIAL DATA — back up first
```

Treat the production stack as irreplaceable: never run `-v` against `--profile full`, and never
assume rows you did not create are disposable. Back up before anything destructive — a volume
deletion is immediate and has no undo.

**Live-test against the dev stack** (`pnpm dev` → `mydb_dev`), never against `--profile full`.

### Backing up the production database

Before any migration, teardown, or destructive experiment, back up **both stores** (the database
and the uploaded files in `prod_versity_data`; a `pg_dump` alone misses the files):

```bash
pnpm backup                         # PRODUCTION (the default; it says so). Read-only on the stack.
pnpm backup --stack dev             # the dev stack
pnpm backup:restore backups/<folder>             # restore drill into a SCRATCH stack, checked
pnpm backup:restore backups/<folder> --into dev  # into the dev stack (replaces mydb_dev)
```

`scripts/backup/` is plain Node with no dependencies (`node scripts/backup/backup.mjs` works
before `pnpm install`): `pg_dump` runs inside the database container, the files are copied by
`tar --xattrs --xattrs-include='user.*' --format=posix` of the gateway's data volume (read-only mount,
pinned `debian` image): VersityGW keeps each object's content type and download filename in
extended attributes, which a plain copy drops and which turn every file into `text/plain`.
Credentials come from the containers via `docker inspect`. It writes `backups/<stack>-<UTC>/`
(`database.sql`, `files.tar`, `manifest.json` with hashes, per-table row counts from the dump and
every object's SHA-256, content type and content disposition read through the S3 API). The
restore drill checks row counts and every object's bytes, content type **and** disposition: a
byte-only check misses lost metadata. `scripts/backup/compare-stores.mjs` compares two stores
the same way (MinIO to VersityGW move: [docs/MOVING_TO_VERSITYGW.md](docs/MOVING_TO_VERSITYGW.md)). **The script never restores into production**: that is the
hand-run steps in [docs/DEPLOYING.md](docs/DEPLOYING.md#restoring-production). Test it only
against the dev stack or the drill's scratch stack. Don't use `docker exec … pg_dump > file` in
PowerShell: it re-encodes the dump as UTF-16.

The threat model and what is enforced where: [docs/SECURITY.md](docs/SECURITY.md); hardening
advice (TLS, off-host backups, key rotation, Phoenix, logs, deleting everything):
[docs/DEPLOYING.md](docs/DEPLOYING.md#hardening-your-install).

## Architecture Overview

This is a Next.js 16 fullstack AI agent chat application using LangGraph.js with Model Context Protocol (MCP) server integration.

### Owner sign-in (`src/lib/auth/`, v11)

Only the owner can use Cameron: full detail in [docs/SIGN_IN.md](docs/SIGN_IN.md).

- **OpenID Connect, one provider, hand-rolled on `openid-client`** (authorization code + PKCE,
  `state`, `nonce`; `oidc.ts` is the only file importing it). Env: `CAMERON_OIDC_ISSUER`,
  `_CLIENT_ID`, `_CLIENT_SECRET`, `_DISPLAY_NAME`, `CAMERON_OWNERS`, `CAMERON_TRUST_PROXY`
  (`config.ts`, zero imports). Redirect URI: `${getAppUrl()}/api/auth/callback`.
- **Owner = an ID token with `email_verified === true` and `email` in `CAMERON_OWNERS`**
  (`owner.ts`, verification checked first so a refusal reveals nothing about the list). The list
  is env only: nothing in the app can widen it.
- **Sessions in `owner_session`** (migration `0026`, `sessionRepository`, not granted to
  `cameron_analytics`): only the token's SHA-256 is stored; 30 days absolute, 7 days idle,
  last-seen written at most every 5 minutes (`session.ts`); sign-out sets `revoked_at`. Cookie
  `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` + `__Host-` when the app URL is https
  (`cookies.ts`). The PKCE verifier/state/nonce ride in a 10-minute attempt cookie (`attempt.ts`).
- **Two layers.** `src/proxy.ts` only checks a session cookie is present and well formed (pages →
  `/sign-in?next=…`, `/api` → 401 JSON). **The real check is `requireOwner()` in every route
  handler** (`const access = await requireOwner(); if (!access.ok) return access.response;`) and
  **`requireOwnerPage()` in the `(app)` layout and every server page**. `routeProtection.test.ts`
  walks `src/app` and fails on a handler or server page without it, unless it is in the
  exemption list with a reason (health, the MCP OAuth callback, the sign-in start/callback, the
  sign-in page, the root layout), which must match the proxy's `PUBLIC_PATHS`.
- **Development without any sign-in variable is open to this machine only**: `pnpm dev` binds
  127.0.0.1 and `requireOwner()` admits a local owner only for a loopback `Host` (DNS rebinding);
  one startup line says so. Half-configured is `misconfigured`: nothing is served. Production
  refuses to start without sign-in (`startupCheck.ts`).
- **Managing sessions is `/settings/security`** (sessions list, security log in words, sign out
  everywhere; no sessions without sign-in). Routes: `DELETE /api/auth/sessions/{id}` (refuses the
  current session and anything not an active session of the owner), `POST /api/auth/sign-out-all`
  (`revokeAllActive`, one transaction), `GET /api/security/events`. Active means `sessionState`.
  Sign out is in the sidebar's account menu (`SidebarAccount`) and on that page. [docs/SIGN_IN.md](docs/SIGN_IN.md#managing-sessions)
- **Sign-in is rate-limited** in memory (`rateLimit.ts`): per `X-Forwarded-For` address (its last
  entry) only with `CAMERON_TRUST_PROXY=true`, else one global bucket; same rule for the IP in the
  log. Outcomes are logged (`sign_in`, `sign_in_refused`, `sign_in_failed`, `sign_out`); never
  tokens, codes or a refused email.
- **An expired session in an open tab** goes to `/sign-in?next=<page>` once
  (`src/lib/auth/sessionExpiry.ts`): it wraps `fetch` once at load (`providers.tsx`), so every
  `/api` 401 is seen; the chat's `EventSource`, which can't read a status, asks
  `GET /api/auth/session` after a dropped connection. Don't add per-call-site 401 handling.

### Release marker (v11.0.1)

- **`CAMERON_RELEASE`** (`src/lib/version.ts`, import-free, bumped by hand each release; not
  `CAMERON_VERSION`, the `.env` image-tag variable) is shown at the bottom of the sidebar and
  returned by `GET /api/health` as `version`. `release.yml` runs `scripts/check-release-tag.mjs`
  and fails unless the tag is `v` + it.
- **Every checkpoint records it**: `stampReleases` (`src/lib/agent/release.ts`) wraps the Postgres
  saver's `put` so metadata carries `cameronRelease`. Run `config.metadata` is not used: LangGraph JS
  doesn't persist it on a checkpoint. A resume (chat decisions or answers, a task run's server-owned
  resume) reads the latest checkpoint's release before running (`releaseChangeOnResume`) and logs
  from → to; `fetchThreadHistory` puts `releaseChange` on the paused message and the approval card
  shows "Asked on vX, you're on vY". A checkpoint with no release is unknown: nothing shown.
- **An approved call that no longer fits its tool isn't run** (`misfitsAcross` in
  `src/lib/agent/pausedCallCheck.ts`, only when the release changed): an invalid or missing value, or
  an argument the schema now drops, which would otherwise run without what the owner saw. Its whole
  step goes back to the agent (`outdatedMessage` / `OUTDATED_STEP_MESSAGE`, like a held-back
  sibling), which asks again, and grants nothing even with "Always allow" (`outdated`). A failed release read
  refuses the approval (`releaseChangeForApproval`). Both resume paths pass the release change to `buildResumeCommand`.

### Request hardening (v11, [docs/REQUEST_HARDENING.md](docs/REQUEST_HARDENING.md))

- **Same-origin `/api`, in the proxy**: any non-GET/HEAD `/api` request, and the stream GET with
  `decisions=`/`answers=`/`questions=` (it resumes a paused chat), is refused `403 cross_origin` unless
  `Sec-Fetch-Site: same-origin` (or, absent, `Origin` = `CAMERON_APP_URL`'s origin; neither →
  refused). `src/lib/security/sameOrigin.ts`, zero imports. Exemptions go in `CROSS_ORIGIN_PATHS`
  next to `PUBLIC_PATHS` with a reason in the doc; it is empty (the callbacks are GET, the sign-in
  form posts from `/sign-in`). In the proxy, not `requireOwner()`, because only the proxy sees the
  method before a body is parsed, on every `/api` path.
- **Security headers**: the proxy sets a per-request **nonce CSP** (also on the request, where
  Next reads the nonce), HSTS only for an https app URL, and the fixed headers
  (`src/lib/security/headers.ts`, zero imports); `next.config.ts` sets the fixed ones on what the
  proxy skips. The root layout calls `connection()` so every page is dynamic: a prerendered page's
  scripts would carry no nonce and be blocked. `style-src` keeps `'unsafe-inline'` (style
  attributes), `script-src` adds `'wasm-unsafe-eval'` (Shiki), `form-action` the OIDC issuer.
  A new third-party script, font or fetch target needs a CSP change and a browser check in a
  production build.
- **Off in production unless `true`** (`src/lib/config/hostedFeatures.ts`, read per request):
  `CAMERON_API_DOCS` (`/api-docs`, `/api/openapi` → 404) and `CAMERON_ALLOW_STDIO`. Without the
  latter, creating, switching to and enabling a stdio server is refused (`stdio_disabled`, 403,
  explained on `/settings/connections`), `loadDisclosureServers` leaves stored stdio servers out, and
  `openSession` refuses to spawn one (the agent, the tools probe, the catalog refresh).

### Core Agent System

- **Agent Factory**: `src/lib/agent/index.ts` - Builds the agent with LangChain v1's `createAgent`
  (from the top-level `langchain` package), a prebuilt ReAct agent over LangGraph. `ensureAgent()`
  first initializes the Postgres checkpointer, then assembles the model, tools, and middleware.
- **MCP Integration**: MCP servers are stored in Postgres; the agent sees their tools through the
  disclosure middleware and connects on demand (see "Progressive disclosure" below).
  `src/lib/agent/mcp.ts` now holds only the Connections page's tool-listing probe, which opens
  its session through the connector.
- **Persistent Memory**: Uses LangGraph's Postgres checkpointer for conversation history
- **Built-in finance tools** (always registered server-side in `index.ts`, provider-agnostic Zod):
  - `src/lib/agent/tools/finance.ts` — `log_expense` (mutating), `query_transactions` (read-only,
    bounded raw rows — for _listing_ matching transactions, not totals). `query_transactions`
    returns `{ returned, matched, truncated, transactions, hint? }`: `matched` is the true total
    ignoring the limit, so a capped page is **visibly** partial. Never report a bare row count as
    a total — that was a real bug (see [docs/TESTING.md](docs/TESTING.md)).
  - `src/lib/agent/tools/analytics.ts` — `describe_finance_schema` (static curated schema doc) and
    `run_sql` (read-only). `run_sql` answers aggregate/analytical questions (totals, top-N, group-by)
    the fixed queries can't. It is **SELECT-only and cannot mutate**: static validation lives in
    `src/lib/finance/sqlGuard.ts` (single statement, SELECT/WITH only, DML/DDL deny-list with
    comments+strings stripped), and the _real_ guard is `src/lib/repositories/analyticsRepository.ts`
    — the one sanctioned raw-SQL site — which runs every query inside a `BEGIN TRANSACTION READ ONLY`
    - `statement_timeout`, **as the `cameron_analytics` role** (`SET LOCAL ROLE`), always rolls
      back, and hard-caps returned rows. The role can SELECT only `transaction` and `category`, so
      Postgres refuses `mcp_server` (OAuth tokens/env/headers, encrypted but still not the agent's), the checkpoints, `config`, `memory`
      and `thread`; a `42501` comes back as an "isn't available to `run_sql`" payload. Why
      `set_config` is revoked from PUBLIC (it is `SET ROLE` as a function):
      [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#what-run_sql-can-read). Both tools auto-approve.
      `run_sql` attaches a `note` when a result is **empty or an all-NULL aggregate row**: an
      aggregate over zero rows returns NULL, which is byte-identical whether the filtered name exists
      or not, so the agent would otherwise guess ("you have no X spending \_yet\*" implies X exists).
      Same defect class as the truncation bug — a payload the agent predictably misreads.
  - **Figures come from SQL, never from mental math**: the system prompt, `run_sql`'s description and
    the expense-reporter skill all say so, because models mis-add rows they were given (totals beside
    a chart, after logging a batch) and state it with confidence. A `run_sql` result of several rows
    repeats it in `beforeAnswering` (not `note`, which the chat shows the owner as a warning). Two figures that disagree are
    settled by comparing what each query covers. A tool or skill whose reply will quote a total must
    give a query that returns it. Evals: `eval/cases/figures.cases.mts`.
  - `src/lib/agent/tools/categories.ts` — `list_categories` (read-only) and `create_category`
    (mutating/gated).
  - `src/lib/agent/tools/config.ts` — `get_config` (read-only) and `set_config` (mutating/gated):
    owner-level settings: `currency` and `timezone`. The key catalog is **closed and lives in
    TypeScript** (`src/lib/config/catalog.ts`, a zero-import leaf that also owns the single
    `DEFAULT_CURRENCY` literal) — `set_config` rejects an uncatalogued key with `unknown_key` and
    an invalid value with `invalid_value`, writing nothing, so an agent-invented key can never
    become a row nothing reads. `get_config` always returns a value plus **`isSet`**: an unset key
    returning only its fallback is byte-identical to the owner having chosen that fallback, which
    is the whole defect (issue #11 — a French CSV imported as USD). `key` on `set_config` is a
    plain string, not an enum, so a bad key returns a correctable payload instead of a schema throw.
    **`timezone`** is an IANA Area/Location name (or `UTC`; abbreviations and offsets are refused);
    unset, its fallback is the server's zone, resolved at read time (`fallbackOf`). The owner's
    zone (`ownerTimezone()`, `src/lib/config/timezone.ts`) drives schedules, task views, today's
    date on each message and the run's day in the task framing. **The owner edits the same two on
    `/settings/general`** through `PUT /api/config` (`writeOwnerSetting`, `src/lib/config/ownerConfig.ts`):
    the same catalog and `parse`, no approval (the owner is typing it), so an unknown key or an
    invalid value is refused with nothing written.
  - **Today's date rides on the owner's message, never in the system prompt** (`messageContext.ts`:
    `[Current date: 2026-12-02 (Wednesday), Europe/Paris]` then a blank line, added by the chat,
    email runs and the eval runner alike). The system prompt stays constant, so a provider's prompt
    cache keeps it and every earlier turn; it only explains the prefix. A task run's framing names
    its own day instead. The history projection strips the prefix, so the owner never sees it.
    (The prompt's old `Current date` was a module constant: frozen at the server's start, in UTC.)
  - `src/lib/agent/tools/csvImport.ts` — a FOUR-tool flow (inspect → propose → validate → import):
    `inspect_csv`, `validate_csv_import` and `read_csv_rows` (read-only) + `import_transactions_csv`
    (mutating/gated). Full detail in [docs/CSV_IMPORT_FLOW.md](docs/CSV_IMPORT_FLOW.md). The load-bearing
    invariants:
    - **Validation is mandatory and is a SEPARATE TOOL, not a `dryRun` flag** — the import returns
      `validation_required` unless `validate_csv_import` ran with the same plan (fingerprinted over
      every argument, so changing only `dateFormat` re-triggers it). Separate because `interruptOn`
      is keyed by tool NAME: a flag would make auto-approval depend on a model-authored boolean.
    - **Nothing is refused without identity** — refused rows are reported by row NUMBER (1-based over
      DATA rows, via `dataRowNumber()`), read back with `read_csv_rows`, and recovered one at a time
      with `log_expense`. Re-importing to rescue a few rows is the bug, not the fix.
    - **An amount is never guessed** (`src/lib/finance/amount.ts`): the whole column decides the
      decimal mark; when it can't, both tools return `amount_format_unclear` and the owner is asked.
      `decimalSeparator` counts only after that error, so the agent can't answer first. Junk, a
      fraction of a cent and a row with extra cells are refused by number. Both results carry
      `amounts` (totals in and out, the largest rows as written), shown on the approval card.
    - **Direction is never assumed when the file has signs** (`src/lib/finance/direction.ts`): with no
      type column and different signs, both tools return `direction_unclear` until the owner says
      what a minus means (`amountSign`, which also counts only after the error). An unknown type
      value, or a sign against the rest of its type, refuses the row.
    - **Duplicate detection is reported honestly** (`duplicateDetection: "active" | "unavailable"`),
      never as `skippedDuplicates: 0` — dedup keys on `(source, externalId)` and NULL never equals
      NULL in Postgres, so a file with no id column is not deduplicated at all.
  - `src/lib/agent/tools/transactionEdits.ts` — two validate → write pairs, full detail in
    [docs/TRANSACTION_EDITS.md](docs/TRANSACTION_EDITS.md): `validate_transaction_update` →
    `update_transaction` (one row, partial, in place) and `validate_transaction_delete` →
    `delete_transaction` (1–25 ids, all or nothing, hard delete). The load-bearing invariants:
    - **Validation is bound to row state**, not just arguments: it records each row's raw
      `updated_at` and the write returns `stale` if a row moved on. The repository re-checks under
      `SELECT … FOR UPDATE` in the same transaction as the write.
    - **Delete takes ids, never SQL.** No guard can confine an agent-written DELETE the way READ
      ONLY confines `run_sql`, and a predicate re-evaluated after approval deletes unseen rows.
    - **Two review points**: an update is reviewed on its approval card (no chat step); a delete's
      validation is shown expanded in the thread and the agent waits for the user before calling
      `delete_transaction`, which is then gated as usual.
    - **The approval card shows the matched validation**, never the agent's description:
      `linkPreviews` (`src/services/editPreview.ts`) pairs a pending edit with the latest earlier
      validator result with identical arguments — the server's own rule, so it cannot preview a
      different plan than the one that runs.
  - `src/lib/agent/tools/memory.ts` — `remember`, `recall`, `forget`: owner preferences kept across
    threads, full detail in [docs/MEMORY.md](docs/MEMORY.md). **None is gated** — memories change
    what Cameron knows, not the records, and any effect on the records still passes a gated write.
    `recall`'s description lists every memory's `id · title`, rebuilt per message by
    `createMemoryTools(await memoryRepo.list())`; the system prompt is untouched. When to remember
    lives in `remember`'s description only: the memory evals (`eval/cases/memory.cases.mts`)
    pass without a system-prompt rule, so add one only for a case that keeps failing.
  - `src/lib/agent/tools/skills.ts` — `load_skill` (read-only): returns one skill's full instructions
    by name. Auto-approves — reading a skill approves nothing it tells you to do. `name` is a plain
    string, not an enum, because the skill names are already in the prompt verbatim: a wrong name is
    a mistyped copy, and `availableSkills` in the `unknown_skill` payload corrects it in one turn
    (an enum would also break the legitimate zero-skills case, since `z.enum([])` is invalid).
  - `src/lib/agent/tools/documents.ts` — `read_document` (read-only): the only way the model sees
    an uploaded image or PDF, read with the agent's own model; and `log_from_document`
    (mutating/gated): an expense linked to its file, logged once per distinct file, with the
    `skills/receipts` skill driving it. The reader, its prompt, its evals (`pnpm eval:reader`),
    the logging flow and the untrusted-document rule are all in
    [docs/DOCUMENTS.md](docs/DOCUMENTS.md) — read it before changing `src/lib/documents/`.
  - `src/lib/agent/tools/ownerQuestions.ts` — `ask_owner` (not gated): asks the owner a question
    and waits. Offered **in chat and to task runs, never to email runs** (`askOwner: "chat"` /
    `"task"` on `AgentConfigOptions`, set by `streamResponse`, the executor and a task run's resume:
    a resume without it couldn't continue the paused call). In chat:
    [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#questions-from-cameron). The load-bearing invariants:
    - **Its description is the same everywhere; how to use it is by surface**, the last section of
      `buildSystemPrompt` (`"chat"` or `"task"`, picked by the same `askOwner`, so the section and
      the tool come together). Fixed text only: what belongs to one run goes in its message.
    - **A question is an interrupt of its own type**, `owner_question`
      (`src/lib/questions/ownerQuestion.ts`, imports only zod): question, why, 2–4 options, own
      answer allowed or not, the asking call's id. `kind` (only `"choice"`) leaves room for other
      shapes without a new type. A malformed one returns `invalid_question` without pausing.
    - **The answer is the tool's result**: an option, the owner's own text, or a decline.
    - **One answer schema, two checks**: `answerSchemaFor(question)` is the interrupt's
      `responseSchema` (LangGraph validates the resume inside the tool) AND the server's check
      before resuming (`resolveQuestionAnswers`). Both are needed: a bad answer reaching the tool
      throws, `toolFailureMiddleware` turns it into `tool_failed`, and the pause is lost.
    - **Several in one step**, possibly beside a server's question: each pauses on its own
      interrupt and one resume answers all by interrupt id (`buildAnswersResume`); nothing resumes
      until every pending question of either kind has an answer.
    - Not grantable, and an answer is never an approval.
    - **A message typed while it waits replaces it**: only the question's own call id is saved on
      the message (`replacedQuestionIds`, the model reads `not_answered`). Its siblings have run, an
      approved write included: their results are pending writes a new message would drop, so
      `getPausedResults` puts them back in front of it. Never mark one as replaced.
  - `src/lib/agent/tools/ownTaskTools.ts` — the owner's own tasks, drafted in chat: `list_tasks`,
    `load_task` and `validate_task` (read-only) + `create_task` and `update_task` (gated,
    **never grantable**).
    Offered in **chat only** (`ownerTasks` on `AgentConfigOptions`, set by `streamResponse`): a
    task or email run never creates or changes tasks. The validate → write pattern of the CSV import:
    `create_task` returns `validation_required` unless `validate_task` passed with the same
    arguments (`draftFingerprint`, in memory), and the approval card shows that validation
    (`VALIDATOR_FOR` in `editPreview.ts`). `validate_task` (`src/lib/tasks/validateDraft.ts`)
    adds to `checkNewTask` the draft's tools against the saved catalog and sign-in state
    (`draftTools.ts`, pure, connects to nothing: signed in is checked at creation only) and its
    next three runs in plain words. Created **off**, with **no grants**; the result card links
    to the task on `/tasks` (`#task-<name>`), where Run now, grants and the switch are.
    **A change reuses `validate_task`**: a draft under one of the owner's task names is checked
    as a change (`checkTaskChange` / `diffTask` in `ownTasks.ts`), its result lists what changes
    and the grants it removes, and the validation is remembered as a change at that task's
    version. `update_task` accepts only such a validation (`create_task` refuses one with
    `is_a_change`), writes through `ownTaskRepo.updateIfUnchanged` (`stale` if the task moved on,
    under `FOR UPDATE`) and **deletes the task's grants in the same transaction**. The name can't
    change; built-in tasks can't be changed.
    The conversation is the `skills/create-task` skill; its evals are
    `eval/cases/taskCreation.cases.mts`, where `validate_task` checks the mock servers.
- **Tool Approval**: Human-in-the-loop via `approvalGateMiddleware` (`src/lib/agent/approvalGate.ts`),
  which wraps langchain's `humanInTheLoopMiddleware`. **Built-in writes and every MCP tool pause**;
  the rest runs. The rule is one function, `requiresApproval(name)` in
  `src/lib/agent/gatedTools.ts`: a name pauses unless it is in `UNGATED_TOOL_NAMES`, an
  **allowlist** of built-in reads (incl. `run_sql`, `list_tasks`, `load_task`, `validate_task`),
  the memory tools, `ask_owner` (Cameron's questions) and `load_tools` (which only changes what
  the model sees). `GATED_TOOL_NAMES` (`log_expense`, `import_transactions_csv`,
  `create_category`, `set_config`, `update_transaction`, `delete_transaction`,
  `log_from_document`, `create_task`) still names the built-in writes. An allowlist because `interruptOn` is
  keyed by name and a name missing from it runs unreviewed — and MCP tool names are only known
  mid-thread (`load_tools`, saved `toolDefinitions`), so the wrapper builds `interruptOn` per model
  step from the names actually called. `capabilities.test.ts` pins the two lists to the registered
  tools, so a new built-in read is gated until it is listed. **The gate cannot be switched off from the product**: no UI control, no query
  param, and nothing on `MessageOptions` can disable it — `bypassApprovalForEval` omits the
  middleware for the eval harness alone, which calls the agent factory in-process and has no human
  to answer an interrupt (`approvalGate.test.ts` pins that boundary). Decisions: `allow`→approve,
  `deny`→reject (with an explanatory follow-up). `gatedTools.ts` is a **zero-import leaf**; the
  gate, the resume mapping (`approvalDecisions.ts`), the tracer and the chat UI all read it. It is
  its own module because **client components need it** (the approval
  gate styles itself from it) and `capabilities.ts` reaches `pg` through the tool modules, so
  importing that from the browser pulls Postgres into the bundle. `tsc` does not catch this — the
  production build does.
- **Capabilities page** (`/settings/capabilities`, `src/app/(app)/settings/capabilities/page.tsx`): a plain server component
  listing the built-in tools with their real names/descriptions and an approval badge, so the only
  way to learn what Cameron can do isn't reading the source. Data comes from
  `listCapabilities()` in `src/lib/agent/capabilities.ts`, which is derived from the same tool arrays
  `index.ts` registers — a new tool appears with no UI edit. That module is deliberately a **leaf**:
  it must not import `agent/index.ts`. Three groups are hand-transcribed rather than imported, all
  because the real module reaches something that blows up at module load: `tools/csvImport.ts` and
  `tools/documents.ts` import the S3 client (throws without S3 env vars), and `tools/skills.ts`
  reaches the registry (reads the filesystem). `capabilities.test.ts` pins them to the real tools
  so they can't drift.
  Deliberately minimal — the design is expected to change.

### Scheduled tasks (`tasks/` + `src/lib/tasks/` + `packages/agent-tasks`)

Work Cameron does on a schedule while the owner is away — full detail in
[docs/TASKS.md](docs/TASKS.md). The generic half (task files, cron slots, run lifecycle, the loop)
is the workspace package `packages/agent-tasks`
([README](packages/agent-tasks/README.md)), which must not import app code, a database client or
LangChain.

- **A task is `tasks/<name>/TASK.md`** (closed frontmatter `name`, `description`, `schedule`,
  `timezone`, `tools`; the body is the brief; `tools` is a declaration Cameron shows as suggested
  grants), read once at startup like skills.
- **Tasks of the owner's own** live in the `task` table (migration `0024`, `ownTaskRepository`),
  same fields, at most 20 (`MAX_OWN_TASKS`). `validateTask` (package, pure, every problem at once,
  brief ≤ 8,000) is the one definition of valid for files and stored tasks; `checkNewTask` /
  `createOwnTask` (`src/lib/tasks/ownTasks.ts`) add a free name across both and the cap, for every
  path that stores one. `listTasks()` / `getTask()` (`registry.ts`, now async) merge both with an
  `origin`; the owner's are cached in memory on `globalThis` and reloaded on each write
  (`refreshOwnTasks`). On a name clash the first created wins: the built-in is skipped.
  **On `/tasks`** they're listed first, under "Your tasks", with Edit (the description and brief
  only, `PUT /api/tasks/{name}/definition`; schedule, time zone and tools are changed in chat)
  and Delete (`DELETE /api/tasks/{name}`: runs, their records, both thread stores, setting,
  grants; refused while a run is open). See [docs/TASKS.md](docs/TASKS.md#on-the-tasks-page).
- **Grants** ([docs/GRANTS.md](docs/GRANTS.md)): a `tool_grant` row lets a tool run without
  pausing within a scope: `task`, `channel` (email; Cameron's own writes only, set on `/settings/email`) or `chat` (one scope for every conversation, `src/lib/chat/chatGrants.ts`: read per message, edited on `/settings/capabilities` or by **Always allow in chat** on an approval card, which applies from the next message). Every built-in write is grantable except
  `delete_transaction` (a hard delete), `create_task` and `update_task` (a run never creates or
  changes tasks), barred in
  `pausesFor`; MCP tools are granted one by one
  ("all tools listed now" grants each), so a new server tool asks first. A run fixes its grants
  when it starts (`task_run.granted_tools`) and a resumed turn on its thread reuses them; never in
  ordinary chat, never from a request. `readPendingBatch` matches the gate's own requests, since
  a step can mix granted and gated calls. **Always allow for this task** (a third button on a
  task run's approval card) is the one way a request adds grants mid-run: `alwaysAllow` on the
  resume, refused before the claim unless each tool is an approved, grantable call of this pause
  in a task's run (`alwaysAllowRefusal`), then added to the task's grants and the run's own, so
  the rest of this run doesn't ask again. The gate marks the paused message with the grant, and
  `alwaysAllowNoteMiddleware` tells the agent in each request (never saved, and in `wrapModelCall`:
  a `beforeModel` hook would cost every run a graph step per model call).
- **Off until the owner enables it** (`task_setting`); slots before `enabled_at` never run. Run now
  works either way. `/tasks` lists tasks and runs **waiting for you**; run history is `/activity`.
- **A run is the same agent and approval gate on a new thread** (`executeTask` in
  `src/lib/tasks/scheduler.ts`). A pending approval or server question leaves it `paused`.
  The package never resumes a run; Cameron's server does (below).
- **A question pauses a run**: `ask_owner` (built-in tools above) leaves it `paused` with reason
  `question`, answered with `questions` on the resume.
- **A run has its own page, `/tasks/runs/[id]`** (`RunView`, `GET /api/tasks/runs/{id}`): report
  (`runSummaryOf`), grants, `last_error`, and the thread folded read-only. `/tasks` and the
  needs-you count link there. **Its thread is not a chat**: `thread.kind = "task"` (migration
  `0015_thread_kind`), left out of `GET /api/agent/threads`, `/thread/<id>` redirects to the run
  page, and the stream route refuses it (409 `task_thread`).
- **The server resumes a paused run, not the tab** (`POST /api/tasks/runs/{id}/resume`,
  `lib/tasks/resumeRun.ts` over the pure `resume.ts`): validates with the chat's rules
  (`services/resumeInputs.ts`: `resolveDecisions` / `resolveElicitationAnswers`, refused → 400,
  nothing claimed), then claims `paused` → `running` by compare-and-set
  (`taskRepository.claimResume`; a second resume of the same pause gets 409 `already_resuming`),
  returns 202 and runs detached with the run's grants and the task's timeout; `syncTaskRun`
  records the outcome, a throw marks it `failed`. The claim moves `started_at`, or the scheduler
  would recover the resumed run as orphaned. See [docs/TASKS.md](docs/TASKS.md#resuming-a-paused-run).
- **A slot runs at most once** because `task_run` is unique on `(task_name, slot)`; there is no
  lock. The loop starts in `instrumentation.node.ts`, one scheduler per process on `globalThis`.
- **A reloaded paused run shows its approval card**: `fetchThreadHistory` rebuilds
  `pendingToolCallIds` from the checkpoint's pending interrupt. Before, only the live stream had them.
- **`/tasks` is Your tasks (rows, On/Off/All filters) plus Recommended (tiles)** (v11, pure logic in
  `src/components/tasks/taskList.ts`): the `tasks/` files are shown as **Recommended**
  (`origin: "built-in"` stays in code, API and the agent's `list_tasks`) and a tile's Turn on
  joins it to Your tasks: _joined = a `task_setting` row exists_ (`TaskView.joined`), so it stays
  when switched off. `TaskView.needs` is what its declared tools still need (`checkDraftTools` +
  `needsOf`, saved catalogs only; unreadable servers just leave it empty); Turn on stays allowed.
  The primary button opens `/?starter=new-task`: the new-chat screen fills the box from a closed
  list of starters (`src/lib/chat/starter.ts`), strips the param with `replaceState` and sends
  nothing. `list_tasks` reports `enabled` (on its schedule; off, only Run now) and `nextRun` is
  null while off. See [docs/TASKS.md](docs/TASKS.md#on-the-tasks-page), [docs/UI.md](docs/UI.md#tasks).
- **Limits** (runs at once; timeout and retries, globally on `/settings/limits`, per task on `/tasks`) are set there and
  read per run. The global ones are `config` keys kept **out of the agent's catalog**, like the model
  settings. A run gets the attempt's abort signal; a retry or recovery continues the same thread
  from its checkpoint (`continuationOf`); the executor **returns** (so the package
  never retries) running out of steps, a conversation too long for the model and a missing model; anything it throws is retried. The Docker image sets `NEXT_MANUAL_SIG_HANDLE` so SIGTERM stops runs
  gracefully.
- **Every write is recorded, whatever started it** (v11, `write_record`, was `task_run_write`;
  `writeRecorderMiddleware`, outermost): every gated call that returned, in chat, task runs and
  email runs, MCP included, plus every `remember` / `forget` that changed something. A row has its
  `origin` (`chat` / `task` / `email`), its `run_id` (null in chat) and `thread_id`, its
  `allowance` (`approved`, `granted`, or `ungated` for the memory tools), arguments, result and time. Memory writes also
  keep what they replaced or deleted (`before`) and never record a refusal. The run page shows
  them as "Written by this run". **Undo is a closed catalog** (`src/lib/tasks/undo.ts`:
  `log_expense`, `log_from_document`, `forget` restores, `remember` of a new memory deletes it;
  MCP tools never), the owner's click only (`POST /api/writes/{id}/undo`, or the run page's
  `…/writes/{writeId}/undo`: one implementation, `lib/tasks/undoRoute.ts`), guarded by the version
  recorded after the write. A chat's write has no screen yet. Deleting a chat or a transcript keeps
  its records (no FK on `thread_id`). A finished run's transcript can be deleted from its page
  (`DELETE …/thread`, both stores; the run keeps its record and `thread_deleted_at`). See
  [docs/TASKS.md](docs/TASKS.md#what-a-run-wrote).
- **A write runs once** (`writeGuard.ts`, in the recorder): a call its thread already recorded is
  answered from the record, and one that can't be looked up doesn't run. One the owner undid runs again only if they approve it again (`approvedCallIds`). The key is the call id, or
  `id#n` when the provider reuses it (`writeKeyOf`, from the saved messages): never look a call up by
  its raw id. `write_record` is unique on `(thread_id, tool_call_id)` (migration `0030`).
- **Activity (`/activity`) is every write and run, newest first** (v11,
  `src/components/activity/`, `GET /api/activity`, [docs/UI.md](docs/UI.md#activity)): writes from
  `write_record` and runs from `task_run`, merged by time and grouped by day in `ownerTimezone()`.
  **Only writes that succeeded are listed** (`succeeded()` in `src/lib/activity/view.ts`, the
  same rule as `failureOf`; `writeRecordRepository.listActivity` mirrors it in SQL so a page never
  comes up short): a refused or failed gated call is recorded but changed nothing. **One cursor
  on `(time, kind, id)`** (`src/lib/activity/cursor.ts`): `boundFor` turns it into each source's
  own bound (a kind that sorts below the cursor's keeps the same instant), `mergePage` takes the
  first `limit` of both and `activityPage` (`page.ts`) ties them together; never an offset.
  "Only changes to my data" = Cameron's own writes, memory writes included: no runs, and no connected tools (`isConnectedTool`), which are listed as "Used a connected tool" since a read is recorded too. **Remove** deletes
  one record (`DELETE /api/writes/{id}`, `removeWriteRecord`): it reads the file keys first, then
  `releaseFiles`, and never touches what the record wrote. Migration `0028` adds
  `task_run(started_at, id)`.
- **Home (`/`) leads with what needs the owner** (`src/components/home/`, `GET /api/home`,
  [docs/UI.md](docs/UI.md#home)): a greeting and date line computed server-side in the owner's
  zone (`homeHeaderOf`; the response's `timezone` formats every time), every paused run as a tile
  (first **Review** in amber, the rest **Open**) with an amount only when `pendingAmountOf` can
  derive it from the pending expense calls' own `amount` + `currency` (income never counts), "Since you were away"
  (the latest runs, **All activity →** `/activity`), Coming up, and the message box; with no
  run and no task on, it is the first-run steps, then the chat hero (below). The model is a chip on the composer that opens
  the picker (`ModelPicker`; nothing in the sidebar). A run's summary there is `task_run.summary` (migration `0017_task_run_summary`), saved
  where the run settles, so Home reads no checkpoint.
- **First run is Home's empty state, derived from data** (v11, `src/lib/firstRun/`,
  `GET /api/first-run`, [docs/UI.md](docs/UI.md#first-run)): no wizard route, no "onboarded" flag,
  nothing stored. `nextStep` says **model** (`readModelSettings()` null), then **settings**
  (`currency` or `timezone` not `isSet`), then **done**, so a refresh resumes and a stack with all
  three lands on Home. Step 1 saves through `useModelSettings` (the `/settings/model` route, no
  key check: the first message is the test); step 2 through `PUT /api/config`, prefilled from the
  browser (`browserDefaults.ts`). Once done and with no transaction and no chat (`hasData`), Home
  shows one tile, "Get started with Cameron", that **sends** `GET_STARTED_MESSAGE`
  (`src/lib/chat/starter.ts`, beside the fill-only starters; the `cameron-onboarding` skill's
  description must match it). Cameron never speaks first: nothing calls a model on load.
  **The skill** (`skills/cameron-onboarding`, [docs/ONBOARDING.md](docs/ONBOARDING.md)) is the
  conversation after the click: look first, then a connection, a file or one expense from a
  sentence, an approval by doing one, a first answer, a task. It never asks for or sets currency
  and time zone. **Importing from a connection is a task** that calls `log_expense` per row, with
  `ext:<server>:<id>` in `description` checked by `run_sql`: there is no bulk import from a tool
  result. Evals: `eval/cases/onboarding.cases.mts`.
- `task_setting` / `task_run` / `write_record` are not granted to `cameron_analytics`.

### Channels (`packages/agent-channels`, v9)

Email to and from the owner, over Resend Inboxes: an email from the owner becomes a run on its
own thread, answered in that conversation, and Cameron alerts the owner about task runs. The
whole picture is [docs/CHANNELS.md](docs/CHANNELS.md); adding another email provider is
[docs/EMAIL_PROVIDERS.md](docs/EMAIL_PROVIDERS.md). The generic half is the workspace package
([README](packages/agent-channels/README.md)). Same rules as `agent-tasks`: no app code, no
database client, no LangChain, no dependencies.

- **Sending has no recipient parameter**: `createChannel` always writes to the owner, read on
  every send. **The owner can have several addresses** (`OwnerSource` returns one or a list;
  `normalizeOwners` refuses a list with any bad entry): any of them can send mail in, a new
  email goes to the **first**, and a thread reply may reach any one of them alone
  (`repliesOnlyToOwner`). Replies never go to From or Reply-To otherwise.
- **Every inbound message gets a sender verdict** (`senderVerdict`): `owner` needs one of the
  owner's addresses plus a DMARC pass (each address on its own: listing several adds no trust) from the provider's receiver (never the message's headers), `unverified` is the owner's address unproven, `stranger` is rejected inside the
  package and only its id comes out. DKIM or SPF alone never counts.
- **Handled once, never retried after the handler starts**: claims are unique per
  `(channel, messageId)`; a message is fetched before it is claimed, so a provider outage is
  retried, but a handler failure or a claim stale past the handler timeout is settled `failed`;
  a timed-out handler blocks the inbox until it really ends, so handling stays serial.
- **The Resend adapter never lets Reply-To redirect a reply** (it falls back to a new email to
  the owner) and refuses to poll while the inbox's built-in Resend agent has any action on.
- Email never approves or answers the gate: it has no way to prove a click or reply came from the
  owner.
- **Email runs are runs** (migration `0020`): `task_run.source_kind` is `task` or `channel`; a
  channel run has `task_name` = the channel, `trigger` = `message` and `source_ref` = the
  provider's message id (unique per channel). The table keeps its v8 name. **Every task-only query
  filters `source_kind = 'task'`** (`listRunning`, `hasOpenRun`, the outbox's
  `listNotifiable`): the scheduler would otherwise recover an email run as a task whose file is
  gone. **So email runs recover themselves**: `startChannels` fails every channel run still
  `running` from before boot (`failInterruptedChannelRuns`, retried until the database
  answers: `recoverRuns.ts`), or it would stay running forever. Nothing in `register()` waits on the
  database: Next.js serves no request until it returns.
  The slot index is partial, so `claimRun`'s ON CONFLICT names its predicate. Grants and
  limits follow the source (`grantScopeOf`, `policyForRun`); `/activity` lists email
  runs, and the run page, Home, Activity and `/tasks`' waiting runs label them (`runSource.ts`, `runTitle`); per-task
  views filter on `source`. `channel_message.run_thread_id` maps a provider thread to the Cameron thread
  (`findRunThread`), so a reply continues the conversation.
- **The inbox** (`src/lib/channels/inbox.ts`, started in `instrumentation.node.ts`): every
  60 s while email is on, the package's poller reads new mail (`notBefore` = `enabled_at`), rebuilt
  when the key or an address changes. Its handler, `handleEmail` (`inbound.ts`), **reads only an
  `owner` message**: an `unverified` one (the owner's address without a DMARC pass) never reaches
  the agent, no thread and no run, and the owner gets a notice with nothing from it
  (`planUnverifiedNotice`, keyed `unverified:<day>`, so at most one a day). Deciding this in the
  system, not in the agent's instructions, is the point: the agent declined unverified mail with
  a dead-end "reply to confirm" rather than letting the gate pause it, and no wording guarantees
  either. So the run's message never mentions the sender check. For an `owner` message it maps
  the email thread to a Cameron thread (`kind = "task"`, a new one if the owner deleted the old),
  claims the run (`claimChannelRun`), fixes the email grants and runs the agent on a message from
  `emailRunText` (`inboundMessage.ts`): who sent it, what runs without asking, and the body framed
  as DATA, since a forwarded receipt can carry instructions.
  **Every link and email address in the subject and body is redacted** (`redactText` in
  `src/lib/privacy/redact.ts`, per `channel_setting.redact_links` / `redact_emails`, both on by
  default): a receipt's download link is a signed URL anyone can open, a forward or a quote
  carries the owner's, Cameron's and the vendor's addresses, the agent needs none of them, and a
  useful one can't be told apart from the rest reliably. Attachments are read as they are. **A reply in a conversation already on
  its thread** gets a short frame and loses the conversation it quotes (`stripQuotedReply`: `>`
  lines and the attribution above them); a first email keeps its quotes, since a forward's quote
  can be the receipt. **How approval looks to the agent** is one shared sentence,
  `APPROVAL_PAUSES` (`lib/tasks/outcome.ts`, also in task runs): a paused call whose result comes
  back was approved and ran. Without it, an approved write was reported as still waiting (eval
  `approved-email-write-reported-as-done`).
  **Attachments**: a PDF or image within the upload limits, from a message scanned `pass`, goes to
  the object store as a `fileKey` reference (as in chat; up to 3 per email); anything else is skipped and named in the
  message. **A message to a thread whose run is open is not read**: the agent's state is waiting
  on the owner, so it gets a reply saying so (`planBusyReply`) and no run. A claim the poller
  settles as interrupted fails its run (`failInterruptedMessage`).
- **Storage** (migration `0018_channels`): `channel_setting`, one row per channel (addresses,
  alert toggles, `include_figures`, `enabled_at` = the poller's `notBefore`), via
  `channelSettingRepository`; `channel_message`, every claimed message, via
  `channelMessageRepository.channelMessageStore` (the `ChannelStore`: a claim is one insert on
  `(channel, message_id)`). Migration `0019`: `channel_notification`, every email sent to the
  owner, one row per key with the subject and body first claimed, via
  `channelNotificationRepository`; `channel_setting.notified_through`, the outbox's watermark;
  `task_run.status_changed_at`, written on every status change. `task_setting.email_summary` is
  the per-task summary opt-in. None is granted to `cameron_analytics`.
- **`/settings/email`** (`src/lib/channels/emailSettings.ts`, `/api/channels/email`): the owner's
  addresses (`channel_setting.owner_addresses`, a list since migration `0021`, which kept a
  saved address as the first) come as a list or as the field's text split on commas,
  semicolons and new lines; each must be one plain address, duplicates collapse, at most
  `MAX_OWNER_ADDRESSES`, and Cameron's own address can't be one of them. **Turning email on runs the check** (`RESEND_API_KEY` set,
  the key can read the inbox, the inbox's built-in agent is off) and resets `enabled_at`, so mail
  that arrived while off is never read. The key stays in env; the API says only whether it is set.
- **Outbound is an outbox, not hooks** (`src/lib/channels/notifier.ts`, started in
  `instrumentation.node.ts`): every 30 s while email is on, it reads runs whose
  `status_changed_at` is past its watermark (`notified_through`, minus a 2-minute overlap, never
  before `enabled_at`) and emails paused (`notify_needs_you`), failed (`notify_failed`) and
  done-with-`email_summary` runs, then moves the watermark to the tick's start. It reads run
  STATE, so no code path that pauses, fails or finishes a run needs to call it. **Dated by
  `status_changed_at`, not `started_at`**: a paused run has no finish time, and a run can start
  long before it pauses. **The watermark is why a toggle switched on doesn't email the past.**
  **A pause right after the owner acted on the run is held** (`heldForOwner`,
  `QUIET_AFTER_OWNER_MS` = 10 min, from `task_run.owner_acted_at`, set by Run now and by a
  resume claim, migration `0023`): the watermark stays at it and it's emailed once the quiet time
  is over if the run is still at that pause; a pause the owner moved past is never emailed.
- **An email run gets a reply, not an alert** (`planRunReply`, kind `reply`): into its email's
  thread (`replyTargetFor`: the run's `source_ref` → `channel_message.thread_id`; a message gone
  falls back to a new email), keyed `run:<id>:reply:<status>:<started_at>`, so a run resumed in
  the app replies again when it settles. **It carries the actual answer whatever `include_figures`
  and the alert toggles say** (the owner asked by email), plus what it wrote and, when paused,
  each call it waits on with its plain arguments. The answer is the thread's last agent message
  only while the run is the thread's latest; after a later message's run, it is the run's saved
  summary (`replyContextFor`), or a late tick would send the newer answer. The answer never comes from
  before the run's own message (`runSummaryOf` / `summaryOf` stop there): a turn with no text has
  none. `runAnswerOf` is the one rule, shared with the run page.
- **A reply has an HTML part** (`emailHtml.ts`, `marked`), rendered from the stored text at send
  time, so a retry sends the same content under its key. The answer can quote an email it read,
  so raw HTML is escaped, a link always shows its target and only `http(s)`/`mailto` become
  anchors, and an image is its alt text (nothing remote loads). Alerts stay plain text.
- **Each email has a key** (`run:<id>:paused:<started_at>` / `:failed` / `:done`), claimed once
  with its subject and body, and sent as Resend's `Idempotency-Key`: a resumed run that pauses
  again alerts again, nothing alerts twice. **Retries resend the stored content**, never a
  rebuild: Resend rejects a reused key with a different body. Up to 5 attempts.
- **Headline + link unless `include_figures`** (`notifications.ts`): a run's error and summary can
  carry amounts, so they stay in the app by default. No `CAMERON_APP_URL` in production → no
  alerts (skipped, not sent later), rather than links that go nowhere; replies still go, without
  the link. **Send test email** on `/settings/email` works
  whether email is on or off.

### Skills (`skills/` + `src/lib/skills/`)

Instructions loaded on demand, in the standard `SKILL.md` format — full detail in
[docs/SKILLS.md](docs/SKILLS.md).

- Names + descriptions go into the system prompt at startup (`buildSystemPrompt()` in
  `agent/prompt.ts`); the agent calls **`load_skill`** to pull one skill's body into context. No
  bash, no sandbox, no agent-facing filesystem.
- **`skills/` (committed, product code) is not `.agents/skills/` (gitignored dev tooling).**
- Read once at module load and cached (`src/lib/skills/registry.ts`) — adding a skill needs a
  restart. Sorted by name so the prompt is identical across machines.
- **Absence is fine, brokenness is not**: an empty or missing `skills/` loads silently; a skill that
  exists but fails to read or validate is logged and dropped.
- `output: "standalone"` does not trace files read from disk, so the Dockerfile `COPY` +
  `outputFileTracingIncludes` are what stop production running with zero skills and no error.

### Data Flow

1. User message → `/api/agent/stream` SSE endpoint → `streamResponse()` in `agentService.ts`
2. Agent processes with tools from enabled MCP servers → streams incremental responses
3. Frontend uses `useChatThread()` hook with React Query for optimistic UI and streaming
4. Thread persistence via the repository layer → Drizzle → Postgres (threads + MCP server configs)
5. File uploads → `/api/agent/upload` → the object store (VersityGW, S3-compatible) → returns file URLs

### Thread lifecycle

- **A thread row is created by the first message, never by opening a screen.** `/` is the new-chat
  screen and renders `<Thread threadId={null} />`; `Thread` creates the thread inside its first
  `handleSendMessage`. "New" in the sidebar navigates to `/` rather than POSTing. Home is that
  screen's empty state (`renderEmpty`), not a separate page, so it changes none of this. Creating on mount
  is what filled the DB with empty "New thread" rows, one per refresh.
- **The title is derived from that first message** (`deriveThreadTitle`, word-boundary truncated;
  with no text, from its files: "Uploaded receipt.pdf and 2 more", "Pasted image")
  and passed to `POST /api/agent/threads`. The body is optional and the title falls back to
  `DEFAULT_THREAD_TITLE`, so a bare POST still works. There is no title-generating model call.
- **The URL is the active thread.** `useActiveThreadId()` parses the pathname; the sidebar's
  highlight and `useThreads().activeThreadId` both read it. Nothing mirrors it in React state.
- **The new-chat screen adopts its URL with `window.history.replaceState`, not `router.replace`** —
  a router navigation remounts the subtree and tears down the in-flight `EventSource` mid-stream.
  Because `replaceState` does not re-render, `Thread` also tracks the adopted id in state and passes
  it as `opts.targetThreadId` so the send targets the new thread's cache key.
- **Unsent text in the message box is kept per thread in localStorage** (`src/lib/chat/drafts.ts`,
  one key `cameron_composer_drafts`): keyed by thread id, or `new-chat` on the new-chat screen
  (`draftKeyFor`). Saved on typing, restored after mount (never in render: the server has no
  localStorage), cleared on send, on deleting the thread and on sign-out; pruned past 30 days and
  50 drafts. Text only: an attachment is an uploaded file a draft would keep pointing at after
  `files:orphans` deletes it. A link's starter wins over a saved draft.

### Key Components Structure

- **App shell** (`src/app/(app)/layout.tsx` → `src/components/shell/`, full detail in
  [docs/UI.md](docs/UI.md)): every app page shares one `AppShell`, so the sidebar and top strip
  persist across navigation (the `(app)` group adds no URL segment). **The sidebar carries
  app-level navigation**: New chat, Home (`/`, also active on `/thread/*`), Activity (`/activity`),
  Automated tasks (`/tasks`), Connections (`/settings/connections`) and Email (`/settings/email`), then the chat list, with
  Settings pinned at the bottom (one page, a section per URL: `/settings/general`, `model`,
  `connections`, `email`, `memory`, and under Advanced `capabilities`, `limits`, `redaction`; the old
  page URLs redirect; registry `src/lib/settings/sections.ts`, [docs/UI.md](docs/UI.md#settings)).
  **The top strip holds the notification bell** (needs-you count and list, from `/api/home`, Home's
  own query), so it stays when the sidebar is closed (no status dot or "local" label). Because the shell no longer remounts,
  the mobile overlay is closed on every pathname change.
- **Page primitives** (`src/components/ui/panel.tsx`, borderless since v11, full detail in
  [docs/UI.md](docs/UI.md#the-page-style)): a border or fill means a separate thing you act on;
  everything else sits on the paper. `PageBar` (22px title + one line)/`PageBody`, `Panel` (a mono
  label + content, no box; content bleeds 14px into the gutter), `panelRow` (hairline + hover
  fill) / `panelBlock` (hairline only, for forms), `columnLabel` (plain grey table heads, no
  band), `Status`/`StatusDot` + `RUN_STATUS` (sentence case; waiting is a soft amber pill),
  `tagClass` (pills). `/tasks`, the run page and Home are built from them; use them for new
  screens rather than one-off styles. **Decision cards** (`src/components/ui/approvalCard.tsx`)
  are anything that stops on the owner: `ApprovalCard` is a soft amber tile (`--decision`) with an
  icon chip (`kind`: lock = approve, ? = answer), cream inner fields (`--decision-surface`; the
  argument renderers switch with `in-[.decision]:`) and pill buttons (`decisionButton` amber,
  `quietDecisionButton` cream). **Once decided it renders `DecisionRecord`**, a plain row with no
  fill, so amber only means "waiting on you". The chat's approval card, `ElicitationCard`,
  `QuestionCard` and the run page use it; Home's Needs you and `/tasks`' waiting runs use
  `WaitingHeading` + `DecisionTile`.
- **Context Providers**: `UISettingsContext` (UI state + model settings persisted to `localStorage`
  under `agent_model_settings`). The active thread is NOT in a context — it is derived from the URL
  by `useActiveThreadId()`, so there is one source of truth.
- **Custom Hooks**: `useChatThread`, `useMCPServers`, `useThreads` for data domains
- **Message Components**: `AIMessage` (prose only — tool calls riding on it are rendered by
  `ToolActivityGroup`, not here), `HumanMessage`, `ErrorMessage`. Both message bodies render
  markdown through `MessageMarkdown`; only the agent's (`math`) gets KaTeX, and only for
  `$$…$$` (`singleDollarTextMath: false`), so "$12 and $15" stays text in both. A
  table is wrapped in `.cameron-table-scroll`, which scrolls sideways when it is wider than the
  message (`overflow` does nothing on a `display: table` element).
- **Tool rendering** (`src/components/toolRenderers/`): `config.ts` maps each **built-in** tool to a
  view for its **arguments** and its **result** (`sql`, `table`, `receipt`, field grids); anything
  not listed — every MCP tool, anything added later — falls back to `json`. A closed catalog with an
  open fallback: the payload SELECTS a client-owned renderer, it never describes one. Keyed on tool
  name rather than sniffed from the payload, because sniffing predicates are a second contract that
  drifts. `config.test.ts` pins every key to a really-registered tool, so a rename can't silently
  drop a tool back to JSON.
- **A call and its result render as ONE card** (`ToolActivityGroup.tsx`). The wire delivers them as
  two messages — the call on an AI message, the result as its own `tool` message — and the template
  drew two cards for them. `buildThreadItems()` (`src/services/toolActivity.ts`) pairs them by
  `tool_call_id` (never by adjacency: results arrive when they resolve, and a paused call never gets
  one) and groups CONSECUTIVE calls into one card. Collapsed by default.
  - **Header label**: a single call gets its own gist (`run_sql · 37 rows`); several get a generic
    `N tools called`, because no summary spans differently-shaped payloads. `summarizeResult` takes
    the tool name so `ok: true` reads as "written" only for a **mutating** tool.
  - **Two things are never collapsed**: a gated call's ARGUMENTS (you cannot approve what you cannot
    read) and a CHART (it is the answer, not a detail — and it renders with no JSON receipt under
    it). A drawn chart leaves the collapsed list entirely.
  - There is no global "hide tools" toggle any more; collapsing per card replaced it.
  - **A result can also escape the collapse** with `open` in the renderer config: `true` always
    (a delete preview the user reviews), `"ok"` only when the payload has `ok: true` (the memory
    notice for `remember` / `forget`, whose failures the agent retries unseen). See
    [docs/MEMORY.md](docs/MEMORY.md).
- **Design tokens** (`src/app/globals.css`): paper ground / ink text / one amber `--brand`, mapped
  ONTO shadcn's semantic names so `ui/*` inherits them. `--decision`, `--decision-surface` and
  `--decision-foreground` (5.5:1 on the tile) are the decision tile, its cream fields and its
  secondary text. Amber marks the approval boundary and
  each page's primary CTA (Save / Add — `primaryButton` in `src/components/ui/formStyles.ts`, which
  every settings-style form shares), and nothing else: not toggles, links or data (charts avoid it). One exception: the usage gauge's icon from 80% full. `--muted-foreground` must stay ≥4.5:1 on paper (`--faint` is the decorative-only
  escape hatch). Agent markdown is restyled under `.cameron-md .wmde-markdown …` — MDEditor ships
  its own stylesheet at equal specificity, so overrides must chain BOTH classes or they silently
  lose.
- **Agent Services**: `src/services/agentService.ts` handles streaming, `src/services/chatService.ts` manages UI state

### Database Layer (Drizzle + repository seam)

- **ORM**: Drizzle ORM over `pg`. Schema is plain TypeScript in `src/lib/database/schema.ts` (no
  codegen, no separate DSL). The single client lives in `src/lib/database/db.ts`; config in
  `drizzle.config.ts`.
- **Repository seam**: application code NEVER imports Drizzle directly. All DB access goes through
  the `src/lib/repositories/` files (`threadRepository`, `mcpServerRepository`, `transactionRepository`,
  `categoryRepository`, `analyticsRepository`, `configRepository`, `mcpServerCatalogRepository`, `memoryRepository`, `taskRepository`, `toolGrantRepository`, `writeRecordRepository`, `modelUsageRepository`, `channelSettingRepository`, `channelMessageRepository`, `channelNotificationRepository`, `securityEventRepository`, `sessionRepository`), which return **plain domain objects**
  (`ThreadRecord`, `MCPServer` in `src/types/mcp.ts`; `Transaction`, `Category` in
  `src/types/finance.ts`; `ConfigEntry` in `src/types/config.ts`; `Memory` in `src/types/memory.ts`), not Drizzle row types. This keeps the persistence layer swappable — replacing the ORM touches only these files.
  Add new DB access as repository functions, not inline queries.
- **Sanctioned raw-SQL exception**: `analyticsRepository.runReadOnlyQuery` runs agent-authored SQL for
  the `run_sql` tool. It is the ONE place raw SQL executes; it runs inside a Drizzle `db.transaction`
  marked `SET TRANSACTION READ ONLY` + `statement_timeout` + `SET LOCAL ROLE cameron_analytics`,
  always rolls back (throws an internal sentinel after capturing rows), and caps rows. Failures
  throw `QueryError` (in `sqlGuard.ts`) carrying the SQLSTATE. **What `run_sql` can read is the
  role's grants** (migration `0006_analytics_readonly_role.sql`), not a filter in code: a new
  finance table needs both a `describe_finance_schema` entry and a `GRANT SELECT … TO
cameron_analytics` migration, and `analytics.test.ts` fails if the two differ. Migrations must
  run as a superuser (the migration checks and raises otherwise). It goes through Drizzle (not a raw `pg` client) to
  keep the seam intact — a dedicated `pg` client can be reintroduced if finer control is needed. Do
  not run raw SQL from routes/tools directly.
- **Atomic bulk import**: `transactionRepository.importWithCategories(rows)` resolves/creates
  categories (in bulk — distinct names, one lookup + one insert) and inserts the transactions inside a
  SINGLE `db.transaction`, so a failed insert rolls back any categories created. Rows carry the
  category as a NAME (`ImportRow.categoryName`); the repo maps names→ids. The CSV import tool uses this
  instead of per-row category calls.
- **Bounded reads report the true total**: `transactionRepository.list` returns
  `{ rows, total }` (a `TransactionPage`), not a bare array. `total` is the count matching the
  filters _ignoring_ the limit, so callers can tell a capped page from a complete one; the COUNT
  only runs when the page came back full. New bounded list functions should follow this shape —
  returning rows alone makes truncation invisible to the agent.
- **Transaction repository types** (inputs, pages, snapshots, guarded results) live beside it in
  `transactionTypes.ts`, so callers can name them without importing the database client.
- **Guarded edits**: `transactionRepository.updateIfUnchanged` / `removeManyIfUnchanged` lock the
  rows, compare each one's `version` (the raw `updated_at` literal, from a `TransactionSnapshot`)
  and write in one transaction, returning `not_found` / `stale` instead of throwing. The old
  unguarded `remove` is gone; add any new transaction write the same way.
- **Paged reads use a cursor, not an offset**: `threadRepository.list({ limit, cursor })` returns
  `{ rows, total, nextCursor }` (a `ThreadPage`) and the wire cursor is `(updatedAt, id)` as ISO.
  Offsets are wrong here because the sort key `updatedAt` moves while paging — a message in an older
  thread reorders the list, so pages skip or repeat rows. `GET /api/agent/threads` takes
  `limit`/`cursorUpdatedAt`/`cursorId` and returns `{ threads, total, nextCursor }`; the sidebar
  pages it with `useInfiniteQuery` (`THREADS_PAGE_SIZE`). It lists `kind = "chat"` only
  (`listWhere`): a task run's thread is shown as its run.
- **Timestamp columns are `mode: "string"` and return NAIVE literals that are already UTC**
  (`"2026-09-05 10:20:18.013"`). `new Date(...)` on one reads it as LOCAL time and silently shifts
  it by the server's offset. Every repository reads them through `columnToDate` /
  `columnTimestampToIso` and writes comparisons through `toColumnTimestamp`, all in
  `src/lib/database/timestamps.ts`; any new code reading these columns must do the same. This bug is
  invisible: a shifted value still parses, and a shifted cursor still queries — it just matches
  nothing and ends the list early. (Until #44 only `threadRepository` did this, so every
  transaction's `occurredAt` came back an hour off on a UTC+1 host.)
- **Amounts are major units everywhere** (`amount numeric(14,2)`, always positive, direction in
  `type`): stored, returned by every tool, and seen by `run_sql`. There is no cents column and no
  conversion step — a unit that differed between tools made the agent report $7.00 as $0.07 (#43).
  `numeric` is exact; Drizzle's `mode: "number"` parses it, while raw `run_sql` results return it
  as a string.
- **Error translation** lives in the repositories: a duplicate name surfaces as `ConflictError`
  (→ HTTP 409); a missing row returns `null`/`false` (→ HTTP 404). Routes check return values, not
  driver error codes.
- **`security_event` is insert-only** (v11, [docs/SECURITY_LOG.md](docs/SECURITY_LOG.md)): sign-ins,
  revoked sessions and approval decisions (one `approval_decision` per call of every resolved
  approval: chat resume, run resume once claimed, `alwaysAllow: true` for "Always allow";
  `logApprovalDecisions` in `src/lib/security/approvalLog.ts`, which takes the route's
  `actorOf(headers, owner)`). `securityEventRepository` has `record` and `list` only,
  and migration `0025` adds triggers refusing UPDATE, DELETE and TRUNCATE for every role. Kinds and
  each kind's `detail` are a closed catalog (`src/lib/security/events.ts`, imports only zod,
  strict schemas, size-capped): no secrets, tokens, email contents or figures. Not granted to
  `cameron_analytics` (the migration checks), and left out of the eval reset (TRUNCATE is refused).
- **Encrypted columns**: `mcp_server.env`, `headers`, `auth_tokens`, `client_info`, `oauth_client` hold
  `secretBox` envelopes; the row id + column are bound as AAD (`secretContext()`), so a value
  copied between rows won't decrypt. Never read or write them outside the repository.
- **`config` is settings, not a secret store**: `(key, value, updated_at)` only — no `description`
  column, because that varies per key, not per install, and no code would read it. Absent from
  `describe_finance_schema` and not granted to `cameron_analytics`, so `run_sql` cannot read it;
  still, don't put credentials there.
- **`memory` holds owner preferences no code reads** (v7, [docs/MEMORY.md](docs/MEMORY.md)):
  `title` is unique ignoring case (`memory_title_key` on `lower(title)`), and a duplicate is a
  result, not an error: `memoryRepository.create` returns `duplicate_title` with the memory holding
  it, so the caller can replace it. `source_thread_id` has no FK, so deleting a thread keeps its
  memories. Limits (length, count) belong to the tool, not the repository. Not granted to
  `cameron_analytics`, and wiped between eval runs (`RESET_TABLES`).
- **Tables**: `thread` (minimal metadata plus `last_error`, the last failed run, and `kind`, `chat` or `task`; actual history in LangGraph checkpoints) and `mcp_server`
  (stdio/http with conditional fields + OAuth token/state columns; JSON columns for flexible config).
  `drizzle.config.ts`'s `tablesFilter` must list every app table, or drizzle-kit ignores it.
  `id` columns are text (app-generated uuids); `updated_at` is app-managed (set on writes).
- **Naming convention**: physical DB identifiers are lowercase `snake_case` (Postgres norm — avoids
  forced quoting). TypeScript property names stay camelCase, mapped via the column helper's first
  arg (e.g. `createdAt: timestamp("created_at")`). New tables/columns follow this pattern.
- **Migrations**: live in `drizzle/` (SQL + `meta/` journal & snapshot), applied with `pnpm db:migrate`.
  Commit generated migrations. Prefer editing `schema.ts` + `pnpm db:generate`; hand-edit the SQL only
  for renames/data moves that codegen can't express (see `0000_init_snake_case.sql`).
- **Checkpointer is separate**: the LangGraph `PostgresSaver` (`src/lib/agent/memory.ts`) manages
  its own tables via its own `pg` connection and does NOT go through Drizzle or the repositories.
- **Deleting a thread spans BOTH stores**: the `thread` row (Drizzle) and the checkpointer's tables
  holding the messages. `DELETE /api/agent/threads` calls `deleteThreadCheckpoints(id)`
  (`src/lib/agent/memory.ts`) before `threadRepo.remove(id)`; any new deletion path must clear both,
  or the messages are orphaned. `setupCheckpointer()` in the same file is the shared setup guard.
  **Every function there awaits it before touching the checkpointer, reads included**: an upgrade can
  add a column its reads select, and only `setup()` adds it (`memory.test.ts`).

### MCP Server Management

- **`/settings/connections`** (`src/app/(app)/settings/connections/page.tsx`, components in `src/components/connections/`)
  is a grid of server tiles (icon, name, address, description, state, switch). A server waiting
  on sign-in is an amber tile with its Sign in button; everything else (tools, privacy, sign-in
  and setup, edit, remove) is on its own page, `/settings/connections/[id]` (`ServerDetail`).
  Adding is `/settings/connections/new` (`AddConnection`), with the OAuth callback URL always
  shown above the form: one server opens its page, a batch returns to the grid. The callback URL and the stdio notice sit in a "For developers" fold.
  A tile's state comes from the pure `serverView.ts` (`stateOf`). A signed-in server's page has
  **Disconnect** (`POST /api/mcp-servers/{id}/sign-out`): tokens and any sign-in in progress are
  deleted (`clearOAuthCredentials(id, "signin")`), the pooled connection closed, the OAuth client
  kept; nothing is revoked at the provider. Named for connections in
  general, not MCP, so other kinds can join it later. Stored in the DB and read by the agent on
  every message, so a change applies from the next message with no restart.
- **The form and the JSON are two views of one draft.** All conversion lives in the pure
  `src/lib/mcp/configParse.ts` (tested beside it): it reads the `mcpServers` / VS Code `servers`
  block, a bare map, a single object or a `"name": {…}` fragment, infers the transport when
  `type`/`transport` is absent, and judges each server separately. Switching JSON → form is refused
  while the JSON is invalid, so nothing is silently dropped. A paste holding several servers opens a
  checklist (`BatchReview`) and adds them one at a time with a per-server outcome.
- **Env values, headers, OAuth tokens, client info and pre-registered clients are encrypted at
  rest** (AES-256-GCM, `CAMERON_SECRET_KEY`), inside `mcpServerRepository` ONLY — see "Token
  Storage Security" in [docs/OAUTH.md](docs/OAUTH.md). Legacy plaintext reads through; every write
  seals; a missing key throws on the first secret write or envelope read, never writes plaintext.
  Servers created before encryption must be recreated. `code_verifier` and `oauth_state` are
  deliberately not covered.
- **The API never returns credentials**: every `/api/mcp-servers` response goes through
  `toPublicServer()` (`src/lib/mcp/publicServer.ts`), an ALLOWLIST — tokens, `client_info`, the
  verifier, the state and the client secret (reduced to `hasSecret`) stay server-side, and a new
  `MCPServer` field does too until it is listed. `env`/`headers` are sent because the form edits
  them. Until this, `GET` returned the whole decrypted row, tokens included.
- **Tools are listed on demand, one server at a time**: `GET /api/mcp-servers/{id}/tools` connects to
  that server only (enabled or not), then closes the client. Listing tools means connecting (for stdio,
  spawning a process), so nothing connects on page load and no tool count is stored — a stored count
  goes stale while looking current. Failures are typed (`auth_required`, `invalid_config`, `timeout`,
  `connect_failed`), never an empty list.
- **A server's own title and icon** ([docs/MCP_IDENTITY.md](docs/MCP_IDENTITY.md)): after every
  connect, `openSession` hands the server's `serverInfo` to `recordServerIdentity`, detached. It
  saves the cleaned title/description/website and an icon (declared icons, else the site's own
  favicon) in `mcp_server_identity` (migration `0029`), fetched https-only on the server's own
  site and checked to be an image. Served by `GET /api/mcp-servers/{id}/icon` under the
  stored-file CSP (the proxy picks it by path, `servesStoredFile`); the API gives `iconUrl`.
- **A server's results can be redacted** before the model reads them, per server (links and/or
  email addresses, both off by default; `mcp_server.redact_links` / `redact_emails`, migration
  `0022`, checkboxes on its card): `createToolResolver` (`pool.ts`) wraps the resolved tool in
  `redactingTool` (`redactResults.ts`), which redacts every string in the result and artifact,
  keeping ids, numbers and shape. App side only: the disclosure package knows nothing of it.
  [docs/PRIVACY.md](docs/PRIVACY.md).
- `toServerConfig()` (`src/lib/mcp/serverConfig.ts`) turns a row into a client config, and
  `openSession()` (`src/lib/mcp/connector.ts`) connects it for BOTH the agent and the probe, so
  the page connects exactly the way the agent will.
- **Adapter is `@langchain/mcp-adapters` 2.x on MCP SDK v2 (`@modelcontextprotocol/client`)**;
  `@modelcontextprotocol/sdk` (v1) is gone, OAuth code included. Tool names are the adapter's
  default `server_tool`, and the disclosure package builds the same names (`prefixedToolName()`),
  so the connector renames nothing. Elicitation is on (`elicitation: true` per server): a server's
  question mid-call is an `mcp_elicitation` interrupt the owner answers on a card, see
  [docs/MCP_ELICITATION.md](docs/MCP_ELICITATION.md). v2 config is strict: unknown
  keys throw at construction, and stdio `args` is required.
- Tool names are prefixed `server_tool`; server names are restricted to `[A-Za-z0-9_-]` in the form
  because the prefix becomes part of a provider tool name.
- HTTP servers may require OAuth authentication - see [docs/OAUTH.md](docs/OAUTH.md). Saving an
  HTTP server probes it and records its OAuth status before responding (the Connect button only
  renders for `REQUIRED` / `EXPIRED` / `UNKNOWN`, so a NULL status hid sign-in entirely), and a
  401 at connect time records `REQUIRED`/`EXPIRED` and returns `auth_required`. The check route
  delegates to the SDK's `auth()` — never hardcode a scope in the client metadata.
  - **Two client sources, one flow** (`src/lib/mcp/clientSource.ts`): dynamic (DCR, cached in
    `client_info`, disposable) or pre-registered (`oauth_client`, the owner's config: never
    deleted by invalidation, which drops only the sign-in). Set means pre-registered, no mode
    flag. A pre-registered server is `REQUIRED` by declaration, not by probe — a server may
    answer everything but `tools/call` unauthenticated. Its scope goes to `auth()`
    (`provider.requestedScope`): the SDK ranks the server's `scopes_supported` above client
    metadata. Its `authorizationParams` (extra query parameters the owner adds) are added in `redirectToAuthorization`; reserved ones (`RESERVED_AUTHORIZATION_PARAMS` in the
    zero-import `src/lib/mcp/oauthClient.ts`) are refused on save and skipped there.
  - **One callback, `/api/mcp/oauth/callback`** (`oauthCallbackUrl()`), shown with a copy button on
    `/settings/connections` so it can be pasted into an OAuth client first. The server is found by the
    single-use `oauth_state` the provider's `state()` stored (unique index); an unknown state is
    refused — that is the CSRF check. A dynamic client registered for another redirect URI
    (the old per-server path) reads as absent, so the SDK re-registers.
  - **The client secret is write-only**: an edit that omits it keeps it, `null` removes it, the
    JSON tab never shows a stored one. A new client id, scope or authorization parameter clears
    the tokens and asks for Connect again (`sameSignIn`): kept tokens would stay `CONNECTED`
    under the old consent, hiding Connect. A new secret alone keeps them.
- **Progressive disclosure** ([docs/MCP_DISCLOSURE.md](docs/MCP_DISCLOSURE.md), read it before
  changing this code): the model sees a short list of capabilities plus `load_tools`, and a tool's
  definition only once a search has loaded it; nothing connects until a tool is called. A loaded
  tool's definition is saved in the thread (`toolDefinitions`), so it stays offered after its
  server is removed or turned off, and a call to it returns `server_unavailable`. The logic
  is the workspace package `packages/mcp-disclosure`, which must not import app code or the MCP
  client library; `src/lib/mcp/connector.ts` is the only file using the adapters.

### Server questions (MCP elicitation)

Full detail in [docs/MCP_ELICITATION.md](docs/MCP_ELICITATION.md). The load-bearing invariants:

- **A server's question is not an approval.** It comes during a call the gate already approved. A
  run pauses on one or the other, never both, and the run's output (`__interrupt__`) says which:
  on a question, `streamMessages` reports no pending approvals and sends a `pendingElicitations`
  marker (read via `readAsks`; Cameron's own questions ride on it as `pendingQuestions`). The client counts only markers after the owner's last
  message, clears them once answered, and renders `ElicitationCard` on the matched call.
- **A suspended call has no result.** langchain settles a call still paused at the end of a run
  with `undefined` output; `pumpToolCalls` skips it, since `""` would close the call and hide the card.
- **Answers are refused, never defaulted**: `resolveElicitationAnswers`
  (`src/services/elicitationAnswers.ts`) checks every answer against the pending questions and
  their schema before the resume (`answers=` on the stream route, built by `buildAnswersResume`).
- **Declined or dismissed** results get a `[cameron]` note (`elicitationNoteMiddleware`, keyed by
  call id through the run's `configurable`), because the server's withheld result looks like "no
  matches".
- **Grants never answer a question**: a task run pauses with reason `server_request`. The eval
  runner declines every question (`declineAll`).
- The server's message is untrusted (it can quote an email subject): the card renders `**bold**`
  only.

### Tool Approval Workflow

- `approvalGateMiddleware` (installed in `src/lib/agent/index.ts`) pauses on every call
  `requiresApproval` names — a built-in write or any MCP tool — and emits langchain's batched
  `HITLRequest` interrupt; built-in reads, memory and `load_tools` run without pausing. A call the
  disclosure middleware answers itself (`server_unavailable`, `unknown_tool`, `auth_required`) is
  still approved first: the gate runs after the model, before any tool is resolved.
- **The system prompt says a successful result means the write is done** (`prompt.ts`, "How approval
  actually works"): the agent never sees the pause, and without it called approved writes pending
  (eval `approved-chat-write-reported-as-done`).
- **The server says which calls are pending; the client never infers it.** Once a run settles,
  `streamMessages` re-emits the AI message carrying `pendingToolCallIds` — the calls the model
  requested that never executed, which is exactly what the gate paused. The frontend shows the
  approval UI for those ids and, once every one has a decision, re-opens the stream with
  `decisions={"<callId>":"allow"|"deny",…}` (empty content); the SSE contract is otherwise unchanged. Position in the message list is NOT a pending signal:
  tool results and later AI text both arrive after the call, so "is it last?" is wrong in both
  directions — it hid the gate on a real pause and offered APPROVE on read-only tools.
- `ToolActivityGroup` additionally requires `requiresApproval(name)` (`isGated` on the activity)
  before rendering the amber panel. Two independent conditions, because that panel claims the call
  needs your decision. Its copy says "writes to your data" for a built-in write (`isGatedTool`) and
  "a tool from a connected server" for an MCP call.
- **One decision per call, never one for the batch (#45).** The middleware batches every gated call
  of one model step into one interrupt and aligns decisions by POSITION; its `actionRequests` carry
  no call id. Each card records its own decision in `useChatThread` ("waiting for N more", with a
  `change` link) and the batch is sent only when all are in.
  `src/services/approvalDecisions.ts` (pure, tested beside it) owns the mapping: `readPendingBatch`
  rebuilds the order from the paused AI message's gated calls, and `resolveDecisions` checks it
  against the action requests (name + args) and **refuses** — nothing resumes — on a missing,
  unknown or invalid id or any misalignment. A decision is never defaulted or copied.
- **A denial sends the whole step back — by design, not a workaround.** Calls the model makes in one
  step form one plan, so they run together or not at all; a denial lets the model re-plan rather
  than run the rest of a plan the user partly refused. Don't "fix" it so approved siblings run.
  Mechanically: when any call in a batch is rejected, the middleware drops the APPROVED siblings
  and returns to the model, so those would vanish from the history unseen. `resolveDecisions`
  therefore rejects them with `HELD_BACK_MESSAGE` ("approved, not run — request it again"), and
  the agent re-requests them, gated again. The card says "not run" rather than pretending it ran. The eval harness answers interrupts through the same two functions.
- **A denial may carry the owner's reason** (v11): a decision is `"allow"`, `"deny"` or
  `{ "decision": "deny", "reason": "…" }`, checked only by `parseDecision`
  (`src/lib/agent/denyReason.ts`, zero imports) inside `resolveDecisions`: trimmed, blank = none,
  over 500 characters or on an approval refused. The denied call's rejection becomes
  `DENIED_MESSAGE` + `The user's reason: "…"`; held-back siblings are unchanged; the security log
  gets `withReason: true`, never the text. Deny on the card opens the optional note
  ([docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#deny-with-a-reason)).
- **Build the resume with `toResumeCommand()`, never your own `new Command`.** Under tsx the eval's
  `.mts` files load `@langchain/langgraph` as ESM and `src/` loads it as CJS: two `Command`
  classes. `createAgent`'s `invoke` checks `instanceof Command`, so a foreign one is merged into
  state as fresh input, the graph restarts, and the next model call carries the gated call with
  no result (a 400 on strict OpenAI-compatible endpoints). `approvalResume.test.ts` pins both.

## Project-Specific Patterns

### Agent Configuration

- `ensureAgent()` ensures Postgres checkpointer is initialized before agent creation
- MCP servers and their cached catalog are read on each agent creation; a server is connected
  only when one of its tools is called (pooled across requests)
- **The owner picks the provider and model in the app; nothing is inferred.** Supported:
  `google`, `openai`, `anthropic`, `openai-compatible` (any OpenAI chat-completions endpoint —
  Ollama, vLLM, Groq, OpenRouter, DeepSeek). There is no default pair and no env var for the
  choice: with nothing stored the app is unconfigured, and `/` says so instead of guessing.
- **Stored in the `config` table but deliberately NOT in `src/lib/config/catalog.ts`.** That
  catalog is the allowlist gating `set_config`, so keys absent from it are invisible and
  unwritable to the agent — Cameron cannot read or change which model it runs on.
  `src/lib/agent/modelSettings.ts` owns read/write; `readModelSettings()` returning `null` is the
  single definition of "unconfigured".
- **API keys stay in env and are never read for readiness.** Settings names the variable each
  provider needs and never inspects it; a bad key surfaces as a failed message, not a pre-flight
  check. `/api/agent/config` never returns a key; it does return the compatible endpoint's base URL,
  which the settings form and the model picker need. A failed chat points to the model button, a run
  to Settings (`chat` in `describeRunError`).
- `buildAgent` uses an explicit `cfg.provider` + `cfg.model` when given (the eval path), else
  `cfg.modelSettings` (a chat's), else the default.
- **A chat can have its own model** (`thread.model_provider` / `model_name`, migration `0032`,
  [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#the-default-model-and-a-chats-own)); NULL follows the
  default, and new chats never pin one unasked. Anything about a chat's model reads
  `readThreadModelSettings(threadId)`, not `readModelSettings()`. Compatible models share the one saved
  endpoint: never store an endpoint per chat, it would be sent the shared key. Task and email runs
  always use the default.
- **Claude's prompt cache is asked for in one middleware**, `promptCaching`
  (`src/lib/agent/promptCaching.ts`, [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#prompt-caching)):
  `anthropic`, and `anthropic/…` models on OpenRouter only (with `session_id` = the thread id). It
  must stay inside every middleware that changes the system prompt, and off the `llm` that
  `read_document` shares. Anything that varies per call at the start of the prompt (tools, system)
  makes every call pay in full.
- **Which model did what is recorded** (`src/lib/agent/modelMark.ts`,
  [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#which-model-wrote-what)): a reply is marked only when
  its model differs from the thread's last mark, so read it with `lastModelMark` / `modelOfCall`,
  never from one message. Marks hold the owner's settings; the provider's name (`reported`) is
  missing for Gemini and for streamed Claude. `write_record.model` is the model that **asked** for
  the call; `task_run.models` lists a run's models (`recordRunModel` before every attempt and
  resume; a new path that runs one must call it). Migration `0031`.
- **What each model call used is recorded** (`model_usage`, migration `0033`, `src/lib/usage/`,
  [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#tokens-and-cost)): tokens, and the cost only when the provider
  reports it (OpenRouter); null is "not reported", never zero, and there is no price list.
  `usageMiddleware` must stay innermost so a retried step counts every attempt; any other model call
  (`read_document`, a server's summary) records itself with `createUsageRecorder`, so a new one must too.
  A saved reply with no row (`reply_id`) is read from its own usage. `CHAT_MESSAGE_LIMIT` is shown on the
  message box but stops nothing yet. [docs/UI.md](docs/UI.md#usage)
- **A model is told when earlier replies aren't its own** (`modelSwitchNoteMiddleware`,
  [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#when-the-model-changes)): one note per request, never
  saved, placed by the marks after the other model's last reply and its results, inside
  `toolFailureMiddleware`. Its wording is prompt text: change it with the evals
  (`eval/cases/modelSwitch.cases.mts`).
- **Documents can be read by another model** (`read_document`, [docs/DOCUMENTS.md](docs/DOCUMENTS.md#which-model-reads)):
  first the one picked under "Reading documents" on `/settings/model` (`document_model_*` keys, also
  outside the catalog), then `CAMERON_DOCUMENT_MODEL_PROVIDER` / `_MODEL` / `_BASE_URL`, then the chat
  model (`resolveDocumentModel`, `src/lib/config/documentModel.ts`). `CAMERON_DOCUMENT_MODEL_API_KEY`
  is the reader's own key. Variables set wrong are never ignored: production refuses to start, and
  in development `read_document` returns `reader_misconfigured`, never reading with the chat model.

### API Route Patterns

- **Every handler starts with `requireOwner()`** (see "Owner sign-in"); a new route fails
  `routeProtection.test.ts` until it does or is exempted there with a reason
- **A state-changing request must be same-origin** (the proxy, "Request hardening"): test an
  unsafe route by hand with `-H "Sec-Fetch-Site: same-origin"`. A route the gate resumes on a GET
  must be added to `needsSameOrigin`
- Stream endpoints use `dynamic = "force-dynamic"` and `runtime = "nodejs"`
- Query params for streaming: `content`, `threadId`, `decisions`, `answers`, `questions`
  (deliberately NO approval-bypass param — see the approval workflow above — and no model: a chat's
  model is read from its thread). A task run's thread
  is refused (409); it resumes through `POST /api/tasks/runs/{id}/resume` (JSON body, same rules)
- MCP server CRUD follows REST patterns in `/api/mcp-servers/route.ts`; `/api/memories` follows the
  same shape (`GET` lists, `DELETE ?id=` forgets) for the `/settings/memory` page
- File upload endpoint: `/api/agent/upload` accepts multipart/form-data, returns file metadata

### Streaming Architecture

- SSE with React Query: `useChatThread` manages optimistic UI + streaming updates
- Message accumulation: Frontend concatenates text chunks by message ID
- Tool approval flow uses Command objects with `resume` action
- **`src/services/messageStream.ts` owns the chunk ordering**, split out of `agentService.ts`
  because that module reaches Postgres at import time and a unit test must stay free. It merges the
  run's independent projections (`messages`, `toolCalls`, `values`) into one ordered queue.
- **A tool result is emitted when it RESOLVES, never when the run ends.** Only tools listed in
  `src/lib/agent/artifactTools.ts` (`render_chart`) may await `run.output` to pick up their
  client-only artifact. Waiting whenever an artifact is merely absent is indistinguishable from
  waiting for one that will never come — it parked the pump on every ordinary tool and pushed all
  results to the end of the turn. `messageStream.test.ts` pins both this and the pending contract.
- **A result a middleware returned itself is streamed from the state.** The disclosure middleware
  answers some calls without running the tool node (`server_unavailable`, `auth_required`,
  `unknown_tool`), so they never appear on `run.toolCalls`. `streamMessages` also takes results
  from `run.values` snapshots and the final state, for calls this run requested, each sent once
  (`pushResult`). Without it the result showed only after a reload, and the call was reported as
  `pendingToolCallIds`, the approval signal.
- **A malformed tool call is retried, never dropped silently.** Arguments that don't parse land in
  `invalid_tool_calls` (or, in LangChain's v1 output format, only as `invalid_tool_call` content
  blocks: read both, via `findInvalidCalls`). The agent never runs such a call, so with no valid
  calls the turn just ended. `invalidToolCallMiddleware` (`src/lib/agent/invalidToolCalls.ts`,
  installed just inside disclosure so it sees the full tool list) re-asks the model up to
  `MAX_INVALID_CALL_RETRIES` times with a correction (`invalid_arguments`, or `unknown_tool` for a
  tool not offered) that is never saved to the thread; after that the response ends with a
  visible notice. The stream shows the same notice live for every malformed attempt.
- **A tool that throws becomes an error result, never a failed run.** With any `wrapToolCall`
  middleware installed (disclosure is one), langchain rethrows a tool's error instead of
  returning it, which ended the turn and left the call without a result. `toolFailureMiddleware`
  (`src/lib/agent/toolFailures.ts`, OUTERMOST) catches it and returns
  `{ ok: false, error: "tool_failed", message }`, with the message capped at
  `MAX_TOOL_ERROR_CHARS` (the full error goes to the server log). Interrupts and aborts still
  propagate. The stream's `run.toolCalls` still rejects that call's `output` with the raw error,
  so `pumpToolCalls` skips a call with status `error` and sends the result from the state
  instead. The same middleware answers a call left without a result (a run that died
  mid-call) with `not_finished`, in the request only, and the chat shows such a call as
  "did not finish" once nothing is streaming (`buildThreadItems(…, { settled })`).
- **One run per chat thread** ([docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#server-sent-events-sse-flow)):
  the stream route holds `claimThread` (`src/lib/chat/runClaims.ts`, in memory, on `globalThis`)
  from before `streamResponse` until any failure is saved; deleting a chat takes it too. A second
  request gets an SSE `refused` event (`thread_busy`; `resume_refused` for decisions or answers
  nothing waits on), never a saved error. Any new path that runs a chat thread must take the claim.
  History returns `{ messages, running }`, and a screen not streaming the run polls while
  `running`. Chat runs stop after `CHAT_RUN_TIMEOUT_MS`.
- **A message sent while an approval waits replaces it**: the step's call ids are saved on that
  message (`replacedCallIds`, `src/lib/agent/replacedCalls.ts`), so the card says "Not run" and
  `answerDanglingCalls` gives the model `not_run`. Without that record it is `not_finished`, which
  may have taken effect: never show "not run" for one.
- **A closed tab is not a failed run.** The stream route writes through `createSseSink`
  (`src/app/api/agent/stream/sseSink.ts`): once the client disconnects, writes are dropped and
  the route keeps draining the run, so it finishes. Before, the first write after a disconnect
  threw and the run was saved as failed ("Controller is already closed"). A task run no longer
  resumes through this stream at all (its run page posts to the server-owned resume).
- **A failed run is saved on its thread, not in the conversation.** The stream route's catch
  calls `recordRunError` (`agentService.ts`), which turns the error into
  `{ code, message, detail }` with `describeRunError` (`src/lib/agent/runErrors.ts`, a leaf the
  client also imports). The message says what to do, naming the selected provider's key env var
  for a 401. That is written to `thread.last_error` and sent as the SSE `error` event.
  `fetchThreadHistory` appends it as a `type: "error"` message, so a reload still explains the
  unanswered message. `streamResponse` clears it when the next run starts. It never enters the
  checkpoint, because the model would read it on the next turn. `ErrorMessage` renders it:
  laid out like an agent reply, with the raw error behind "details".
- **Nothing is cleared from a long request** ([docs/MEMORY.md](docs/MEMORY.md#context-clearing)).
  Clearing old tool results made models invent ledger rows from documents they could no longer see,
  so it is off: only the eval harness turns it on (`contextClearingForEval` → `contextClearing()` in
  `src/lib/agent/contextEditing.ts`), to replay that. A conversation past the model's context fails
  with `context_too_long` (`isContextTooLong` in `runErrors.ts`), never retried in a task run. Don't
  install langchain's `contextEditingMiddleware` or `summarizationMiddleware`: both rewrite the saved
  thread (`contextEditing.test.ts` pins that Cameron's copies the messages first).
- **Dedup and React keys are `type:id`, not `id`.** Ids are unique only within a type (an AI
  message's synthetic id and a tool message's call id are different namespaces).

## File Upload & Storage

### Object store (VersityGW)

- **VersityGW** (posix backend: S3 over a plain directory, object metadata in extended attributes)
  runs in Docker alongside Postgres, replacing MinIO, whose project was archived
  ([why](docs/MOVING_TO_VERSITYGW.md#why-versitygw)). The
  app is unchanged: it only speaks S3. Images are pinned by tag and digest.
- **Bucket**: `uploads`, created by a one-shot pinned `rclone` (`createbucket`) and **private**
  (nothing grants anonymous access). Uploads hold receipts and statements, so a
  bucket anyone on the network can read breaks the "your data, your infrastructure" rule.
- **Browsers never talk to the object store.** They fetch `/api/files/{key}` (`src/app/api/files/[key]/route.ts`),
  which serves only keys the upload route mints (`<uuid>.<ext>`, checked by `isServableFileKey`
  in the zero-import leaf `src/lib/storage/fileUrl.ts`). `HumanMessage` builds the URL from the
  stored KEY, not the stored `url`, because threads from before this change saved direct bucket
  links. This also removed `S3_PUBLIC_URL`: only the server needs to reach `S3_ENDPOINT`.
- **Every stored file's bytes are checked against its claimed type** (v11,
  `verifyFileType` in `src/lib/storage/fileType.ts`, a zero-import leaf): PNG, JPEG and PDF by
  signature, Markdown/plain text/CSV as valid UTF-8 with no NUL byte. The upload route refuses a
  mismatch (400, `field: "content"`, a `code` and a message the chat shows); an email attachment
  is skipped and named in the run's message. **The verified type is what is stored and served**
  (key extension, `Content-Type`), never the browser's or the email's claim; `image/jpg` and
  `application/csv` become `image/jpeg` and `text/csv`, and a PNG claimed as JPEG (or the
  reverse) is accepted as the type its bytes are. Any other mismatch is refused.
- **A file is deleted once nothing references it** (v11, `src/lib/storage/fileCleanup.ts` over the
  pure `fileRefs.ts`; the reference map is in
  [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#deleting-files)). References: every thread's latest
  checkpoint (read with `threadStateText()` in `agent/memory.ts`), `document.file_key`,
  `write_record` args/results/`before` (every origin), `task_run.summary`, memories; a key counts as referenced when its
  UUID appears anywhere in them. Each deletion path (a chat, a run's transcript, a task, a record removed from Activity,
  `delete_transaction`, a run write's undo) reads the keys of what it deletes **before**, deletes
  from the database, then calls `releaseFiles(keys)`: detached, one at a time, best effort, never
  failing the owner's action. When unsure, keep: an orphan is fine, a dangling reference is not.
  `removeManyIfUnchanged` also deletes the `document` rows no transaction points to any more and
  returns their `fileKeys`. A new deletion path must do the same, or its files stay forever.
  **`pnpm files:orphans`** lists (dry run) or `--delete`s uploads nothing references, older than
  24 h ([docs/DEPLOYING.md](docs/DEPLOYING.md#files-nothing-references)).
- **No web console.** **S3 API**: http://localhost:9100 (loopback, dev credentials `minioadmin`
  from `.env.example`; production refuses that and the other known defaults).
- **A copy of the data must keep extended attributes** (`cp -r` does not): see Backing up above.

### Supported File Types

- **Images**: PNG, JPEG (max 5MB)
- **Documents**: PDF (max 10MB)
- **Text**: Markdown, Plain text (max 2MB)
- **Data**: CSV (max 5MB)

### Production Migration

To switch to AWS S3, Cloudflare R2, or other S3-compatible storage:

1. Update `.env` variables:

   ```bash
   S3_ENDPOINT=  # Empty for AWS S3, or your provider's endpoint
   S3_ACCESS_KEY_ID=your_production_key
   S3_SECRET_ACCESS_KEY=your_production_secret
   S3_FORCE_PATH_STYLE=false  # false for AWS S3/R2
   ```

2. No code changes required - AWS SDK handles the rest!

### File Upload Flow

1. User selects files (up to `MAX_ATTACHMENTS`, 10 per message) in `MessageInput` component, pastes an image (Ctrl/Cmd+V) or drops files on
   it: all three go through its one `uploadFiles`. A paste carrying text stays text (a spreadsheet
   copy also carries a picture of itself); a clipboard image's generic `image.png` becomes
   `pasted-image-<time>.png` (`src/lib/chat/transferFiles.ts`)
2. Files uploaded to the object store via `/api/agent/upload` endpoint
3. File metadata (URL, key, name, type, size) stored in message options
4. The model gets a `fileKey` reference, never the bytes (`processAttachmentsForAI` in
   `src/lib/storage/content.ts`); it reads an image or PDF with `read_document`, a CSV with
   `inspect_csv`

### Storage Libraries

- `@aws-sdk/client-s3` - S3 client (works with VersityGW + AWS S3)
- `@aws-sdk/lib-storage` - Multipart uploads for large files
- Storage utilities in `src/lib/storage/`

## Testing

Unit tests only, via Vitest — see [docs/TESTING.md](docs/TESTING.md) for the full rationale.

- **`pnpm test` must stay free**: no model calls, no network, no DB, no API keys. Verify by
  stopping Postgres — the suite still passes. Anything needing those belongs in the future eval
  layer.
- **Tests live BESIDE the code** they test (`finance.test.ts` next to `finance.ts`), so a tool +
  its test is a self-contained unit that ports to another project. This comes from the
  [`tool-design`](https://github.com/agentailor/skills) skill and is deliberate; the future
  `eval/` tree is the opposite shape (centralized at the repo root, cross-cutting, paid).
- **Tool tests assert on the returned JSON payload** via `callTool` in
  `src/lib/agent/tools/testing.ts` — the same surface a future eval grades against, so assertions
  survive the move. Repositories are stubbed with `vi.mock`; fixtures (`makeTransaction`,
  `makeCategory`) live alongside the helper.
- **The defect class**: a tool description is a contract with a non-deterministic caller, and
  nothing else verifies the implementation honors it. When adding a tool, add its test in the same
  commit and cover every truncation / error / empty-result path — that's where agents get misled.
- `pnpm test` stays unit-only and free regardless of what the eval layer grows into.
- **CI** (`.github/workflows/`): `ci.yml` gates PRs on `pnpm test`, `tsc --noEmit`,
  `typecheck:eval`, `pnpm lint`, `pnpm build` and `format:check`; `release.yml` gates `v*` tags on `pnpm test` +
  `tsc --noEmit` before publishing the release. If a release for the tag already exists (written by
  hand), it skips creation and leaves that release untouched. Both workflows' tokens are read-only;
  only the release job may write.
- **Pinned, updated by Dependabot** (`.github/dependabot.yml`: npm, Actions, the Dockerfile; weekly,
  grouped): every action is pinned by full commit SHA with its version as a comment
  (`@<sha> # v7.0.1`), and the `node` base image by index digest (`node:24-alpine@sha256:…`). Pin a
  new action or stage the same way; never by tag alone.

## Evals (`eval/`)

Slow, paid, non-deterministic runs against the **real agent** and a **sandbox Postgres**. Never in
CI, never part of `pnpm test`. Full detail in [eval/README.md](eval/README.md).

```bash
docker compose -f compose.eval.yaml up -d   # sandbox stack (Postgres 5545, VersityGW 9110)
pnpm eval                                   # every case (most run once; a few repeat)
pnpm eval core csv                          # several filters: tags or parts of an id
EVAL_MODE=fast pnpm eval <id> -v            # force one run while iterating
pnpm typecheck:eval                         # free — the root tsc misses this tree
```

- **Which cases to run is decided by [eval/POLICY.md](eval/POLICY.md)**, not by habit. Nothing the
  model reads changed: none. One tool, skill or area: `core` (ten cases) plus that area's tags. A core
  prompt rule or unclear reach: the whole suite in fast mode. Then, in full, the new cases and what
  failed. An occasional mistake needs ten runs before and after. Evals are paid: ask before running.
- **Cases are grouped by defect class, not feature** (`eval/cases/*.cases.mts`): tool mis-selection,
  unnoticed truncation, the approval gate, prompt contracts. A case earns its place by covering
  something a unit test provably cannot.
- **Run policy is pass@k, defaulting to ONE run.** Repeats are opt-in per case (`RUN_POLICY.majority`
  / `.strict`) and each carries a comment saying why it earned one — they buy information only where
  behavior actually varies. A repo that gates merges on evals would default the other way; this suite
  gates nothing.
- **Deterministic graders only — no LLM judge.** Viable because the assertion target is usually a
  number, which has one spelling. A simulated user (below) generates the user's side of a
  conversation, but grading stays deterministic: the model produces **input**, never a verdict.
  Two rules when authoring: never let a negative grader stand alone (it passes vacuously on a run
  that did nothing), and only string-match **atomic** targets — assert structural facts (which tool
  ran, what's in the DB) instead of claims.
- **`FIXTURE` (`eval/seed.mts`) is the single source of truth** for expected figures, all derived
  from the seeding formula. Never hardcode a total in a case. Dining's 262 rows deliberately exceed
  `query_transactions`' 200-row cap — that truncation trap is the point.
- **`config` is truncated between runs** (`RESET_TABLES` in `eval/db.mts`, wider than
  `SEEDED_TABLES`): a case that establishes the owner's currency would otherwise leave it set, and
  the next case — whose premise is an _unestablished_ setting — would start already answered. A case
  needing the opposite declares `config: { currency: "EUR" }`, applied after the reset. Both halves
  earn their place: without the establish case the agent can silently default, and without the reuse
  case a settings store the agent re-asks past looks identical to one that works.
- **Order is graded, not just membership**: `toolCalledBefore(before, after)` exists because
  `toolCalled` is a set check — "asked, saved, then logged" and "logged under a guess, then saved"
  leave the same rows in the same tables, and only the order says which happened.
- **Multi-thread cases** (`threads: [{ prompt, user? }]`) run later conversations on NEW threads,
  in order; the database carries over, the conversation doesn't. `inThread(n, grader)` scopes any
  grader to one thread. **The agent is rebuilt per message** (`run.mts` passes the runner a
  factory), as in the app: `recall`'s description lists the memories present at build time, so one
  agent per run would hide a memory saved in thread 1 from thread 2. `memories: [...]` seeds
  stored preferences after the reset; `memorySaved` / `memoryCount` grade the table.
- **`runsAs` picks the app's agent** (`chat` by default, `task`, `email`), and so its tools. `EVAL_ASK_OWNER=off`
  withholds `ask_owner` from chat cases, for a baseline.
- **Approval cases** set `approval: "allow" | "deny"`, which keeps `approvalGateMiddleware` live (plain
  `bypassApprovalForEval` omits it entirely). Paused calls land on `RunCapture.interrupts` — the only
  evidence the gate fired, since `trajectory` looks identical either way. These cases mutate, so the
  fixture is re-seeded before each run.
- **Every run writes `eval/results/latest.json`** (plus a timestamped copy; both gitignored) with
  per-run grader verdicts, trajectories, interrupts, and final answers. Read that file rather than
  asking for pasted console output — the console text scrolls away and can't be diffed. The same run
  is rendered to `latest.html` (`eval/viewer.mts`) as a standalone page with the data inlined, for
  reading or screenshotting.
- **`eval/tsconfig.json` exists** because the root tsconfig's `include` covers only `.ts`, not
  `.mts` — the whole eval tree was invisible to `tsc --noEmit`. Use `pnpm typecheck:eval`.
- **Multi-turn**: `prompt` is a single opening message; every later turn comes from a simulated
  `user` (below), on one `thread_id` so the checkpointer carries the conversation. There are
  deliberately **no scripted turns** — a script answers the question the author guessed. Grade the
  **consequence** (what ended up in the DB) rather than the conversation: whether it asked is a
  claim with many spellings, and there is no judge.
- **Simulated users** (`eval/simulatedUser.mts` — the ONLY file importing `openevals`): a case may
  add a `user`, a goal plus a closed fact sheet **derived from `FIXTURE`**, and the simulator
  answers the agent's questions from the second turn. Its `agenda` holds the user's own follow-ups
  (a correction, a second question), sent verbatim whenever the simulator would otherwise end.
  It exists because a scripted turn answers the question the case author _guessed_: when the agent asks something
  reasonable but unforeseen, the script answers a different one, so the suite ends up rewarding
  agents that guess over agents that ask — the inverse of the approval-gate design. The simulator
  model is pinned **separately** from the model under test (`SIMULATOR_MODEL`) at its default temperature
  and recorded in every report; changing it invalidates comparison with older reports. Two sentinels
  end a conversation: `###DONE###` (finished — graders run) and `###CANNOT_ANSWER###` (the agent
  asked for something outside the facts → inconclusive, naming the question so the fix is
  mechanical).
- **`inconclusive` is a third outcome**, distinct from pass/fail: the run produced no gradeable
  evidence, so graders are skipped, the pass@k denominator shrinks, and the build does **not**
  fail. Reserved for harness or case-authoring problems (five enumerated causes). "The agent did
  something wrong in a conversation" is always a plain **failure** — widening this tier is how it
  turns into a place to hide them.

### Authoring skills (`.agents/`, not `skills/`)

Two different things share the word "skill": `skills/` is Cameron's own, committed and shipped
(see [docs/SKILLS.md](docs/SKILLS.md)); `.agents/skills/` is gitignored developer tooling that shapes
how this repo's code gets written. Tool conventions here follow
[`tool-design`](https://github.com/agentailor/skills) — reinstall with:

```bash
npx skills add agentailor/skills --skill tool-design
```

## Tracing (OpenTelemetry)

Agent runs are traced as OTel GenAI spans and exported over OTLP to a backend the owner runs —
Phoenix by default. Full detail in [docs/OBSERVABILITY.md](docs/OBSERVABILITY.md).

- **Off unless `OTEL_EXPORTER_OTLP_ENDPOINT` is set** (`src/lib/tracing/config.ts`). There is no
  default destination in code; the production compose stack points at its own `phoenix-prod`.
- **`/api/health` is never traced** (`src/lib/tracing/sampler.ts`, unless `OTEL_TRACES_SAMPLER` is set),
  and a new production install deletes traces after 90 days ([docs/OBSERVABILITY.md](docs/OBSERVABILITY.md#how-long-traces-are-kept)).
- **Content capture is a separate opt-in** (`OTEL_INSTRUMENTATION_GENAI_CAPTURE_MESSAGE_CONTENT=true`).
  Off, no prompt, message, tool argument, tool result or error message leaves the process — only
  names, counts, timings and token usage. On, each `chat` span also gets
  `gen_ai.tool.definitions` (the tools offered on that call — they travel beside the prompt, so
  the prompt alone never shows them), normalized per provider by `toSemconvToolDefinitions`.
- **`GenAiTracer`** (`src/lib/tracing/genAiTracer.ts`) is a LangChain callback attached per
  request in `agentService.ts`. It spans the run (`invoke_agent`), each model call (`chat`) and
  each tool call (`execute_tool`) — never graph nodes or middleware — and records the approval
  gate as an event (tool names only) and the resume's approve/reject counts.
- **`semconv.ts` is the only file naming `gen_ai.*` / `cameron.*` attributes.** The conventions are
  still Development stability; isolate any rename there.
- **`src/instrumentation.ts`** starts the Node SDK with the OTLP/proto exporter. It must live in
  `src/`: with an `src/app` layout the production build only looks there (a root-level file still
  runs under `pnpm dev`, which hides the gap). Next.js adds its own route and `fetch` spans to the
  same trace.
- No vendor SDK: Langfuse, Jaeger or anything OTLP is an endpoint change, not a code change.

## OpenAPI / API Docs

Machine-readable OpenAPI 3.1 spec generated from per-route Zod schemas — see [docs/API.md](docs/API.md).

- **`src/lib/api/openapi/`**: `zod.ts` (re-exports `z` after `extendZodWithOpenApi` — import `z` from here), `registry.ts` (shared `OpenAPIRegistry`), `routes.ts` (barrel importing every route's `schema.ts` for its `registerPath` side effects), `document.ts` (`buildOpenApiDocument()` with doc metadata), `common.ts` (shared `ErrorResponse`/`UploadErrorResponse`/`SuccessResponse`)
- **Co-located pattern**: each route has a sibling `schema.ts` defining Zod schemas (`.openapi("Name")`) and calling `registry.registerPath(...)`; the handler validates input with `.safeParse()`. When adding a route, also add its import to `routes.ts`
- **Served at**: `/api/openapi` (JSON via `src/app/api/openapi/route.ts`) and `/api-docs` (Scalar viewer via `src/app/api-docs/route.ts`)
- Validate the spec: `curl /api/openapi -o openapi.json && npx @redocly/cli lint openapi.json` (config in `redocly.yaml` — disables `security-defined`: the session cookie isn't part of the API contract). Both routes need the owner signed in

## Important Notes

- **Cameron's public URL is `CAMERON_APP_URL`, read on the server at use time** (`getAppUrl()` /
  `readAppUrl()` in `src/lib/config/app-url.ts`, [docs/APP_URL.md](docs/APP_URL.md)): OAuth
  callback, email links. Never a `NEXT_PUBLIC_` variable (inlined at build) and never read in a
  client component: pass it down as a prop. Validated (http(s) origin, no path/query); unset is
  `localhost:$PORT` in dev, an error in production. The old `NEXT_PUBLIC_APP_URL` is a
  deprecated fallback with a one-time warning.
- After editing `src/lib/database/schema.ts`, run `pnpm db:generate` then `pnpm db:migrate` (or `pnpm db:push` in dev)
- Access the DB only through the repository layer (`src/lib/repositories/`) — never import Drizzle in routes/services
- MCP server changes apply from the next message (the agent is rebuilt per message)
- Ports are distinct from the `fullstack-langgraph-nextjs-agent` template (which uses 3000 / 5434 /
  9000 / 9001) so both can run side by side: web **3100**, Postgres **5544**, S3 API **9100**.
  The compose project name is pinned to `cameron-ai` (container names
  `cameron-ai-db` / `cameron-ai-versitygw`) to avoid name collisions.
- Uses pnpm as package manager (see packageManager in package.json)

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
