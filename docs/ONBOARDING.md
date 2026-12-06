# Getting started (the `cameron-onboarding` skill)

What happens after first run's screens, when the owner clicks **Get started with Cameron** on an
empty Home. The tile sends `GET_STARTED_MESSAGE` (`src/lib/chat/starter.ts`), and the skill
`skills/cameron-onboarding/SKILL.md` is the conversation. Cameron never speaks first: nothing
runs until the click.

The skill's `description` is what makes the agent load it, so it has to keep matching that message
and its variants ("how do I start", "set me up"). Change one, check the other.

## What it does

Each step is skipped when the data already covers it, so a second click picks up only what's
missing, and with transactions present it goes straight to step 4.

1. **Look first**: transactions, categories, connected capabilities, tasks.
2. **Where does the money data live?** Three sources, as equals:
   - **A connection.** Connected: it finds the transaction tool with `load_tools` and reads a small
     recent sample. That call is gated, so it is the owner's first approval card. Not connected:
     it says what kind of server fits (never a vendor) and links to `/settings/connections`.
     Cameron can't add a server.
   - **A file**: a bank export through the [CSV flow](CSV_IMPORT_FLOW.md), or a receipt through the
     `receipts` skill.
   - **Neither at hand**: one expense from a sentence, `log_expense`. There is no sample data in a
     real database.
3. **Approval by doing one**: before the first write it says nothing happens until approved; after,
   it points to `/activity` to see and undo it.
4. **A first answer**: one real question over what was just brought in.
5. **Work on its own**: a sync task (below) with a connection, otherwise the weekly digest (a
   recommended task) with a link to `/tasks`. Cameron can't switch a task on; `list_tasks` says
   whether it is. Email gets one line and a link to `/settings/email`.
6. **Stop**: two lines on what's set up, three things to ask next.

Currency and time zone are set by first run, so the skill never asks for them and never calls
`set_config` for them.

## Importing from a connection is a task

There is no bulk import from a tool result: `log_expense` writes one row (`source: "manual"`, no
external id), and `import_transactions_csv` reads only an uploaded file. So in chat the skill only
reads a small sample, then drafts a task with the `create-task` flow (created off, no grants):

- the task reads the connection's transactions and calls `log_expense` once per row, all in one
  step so the run pauses once;
- **dedup lives in the brief**: each expense's `description` is `ext:<server>:<id>`, and before
  logging the task reads the ids already there with `run_sql`
  (`... WHERE description LIKE 'ext:<server>:%'`) and skips them;
- the owner grants `log_expense` and the read tool on `/tasks`, tries Run now, then turns it on.

This is a workaround for a known gap, not a design: a row logged this way has no `external_id`,
so the database can't enforce what the brief does. A bulk import tool would replace it.

## Evals

`eval/cases/onboarding.cases.mts`, tagged `onboarding`: the CSV export imported (inspect and
validate before the gated import), a connection read then a sync task validated before created, a
run of that task logging each row once and a second run logging none, existing data skipping to a
question, and one expense from a sentence. Each pairs its negative graders (no `set_config`, no
import in chat) with a positive one. `emptyLedger: true` starts a case without the fixture's
transactions.
