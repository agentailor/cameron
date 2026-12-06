# Security log

Cameron keeps a record of who signed in and what the owner approved, in the `security_event` table.
It is written by code only, never by the agent, and it is **insert-only**: a row, once written,
stays as it was.

## What is recorded

Every kind is listed in a closed catalog, `src/lib/security/events.ts`, each with a strict schema
for its `detail`. An unknown kind, a key the schema doesn't list or an invalid value is refused
before anything reaches the database.

| Kind                   | `detail`                                                                                                        |
| ---------------------- | --------------------------------------------------------------------------------------------------------------- |
| `sign_in`              | nothing                                                                                                         |
| `sign_in_refused`      | `reason`: `not_owner`, `email_unverified`, `invalid_state`, `invalid_token`, `rate_limited`                     |
| `sign_in_failed`       | `error`: a short machine code (letters, digits, `_ . -`)                                                        |
| `sign_out`             | nothing                                                                                                         |
| `session_revoked`      | `revokedSessionId`                                                                                              |
| `sessions_revoked_all` | `count`, `keptCurrent`                                                                                          |
| `approval_decision`    | `tool` (its name), `decision` (`allow` / `deny`), `alwaysAllow: true`, `withReason: true`, `threadId` / `runId` |

An `approval_decision` is written for **each call** of every approval the owner resolves: a chat
resumed from the approval card (`threadId`), and a paused task or email run resumed from its run
page (`runId` and `threadId`), once its resume is claimed, so a second click on the same pause
records nothing (`src/lib/security/approvalLog.ts`). `alwaysAllow: true` marks an approved call
the owner also chose to "Always allow for this task". `withReason: true` marks a denial that came
with the owner's note to the agent; the note itself is free text and is never logged. A decision the server refuses (stale,
mismatched) is not logged, since nothing was resolved. Answers to questions are not approvals and
are not logged. A failure to write the log is reported in the server log and doesn't block the
owner's decision.

Beside `detail`, every row has its time (`occurred_at`, UTC), the acting `session_id` when there is
one, and the request's `ip` and `user_agent` (cut to 512 characters).

## Reading it

**Settings → Security** shows the latest 15 events (`SECURITY_LOG_PAGE`) as a table (When / What / From), newest first,
with "Show older" adding 15 more each time, by cursor (`GET /api/security/events`). Each kind is turned into plain
words in `src/lib/security/eventWords.ts`, whose test fails for a kind without words; refusals and
failures are red. "From" is the device label of the row's user agent, else its address.
Consecutive identical approvals fold into one row ("Approved log_expense ×2"). The view is
read-only: there is no delete and no export.

## What never is

No passwords, tokens, codes or cookies; no email addresses or email contents; no tool arguments or
results, so no amounts, payees or other financial figures. The schemas are strict, so a field can't
ride along by accident, and free text is limited to short codes. The serialized `detail` is capped
at 1 KB.

## Insert-only, and how it is enforced

- `securityEventRepository` has `record` and `list`, nothing else; its test fails if an update or
  delete function appears.
- The migration (`drizzle/0025_security_event.sql`, triggers hand-written below the generated
  table) adds a row trigger refusing `UPDATE` and `DELETE` and a statement trigger refusing
  `TRUNCATE`. They raise `security_event is insert-only: <operation> refused` for every role,
  including the table's owner and a superuser.
- `run_sql` cannot read it: the table is not granted to `cameron_analytics`, and the migration
  fails if that role can read it anyway (a default privilege or a grant to `PUBLIC`).
- The eval harness's reset leaves the table alone, since `TRUNCATE` is refused and no case reads it.
  Events written during evals stay in the sandbox database.

**The honest limit**: the triggers stop the app, a bug and a mistaken query. They do not stop someone
with the database owner's or a superuser's access, who can disable or drop them. That is out of
scope: whoever holds that access holds all the financial data too.

## Retention

Cameron never deletes from the log. If it grows larger than you want, trim it by hand, as the
database owner (the user the migrations run as), after a backup (`pnpm backup`,
[DEPLOYING.md](DEPLOYING.md#backups)). Open `psql` as that user
(`docker exec -it cameron-ai-db-prod psql -U user -d mydb`) and run the transaction below. Lifting
the trigger, deleting and restoring it happen in one transaction, so the table is never left open:

```sql
BEGIN;
ALTER TABLE security_event DISABLE TRIGGER security_event_no_update_delete;
DELETE FROM security_event
  WHERE occurred_at < (now() AT TIME ZONE 'UTC') - interval '1 year';
ALTER TABLE security_event ENABLE TRIGGER security_event_no_update_delete;
COMMIT;
```

`occurred_at` holds UTC without a zone, hence `AT TIME ZONE 'UTC'`. Change the interval to suit.
`ALTER TABLE` locks the table until `COMMIT`, so events written meanwhile wait rather than slip
through.
