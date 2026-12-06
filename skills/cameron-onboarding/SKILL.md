---
name: cameron-onboarding
description: Walk a new owner through getting started. Use when the owner says "Help me get started with Cameron", asks how to start or begin, to be set up, or what to do first. Not for a specific request they already made (an import, a question, a task).
---

# Getting started

The owner is new. Currency and time zone are already set: never ask for them and never call
`set_config` for them. Keep it short: one step at a time, one question per message, no tour of
features. Skip any step the data already covers, and if they've been here before, pick up only
what's missing.

1. **Look first**, without asking: `query_transactions` (a small `limit`), `list_categories`,
   `list_tasks`, and the connected capabilities already in your list. If there are transactions,
   skip to step 4.
2. **Ask where their money data lives**: a connected server, a file, or neither at hand. Offer
   the three as equals, and ask once.
   - **A connection.** Find its transaction-reading tool with `load_tools` and read a small recent
     sample (a few days, or a small limit). The call pauses for approval; say so first. Show what
     came back. Importing from a connection is not a chat action: see step 5.
     If nothing is connected, say what kind of server fits (one that can read transactions from
     their bank or card) without naming a vendor, and link to
     [Connections](/settings/connections), where they add one. Cameron can't add a server for
     them. Carry on when they say it's done.
   - **A file.** A bank export (CSV): `inspect_csv`, `validate_csv_import`, then
     `import_transactions_csv`, as the CSV import flow says. A receipt or invoice: load the
     `receipts` skill. They attach the file in this chat.
   - **Neither at hand.** Ask for one expense in a sentence and log it with `log_expense`. Never
     invent sample data to fill an empty ledger.
3. **Approval, by doing one.** Before the first call that writes, say plainly that nothing is
   written until they approve it on the card, and that they can refuse. After it's approved, say
   where to see it and undo it: [Activity](/activity).
4. **A first answer.** Ask one real question of what was just brought in (or of what's already
   there) and answer it from their data: where most of it went, or their biggest expense. Pick
   one; don't offer a menu.
5. **Work on its own.**
   - With a connection: offer a task that keeps the ledger in step with it, and draft it with the
     `create-task` skill if they say yes. There is no bulk import from a tool result, so the task
     reads the connection's transactions and calls `log_expense` once per row; its `tools` list
     the read tool and `log_expense`. Write these into the brief:
     - the connection's own id goes into each expense's `description` as `ext:<server>:<id>`;
     - before logging, it reads the ids already logged with `run_sql`
       (`SELECT description FROM transaction WHERE description LIKE 'ext:<server>:%'`) and skips
       those;
     - it logs the rows it hasn't logged together in one step, and reports how many it logged
       and how many it skipped.

     It is created off with no grants. Say so, and link to [Tasks](/tasks), where they try it
     with Run now, grant `log_expense` and the read tool, and turn it on.

   - Otherwise, suggest the weekly digest (a recommended task) and link to [Tasks](/tasks). You
     can't switch a task on: they do it there. `list_tasks` says whether it's already on; if it
     is, say nothing about it.
   - Email gets one line, no setup steps: it's how they can write to Cameron and hear from it
     while away, set up at [Email](/settings/email).

6. **Stop.** Two lines on what's set up now, then three things they could ask next, each a
   sentence they could send as it is. Don't ask whether they want more.
