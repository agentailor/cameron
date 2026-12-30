# Scheduled tasks

Cameron can do work on a schedule while the owner is away: a weekly digest, say. A built-in task
is a file; a task of the owner's own is stored in the database (below). Each run is the **same agent with the same approval gate** on a new thread; anything that would
change the records pauses until the owner approves it on the run's page.

The generic machinery (task files, cron slots, run lifecycle, the loop) is the workspace package
[`@agentailor/agent-tasks`](../packages/agent-tasks/README.md). This page covers Cameron's side.

## A task file

`tasks/<name>/TASK.md`, read once at startup (`src/lib/tasks/registry.ts`), like skills: adding or
editing one needs a restart. A broken file is logged and dropped; `shipped.test.ts` fails if a
committed one doesn't load.

```md
---
name: weekly-digest
description: Every Monday morning, a short summary of last week's spending.
schedule: "0 8 * * MON"
timezone: Europe/Paris # optional
tools: # optional: the tools it expects to use (docs/GRANTS.md)
  - gmail_search_messages
---

The brief: what the agent should do.
```

A task without `timezone` uses the owner's `timezone` setting (`get_config` / `set_config`, read
on each scheduler tick by `ownerTimezone()`), else the server's (`TZ`, else the system zone; in
the Docker image that is UTC unless `TZ` is set).

## Tasks of your own

Besides the built-in files, the owner can have up to 20 tasks of their own (`MAX_OWN_TASKS`), kept
in the `task` table (migration `0024_own_tasks`) with the same fields as a `TASK.md`. They are
drafted in chat, with the agent's task tools (below), and edited or deleted on `/tasks` too
(below).

- **One definition of valid** for both: `validateTask` in the package (name, description,
  schedule and zone, tools, a brief of at most 8,000 characters), which reports every problem at
  once. A file adds its own checks (frontmatter, name = directory).
- **One check before storing** (`checkNewTask` / `createOwnTask`, `src/lib/tasks/ownTasks.ts`),
  whichever path stores it: valid, a name no built-in and none of the owner's has, under the cap.
- **One list** (`listTasks()`, `registry.ts`): built-in and own, merged and sorted, each with its
  `origin`. The owner's are read from the database once and kept in memory, reloaded after each
  write (`refreshOwnTasks`); the scheduler reads the list on every tick.
- **A name clash: the first created wins.** Creation refuses a built-in's name, so a clash means a
  later release added a built-in under the name of one of the owner's: theirs stays, and the
  built-in is skipped with a logged error.
- `task_setting`, `task_run` and `tool_grant` key on the name, so an own task uses them as is.

### On the tasks page

`/tasks` has **Your tasks** (rows, with All / On / Off filters that show their counts) and
**Recommended** (tiles). Every row has Run now, the switch, limits, the summary email and grants;
the owner's own also have Edit and Delete (`src/components/tasks/OwnTaskEditor.tsx`). The
primary button, **New task in a chat**, opens `/?starter=new-task`: the new-chat screen reads the
param once, fills the message box with "I'd like a new task: " (never sent: no model call and no
thread until the owner sends), then removes the param with `replaceState`
(`src/lib/chat/starter.ts`, a closed list of starters).

- **Recommended** are the files in `tasks/` (`origin: "built-in"` in code). A tile has the
  title, description, schedule in words and **Turn on**. **A task is joined once it has a
  `task_setting` row**, which only turning it on creates (the page offers no limit or summary
  controls on a tile), so there is no new table. A joined task is listed in Your tasks with a
  "· recommended" tag and stays there when switched off; the tile is gone.
- **Needs** (`TaskView.needs`): a tile whose declared `tools` aren't available says "Needs …"
  (a server off or signed out, or no connected server with that tool), from the saved catalogs
  and sign-in state (`checkDraftTools`, `needsOf`); nothing connects. **Turn on stays allowed**:
  the v8 rule is that a run pauses or stops when its tools are missing, and turning on only
  schedules it. The check knows only declared `tools`: what a brief finds through `load_tools`
  is not seen.
- **A row's meta line** is the schedule in words (`scheduleInWords`, common cron shapes, else the
  cron as written; the cron and zone are in its tooltip), the next run or "off, only Run now",
  and what it may do unasked (`mayDoLine`, `src/components/tasks/taskList.ts`): "never writes without asking" when
  nothing it declares or is granted pauses, "asks before each write" (or "action" with a
  connected server's tools), "asks before some …", or "… without asking" once every one is
  granted. It reads the declared tools and the grants, so a write the brief never declared still
  pauses for approval.

- **Creating, and changing the schedule, time zone or tools, happen in chat.** They are the
  fields with syntax and catalog checks, which Cameron explains, validates and previews (next
  runs); a form would repeat all of it with worse feedback. The panel links to chat for them.
- **Edit changes the description and the brief** (`GET` / `PUT /api/tasks/{name}/definition`,
  `editOwnTaskText`): built on the stored task, so the rest can't change, then `updateOwnTask`,
  the same check, version guard (`stale` → 409, "reload it and redo your change") and grant
  removal as `update_task`. The form says which grants saving removes before you save.
- **Delete** (`DELETE /api/tasks/{name}`, `deleteOwnTask`) removes everything kept under the
  name: the runs (their write records cascade, so their undo goes too), each run's thread in
  **both** stores, the task's setting and grants, and the task. What the runs wrote to the ledger
  stays. Checkpoints go first (`deleteThreadCheckpoints`), as a chat's delete does, then one
  transaction (`ownTaskRepo.removeWithRuns`) that locks the task and re-checks for an open run.
  **A run still running or paused refuses the delete** (409 with the run's id; the page links to
  it). The confirm names how many runs go (`deletionNote`). The files those runs' threads and
  writes named are read first and, once the delete is done, each is deleted if nothing else
  references it ([ARCHITECTURE.md](ARCHITECTURE.md#deleting-files)). Recommended (built-in) tasks can't
  be edited or deleted (400).

### Drafting one in chat

Five tools, offered in chat only (`ownerTasks`; a task or email run never creates or changes
tasks), in
`src/lib/agent/tools/ownTaskTools.ts`:

- `list_tasks` and `load_task` read what exists: every task with whether it's on (`enabled`: it
  runs on its schedule; off, only Run now starts it, and `nextRun` is null) and, when on, its next run, and
  its origin, then one in full.
- `validate_task` checks a draft and shows what it would do, saving nothing: every problem
  (`checkNewTask`, plus each listed tool against the saved catalog and sign-in state: built-in or
  which server, whether it pauses, whether its server is on and signed in), the next three runs
  in plain words in the task's zone (else the owner's), and the suggested grants (what pauses and
  can be granted). Signed in is checked here, at creation only: a sign-in that expires later
  makes the run ask for a new one.
  A draft under the name of one of the owner's tasks is checked as a **change** to it
  (`checkTaskChange`: valid, and different from what is stored), and the result adds what changes
  (`diffTask`: description, schedule, time zone, tools added and removed, brief) and the grants
  the change removes. The version it was checked against stays on the server.
- `create_task` is gated and never grantable. It refuses with `validation_required` unless
  `validate_task` passed with the same arguments (in memory, like the CSV import's), and the
  approval card shows that validation, never the agent's description. The task is created
  **off**, with **no grants**; its result links to the task on `/tasks`, where the owner tries it
  with Run now, grants tools and turns it on. It refuses a draft validated as a change with
  `is_a_change`, pointing to `update_task`.
- `update_task` is gated and never grantable too. It takes the complete definition under the same
  name (a name can't change: a different job is a new task) and refuses with
  `validation_required` unless `validate_task` passed with the same arguments **as a change**. It
  writes only if the task is still at the validated version (`updated_at`, re-checked under
  `SELECT … FOR UPDATE`), else `stale`; the same transaction deletes the task's grants, since a
  grant was given for the task as it was. Whether the task is on stays as it is. The approval
  card shows the validation with what changes and the grants it removes. Built-in tasks can't be
  changed: their name validates as a new task and is refused as built-in.

The conversation itself is the `create-task` skill (`skills/create-task/SKILL.md`), which also covers changing a task: check what
exists, `recall` the owner's facts and ask for the rest, find tools with `load_tools`, write the
brief (facts written in, dates relative to the run's day, every write in one step, nothing about
approval), a cron the owner's words mean, then validate until clean and create. Changing a task
reads it first, changes only what was asked and says the change removes its grants. The evals in
`eval/cases/taskCreation.cases.mts` grade the stored task; in them `validate_task` checks
against the mock servers (`draftServersOf`), which aren't stored.

## Grants

A task would stop on every write and every MCP call, like chat does, with nobody there to answer.
The owner can **grant** tools per task on `/tasks`, so they run without asking from the next run.
Cameron's own writes are grantable except `delete_transaction` (a hard delete); MCP tools are
granted one by one. The file's `tools` list only marks those tools as suggested. Full detail:
[GRANTS.md](GRANTS.md).

## Off until the owner turns it on

A file in the repo never spends money or touches data by itself. `task_setting` records the
owner's choice; enabling stores `enabled_at`, and slots before it never run, so turning a task on
on Wednesday doesn't immediately run Monday's digest. **Run now** works whether or not a task is
enabled.

## A run

`executeTask` (`src/lib/tasks/scheduler.ts`):

1. creates a thread titled `<task> · <date>`, of kind `task` (the run page, below), and records it
   on the run (`task_run.thread_id`) before calling the model, so a run that fails still links to
   what it wrote;
2. sends one message: a short framing (`taskMessage` in `outcome.ts`: the task's name, the day the
   run is for, how approvals look) followed by the brief verbatim. What is true of every run is in
   the system prompt's task section instead (`buildSystemPrompt(…, "task")`): the owner is away,
   and a question goes through `ask_owner` (a sign-in too) because one written in the reply is
   never answered. The day is the run's
   slot in the task's zone, else the owner's ("This run is for Tuesday 1 December 2026
   (Europe/Paris). Treat that as today, even if it continues on a later day."): a run that pauses
   or is recovered continues days later, and "last month" must still mean the slot's. With
   grants, the framing names the run's granted tools and asks the report to say which changes
   were made without asking: otherwise the agent reports a granted write as "submitted for
   approval" when it already ran. Briefs say nothing about approval;
3. runs the agent to completion with `invoke`, passing the attempt's `signal` so a timeout or a
   shutdown really stops it, then reads the checkpoint (`outcomeOf`): a pending approval is
   `paused` (`reason: "approval"`), a question from Cameron `question` (below), a server's
   question `server_request`, anything else `done`. An exception is `failed`, or retried (below).

The model is resolved first, so a missing model setup fails the run before any thread is made.

A question from Cameron (`ask_owner`, offered to task runs and [in chat](ARCHITECTURE.md#questions-from-cameron)) pauses the run with reason `question`
until the owner answers it; the answers come back through the resume below. Before it, the agent
wrote its question in its report and the run ended `done`.

## Retries and recovery

A retry, or a run recovered after a restart, gets the earlier attempt's thread (`previousRef`)
and continues it instead of opening a new one. `continuationOf` reads that thread's checkpoint:

- nothing saved (it failed before the first step): send the brief again;
- stopped between steps: `invoke(null)`, which continues from the last checkpoint;
- already finished or paused: just record the outcome.

If the owner deleted that thread, the attempt starts on a new one.

A run taken over after a restart logs one line: its id, task, attempt and when the interrupted
attempt started. When it stopped isn't recorded, so the line can't say.

The package retries what the executor **throws** and never what it **returns**. So the executor
returns the failures another attempt would only repeat (`permanentFailureOf` in `outcome.ts`):
running out of steps ("Ran out of steps (limit 200)."), a run too long for the model's context, and
a missing model setup. Everything else is thrown and retried. The first and last are matched by
name, not `instanceof`, because LangGraph can load twice.

## Limits

Set on `/settings/limits` (Settings → Advanced → Task limits): **runs at once**, and the **timeout** (minutes) and **retries** every task
inherits; each task can override its own timeout and retries (on that task, `/tasks`). An empty field means the next
layer down: the task's value, then the one for all tasks, then the package's default (3 runs,
10 min, 1 retry). Cameron passes `undefined` when neither is set and the package applies its
default; the page shows the package's own constants. They are read when a run starts, so a change
applies from the next run without a restart. The routes validate with their zod schemas (the same
ones in the OpenAPI spec), and the page shows the server's message.

The global values live in `config` (`tasks_*` keys), deliberately **outside the agent's settings
catalog**, like the model settings: Cameron can't read or change its own limits. A task's
overrides are `task_setting.timeout_minutes` / `max_retries`. API: `PUT /api/tasks` (global) and
`PUT /api/tasks/{name}` (one task; `null` clears). Run now returns 409 `busy` at the limit.

## Shutdown

In the Docker image, `NEXT_MANUAL_SIG_HANDLE=true` stops Next.js exiting on its own at SIGTERM.
`instrumentation.node.ts` then stops the scheduler: runs get 8 s (`STOP_GRACE_MS`, under
Docker's 10 s) to finish, the rest are aborted and left `running`, and the process exits. The
next start recovers them without counting the interrupted attempt. Under `pnpm dev` the variable
isn't set, so a stopped dev server leaves its runs as if it had crashed (recovered, but counted).

There is no approval bypass and no separate tool set: the run sees exactly the tools chat does.

## The run page

Every run has a page, `/tasks/runs/<id>` (`RunView`, backed by `GET /api/tasks/runs/{id}`). `/tasks`
and Home link there, never to the thread. It shows the run's status and
timings, its **report** (the last agent message with text since the run's own message, `runAnswerOf`; an earlier run of an email conversation shows its saved summary), the tools it ran
without asking (`task_run.granted_tools`), the models it ran on (`task_run.models`), a failed run's error (`thread.last_error`, as described
by `describeRunError`), and the thread folded as a read-only transcript (`fetchThreadHistory`, the
same projection the chat loads).

**A run is a record, not a chat.** A task run's thread has `kind = "task"` (set when the run
creates it; migration `0015_thread_kind` marks the older ones from `task_run.thread_id`):

- it is left out of `GET /api/agent/threads`, so the sidebar lists chats only;
- opening `/thread/<id>` for it redirects to its run page (to `/tasks` if no run names it);
- the chat stream refuses it (409 `task_thread`), so a run is only ever resumed from its page.

A follow-up conversation about a run ("Ask about this run", a new chat linked to it) is not built.

## What a run wrote

The agent's report can't be relied on to say what a run wrote while the owner was away, so Cameron
keeps its own record: **`write_record`** (migration `0016` as `task_run_write`; `0027` made it the
record of every source), one row per write, shown on the run page as **Written by this run**.

- **One table, every source.** A row has `origin` (`chat`, `task`, `email`), `run_id` (the task or
  email run; null for a chat write), `thread_id`, `allowance`, the tool, its arguments and result,
  the time, `targets` and `before` (below). It generalizes the old table instead of adding a second
  one, so the run page's query and its `ON DELETE CASCADE` stay as they were, existing rows keep
  their ids and show on their run page unchanged, and an Activity page reads one table: indexes on
  `(created_at, id)` and `(origin, created_at, id)` make "by day, filtered by source" a scan, not a
  union. Migration `0027` renames (`source` becomes `allowance`) and backfills `origin` and
  `thread_id` from each row's run; it drops nothing.
- **Written where the call returns.** `writeRecorderMiddleware` (`src/lib/agent/writeRecorder.ts`)
  is installed for every agent built with `recordWrites` (the chat, the scheduler, the
  server-owned resume, the inbox; never the eval harness) and sits outermost, so it records the
  result the model saw, a `tool_failed` one included. It records a call if `requiresApproval(name)`
  (built-in writes and every MCP tool, never a read) or it is `remember` / `forget`.
- **Allowance.** `granted` when the run's grants let it through (`pausesFor` says no pause, the
  gate's own rule), `approved` when the owner approved it (in chat, unless the owner granted the tool to chat: see [GRANTS.md](GRANTS.md#chat)),
  `ungated` for the memory tools. A denied call never runs, so it is never recorded.
- **Memory writes** are recorded only when they changed something: a `duplicate_title`,
  `not_found`, `memory_full` or `invalid_input` result writes no record. The middleware reads the
  memories a call is about to change before it runs: `forget` records each deleted memory as it
  was in `before` (id, title, content, source thread, created and updated), `remember` of a new
  memory records its id and `updated_at` as a target, and `remember` with `replaces` records the
  replaced memory in `before` (no undo for it). The tools and their results are unchanged.
  Home's and the emails' write counts leave memory writes out; the run page lists them.
- **Each row keeps** the result as parsed JSON, else the text; a write with an undo also keeps the
  rows it created with their `version` (`updated_at`) read right after the write. A failure to
  record is logged, not thrown: the write already happened, and failing the run would retry it.
- **The model** that asked for the call is in `model` (migration `0031`), null when unknown
  ([ARCHITECTURE.md](ARCHITECTURE.md#which-model-wrote-what)).
- A call interrupted mid-way (a server's question, an abort) is recorded only if and when it
  returns.
- **A write runs once.** A run that stops after a write but before its step is saved resumes from
  before it: the approval card is still there, or the scheduler recovers the run. The same call would
  then write again. Before it runs, the middleware looks for the call's record in its thread and, if
  there is one, returns the recorded result, success or failure, and logs it
  (`src/lib/agent/writeGuard.ts`). When the lookup fails nothing runs (`write_not_checked`).
  If the owner undid the write since, approving its card again writes it again (the old record stays,
  without its call id); a run that replays by itself doesn't, and is told so (`undone_by_owner`).
  Migration `0030` makes `(thread_id, tool_call_id)` unique; rows recorded twice before it keep
  everything but the later ones' call id. A provider that reuses ids in a thread gets `id#2`, `id#3`,
  from the saved messages, so a new call never passes for an old one.
  **Not covered:** a crash between the write and its record, a record the owner removed, and
  denying a card whose write already ran, which doesn't take the write back.
- **A deleted chat keeps its records** (`thread_id` has no foreign key), like a run keeps its
  record when its transcript is deleted: they are the owner's audit trail of what Cameron did.
  A file a record names stays while it does ([ARCHITECTURE.md](ARCHITECTURE.md#deleting-files)).
  Deleting a task or an email run deletes its records with it (the foreign key cascades).
- **The owner can remove a record** from the Activity page (`DELETE /api/writes/{id}`,
  `removeWriteRecord` in `src/lib/activity/removeWrite.ts`): otherwise a deleted chat's receipt
  files would be kept forever by the records that name them. It deletes the record only, never the
  expense or memory it wrote, so a record that still had an undo can no longer be undone from the
  app (the page says so before it asks to confirm). The route reads the record's file keys first,
  deletes the row, then `releaseFiles(keys)`: a file nothing else references is freed, one a chat,
  another record, a memory or a document still names is kept. An unknown id is `404 not_found`.
  Nothing the agent can call reaches it.

### Undo

**Undo is a closed catalog**, `UNDO_CATALOG` in `src/lib/tasks/undo.ts` (a zero-import leaf,
keyed by tool name like the tool renderers): a tool not listed has no undo. It holds
`log_expense` and `log_from_document` (each one transaction row, undone by deleting that row),
`forget` (puts the memories back from the record's snapshot) and `remember` (deletes the memory it
created, if unchanged; a `remember` that replaced one has no undo). An MCP tool never gets one: it
may write where Cameron can't see or reverse it (send mail, create an event), so its row says what
happened and reversing it is the owner's job in that service. `undo.test.ts` pins the catalog to
registered tools.

- **The owner's action only**: a button on the run page, `POST
/api/tasks/runs/{id}/writes/{writeId}/undo`, and `POST /api/writes/{id}/undo` by write id for
  any origin (chat writes have no screen yet). Both call one function (`undoResponse`,
  `src/lib/tasks/undoRoute.ts`) after `requireOwner()`, and the proxy refuses a cross-origin POST.
  No tool calls it and no grant covers it (`writes.test.ts` pins that no agent tool imports it).
- **Guarded**: `undoWrite` (`src/lib/tasks/writes.ts`, pure) goes through
  `transactionRepository.removeManyIfUnchanged` with the versions recorded after the write. A row
  the owner edited since is `changed` and one already deleted is `already_deleted`, and nothing is
  deleted (409). A done undo sets `undone_at`; a second one is `already_undone`.
- **Restoring a forgotten memory** (`memoryRepository.restoreMany`, one transaction, all or
  none) refuses with `title_taken` when a memory holds the title now (ignoring case), naming it,
  `already_exists` when the id is back, and `memory_full` at the memory limit. It restores the
  id, text and dates as they were. Deleting a remembered one goes through
  `memoryRepository.removeIfUnchanged` at the recorded `updated_at`.
- Undoing a logged expense leaves a category it created. A document's row goes with its last
  transaction, so the receipt can be logged again; its file stays while the write record names it
  ([ARCHITECTURE.md](ARCHITECTURE.md#deleting-files)).
- Later: `import_transactions_csv` (its imported rows) and `update_transaction` (needs a
  before-snapshot). Not planned: `create_category`, `set_config`.

### Deleting a run's transcript

`DELETE /api/tasks/runs/{id}/thread` (the run page, after a confirm) deletes a **done or failed**
run's thread from both stores, checkpoints first (`deleteThreadCheckpoints`, then
`threadRepo.remove`), as the chat's delete does. A paused or running run is refused: it still
needs its thread. The run keeps its record and its writes; `thread_id` is cleared and
`thread_deleted_at` set, so the page says the transcript was deleted rather than never written.
The report goes with the thread, since it is read from it, and so does the summary Home shows
(`task_run.summary`, cleared too). The files the thread mentioned are then deleted unless
something else references them, the run's own writes included
([ARCHITECTURE.md](ARCHITECTURE.md#deleting-files)).

## Home

Home (`/`, docs/UI.md) shows every paused run under **Needs you**, the latest runs with what they
wrote, and the enabled tasks with their next run, from `GET /api/home`. A run's short summary
there is `task_run.summary`, saved when the run settles (the end of `executeTask`, and
`syncTaskRun` after a resume), so Home reads no checkpoint.

## Resuming a paused run

The package never resumes; Cameron does, on the server. The run page shows what the run is paused
on: each gated call on its own approval card (one decision per call, as in chat), or questions:
a connected server's on `ElicitationCard`, Cameron's own on `QuestionCard`. Nothing is sent until every call is decided (or every
question answered) and the owner presses **Resume run**. Then `POST /api/tasks/runs/{id}/resume`
(`lib/tasks/resumeRun.ts` over the pure `resume.ts`):

1. checks the run is `paused` and has a thread;
2. validates the body against the checkpoint with the chat's own rules (`readPendingBatch` /
   `resolveDecisions`, or `resolveElicitationAnswers` and `resolveQuestionAnswers`, through
   `services/resumeInputs.ts`; a denial may carry the owner's reason, checked the same way, see
   [ARCHITECTURE.md](ARCHITECTURE.md#deny-with-a-reason)): any missing, unknown or misaligned entry
   is refused with 400 and
   nothing changes, and so is an `alwaysAllow` tool that isn't an approved, grantable call of
   this pause (`alwaysAllowRefusal`);
3. **claims** the run, `paused` -> `running`, compare-and-set (`taskRepository.claimResume`). Of
   two resumes of the same pause (two tabs, a double click, two processes) only one passes; the
   other gets 409 `already_resuming`;
4. returns 202 and runs the resume detached from the request: first writes any "always allow"
   grants (to the task and to the run, checked in step 2; see
   [GRANTS.md](GRANTS.md#tasks)), then `invoke` with the run's grants (`grantsForThread`, fixed
   when it started, plus those), the task's timeout, and the answers' outcomes for
   `elicitationNoteMiddleware`. When it settles, `syncTaskRun` records `done` or `paused` again. If
   it throws, the error is saved on the thread (`recordRunError`) and the run is `failed`.

The page polls while the run is `running`, so it shows the resume and then the new state; the tab
can close right after the click. A grant never answers a server's question, and an answer is
never an approval: a write the run requests afterwards still stops (or runs under its grant).

The claim moves `started_at` to the resume's start: the scheduler recovers a `running` run whose
`started_at` is older than its own start, and would otherwise take a resumed run for one a crashed
process left behind. So on a resumed run `started_at` is when the latest resume began; the run page
shows the slot (when it was scheduled or asked for) next to it. If the process dies mid-resume, the
next start recovers the run like any interrupted one, from its last checkpoint.

A resume runs outside the scheduler: it doesn't count toward **runs at once**, and a graceful
shutdown doesn't wait for it (it is recovered on the next start).

A paused thread's pending calls come from the checkpoint's pending interrupt
(`getPendingInterrupts` + `markPendingCalls` in `fetchThreadHistory`), so the run page shows them
whenever it is opened, not only on a live stream.

## The loop

`src/instrumentation.node.ts` starts it at server start (Node runtime only). One scheduler per
process, kept on `globalThis` because Next.js bundles instrumentation and route handlers
separately. It ticks every minute. A slot runs at most once because `task_run` is unique on
`(task_name, slot)`, so even a second process sharing the database can't run a slot twice.
Recovering interrupted runs is different: it assumes **one scheduler process per database**, since
a second live process could take over a run the first is still executing. Only the latest
due slot runs after downtime, a slot isn't started while the task's previous run is still open,
and a run left `running` by a restart is recovered on the next tick.

## Not yet

**Each approval stops the run.** A run pauses at the first gated step, and nothing after it
happens until the owner answers. A task that needs several writes can cost several round trips,
each one only after the previous approval. The gate already puts every gated call from _one_ model
step into one batch (one card per call, sent together), so independent writes cost a single
pause, but only if the model requests them in the same step. Ideas to revisit:

- cheapest: ask, in the task framing, for independent writes to be requested together in one step;
- collect proposed writes without pausing and present them all at the end. Harder: later steps
  can't assume an unapproved write happened, and a denial sends the whole step back by design;
- grants (above) remove pauses for granted tools, but never for built-in writes.

Also not built:

Per-task tool scoping (a `tools:` list limiting what a run can see), `requires` (pause when an
MCP server is missing or unauthenticated), and the agent creating schedules itself. The run
page's question card, and the task framing telling the agent to ask rather than stop, come next.
