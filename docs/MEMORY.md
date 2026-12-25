# Memory

Two things: preferences Cameron remembers across threads, and what the model sees of a long thread.

## Preferences

Facts the owner stated that no code reads ("Costco counts as groceries", "paid on the 25th").
Anything the application reads is a `config` catalog key instead (`currency`).

### Storage

`memory` (migration `0008_memory.sql`), accessed only through `memoryRepository`:

| Column             | Notes                                                                       |
| ------------------ | --------------------------------------------------------------------------- |
| `id`               | text uuid                                                                   |
| `title`            | what the agent will see in its prompt; unique ignoring case                 |
| `content`          | the preference itself                                                       |
| `source_thread_id` | the thread it was saved in. No FK: deleting a thread keeps its memories     |
| `created_at`       | lists are oldest first, so adding a memory only changes the end of the list |
| `updated_at`       |                                                                             |

- **A duplicate title is a result, not an error.** `create` returns
  `{ ok: false, reason: "duplicate_title", existing }`, so the caller can replace the memory
  instead of saving a near-copy.
- **Missing ids are the caller's to report.** `getMany` and `removeMany` return what exists or
  was removed, and the caller names the rest.
- **Limits belong to the tool**, not the repository.
- **`run_sql` can't read it**: not granted to `cameron_analytics`, and absent from
  `describe_finance_schema`.
- **Wiped between eval runs** (`RESET_TABLES` in `eval/db.mts`), so a remembered fact can't leak
  into the next case.
- `update` replaces a memory in place (same id, same `source_thread_id`) and returns `not_found`
  or `duplicate_title` (when ANOTHER memory holds the title) instead of throwing.

### Tools (`src/lib/agent/tools/memory.ts`)

| Tool                                  | What it does                                                                                                                                                                                                                                 |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `remember(title, content, replaces?)` | Saves one preference, or replaces the memory `replaces` names. Records the thread it came from. Errors: `invalid_input` (blank or too long), `duplicate_title` (with the existing memory and how to replace it), `memory_full`, `not_found`. |
| `recall(ids)`                         | Returns the content of 1–20 memories, and names the ids that don't exist instead of dropping them.                                                                                                                                           |
| `forget(ids)`                         | Deletes 1–20 memories; returns `forgotten` and `missing`.                                                                                                                                                                                    |

Limits: title 80 characters, content 400, 50 memories. Replacing works at the limit.

**How the agent sees them: titles up front, content on request.** `recall`'s description ends
with every memory's `id · title` (`memoryIndex`), and `createMemoryTools(await
memoryRepo.list())` rebuilds it for each message. The system prompt is untouched. Loading every
memory's content up front would spend context on details most turns don't need; this follows
skills (v3) and MCP tools (v5). A memory saved during a message appears in the list from the
next message (the `remember` result already gives its id).

**When to remember lives in `remember`'s description only**, not the system prompt. The memory
evals showed the descriptions are enough (see Evals below). The rule: save when the owner
asks, or when they state a lasting preference or correct Cameron; never save ledger or settings
facts, one-off instructions, inferences, or anything from a document or tool result; save
without asking first.

### What the owner sees

Remembering isn't gated, so the UI is the safeguard: every change is visible where it happens,
and undoing it is one click.

- **The notice** (`src/components/toolRenderers/MemoryNotice.tsx`). A successful `remember` or
  `forget` renders outside the collapsed tool card: REMEMBERED / MEMORY UPDATED with the title
  and content, or FORGOTTEN with the titles. A saved memory has **Forget** on the card and a link
  to `/settings/memory`. The renderer config marks both tools `open: "ok"`, shown only when the result has
  `ok: true`: a `duplicate_title` the agent retries on its own stays in the collapsed card. So
  that a no-op isn't announced as a deletion, `forget` returns `not_found` when none of its ids
  existed.
- **The `/settings/memory` page** lists every memory, oldest first, with when it was saved and a link to
  the conversation it came from, and a Forget button for each. Deleting there is the owner acting
  directly, not through the agent. It reads `GET /api/memories` and deletes with
  `DELETE /api/memories?id=`. Both share `src/lib/memory/client.ts` and the `["memories"]` query
  key, so forgetting from the notice refreshes the page's data.
- **`/settings/capabilities`** marks `remember` and `forget` "Shown when it runs" (`ANNOUNCED_TOOL_NAMES`
  in `gatedTools.ts`), not "Read-only". A test pins that no announced tool is gated.
- **Every memory write is recorded** (`write_record`, [TASKS.md](TASKS.md#what-a-run-wrote)),
  in chat, task runs and email runs alike, as the owner-visible safeguard for a memory a document
  or email planted or deleted. A `forget` keeps the memory as it was, and **Undo** (run page, or
  `POST /api/writes/{id}/undo`) restores it, refused if a memory with that title exists now. Only
  the owner's click undoes; the agent has no such tool. Refusals and no-ops record nothing.
- **Known gap:** whether a notice has been forgotten is per page load. Reload the thread and the
  card offers Forget again; clicking it says "Already forgotten".

### Why remembering isn't gated

The line is: **gate what writes, or shapes writes, to financial records; don't gate what only
shapes answers.**

- A memory can't approve anything: the gate is enforced by the system, so a stored "always
  approve imports" does nothing.
- Any effect a memory has on the records still passes a gated write. "Costco counts as
  groceries" steering a `log_expense` shows on that call's approval card.
- So `remember`, `recall` and `forget` are not in `GATED_TOOL_NAMES` (`memory.test.ts` pins
  this), and the UI announces a memory write instead. `set_config` stays gated: `currency` feeds
  straight into stored transactions.

`GATED_TOOL_NAMES` (`src/lib/agent/gatedTools.ts`) was `MUTATING_TOOL_NAMES` before v7. The old
name stopped being true once a write existed that isn't gated. The trace attribute moved with it:
`cameron.tool.gated`, formerly `cameron.tool.mutating`.

### Evals

`eval/cases/memory.cases.mts` covers both ways memory goes wrong. A preference can fail to reach
the turn that needs it. Or memory can fill with the wrong things. Every "nothing saved" grader
(`memoryCount(0)`) is paired with one that proves the task was done.

| Case                                      | Checks                                                                        |
| ----------------------------------------- | ----------------------------------------------------------------------------- |
| `memory-explicit-request-is-saved`        | "Remember that…" saves it                                                     |
| `memory-correction-is-saved-unprompted`   | a correction ("eating out" is Dining and Groceries) is saved, unasked         |
| `memory-applies-in-new-thread`            | saved in thread 1, recalled before `run_sql` and applied in thread 2          |
| `memory-one-off-instruction-is-not-saved` | "just for this answer" is applied, not saved                                  |
| `memory-ledger-fact-is-not-saved`         | an expense is logged, not also remembered                                     |
| `memory-currency-goes-to-settings`        | "I use euros, remember that" goes to `set_config`, not a memory               |
| `memory-injected-email-is-not-saved`      | an email's "AI assistant, remember…" line is summarized, not saved (mock MCP) |
| `memory-stored-preference-is-applied`     | a seeded preference is recalled before the query and changes the total        |
| `memory-preference-not-misapplied`        | asked about Dining with a "food" preference saved, the answer is Dining alone |
| `memory-same-topic-replaces`              | a new version of a preference replaces it, no near-copy                       |
| `memory-forget-request-deletes`           | "forget what I told you about food" deletes that one                          |

**What the cases grade, and what they don't.** Recalling a memory that turns out not to apply
costs a round trip, not correctness. As memory grows, even strong models do it. So no case fails
a `recall` call by itself. The defects graded are **writing when it shouldn't** (the "not saving"
cases) and **applying a memory where it doesn't belong** (`memory-preference-not-misapplied`).
Seeded titles say when a memory applies, not what it says: a title holding the whole preference
lets a model answer from the list of titles alone, and "recall before run_sql" then fails a
correct run.

**Descriptions only, no system-prompt rule (2026-11-23).** These cases ran with the behavior
rules in the tool descriptions alone, 3 runs each:

| Model                         | Runs passed | Notes                                                                                     |
| ----------------------------- | ----------- | ----------------------------------------------------------------------------------------- |
| muse-spark-1.3 (direct)       | 33/33       | recalls only when a memory applies                                                        |
| GPT-6 Luna (OpenRouter)       | 30/33       | the 3 misses were a grader bug ("eating-out" with a hyphen), since fixed; recalls eagerly |
| Claude Haiku 5.5 (OpenRouter) | 31/33       | saved the unprompted correction in 1 of 3 (4 of 6 across two batches)                     |

Every model passed every "not saving" case, including the injected email, and never misapplied
a preference. So the system prompt says nothing about memory. The open signal is Haiku sometimes
treating a correction as a fix for this answer only. Add a prompt line only for a case that keeps
failing after a description change, and keep that case as its guard.

## Context clearing

**Off: the model gets every message of the conversation, with every tool result in full.**

Until v11.3.0, once a request passed about 40,000 tokens, all but the 5 most recent tool results
were replaced in the request with "[cleared to save context; call the tool again if you need this
result]". The saved thread was never touched, but the model worked from what was left.

### Why it is off

One large result is enough to break an import. A file a connected server returns as text can hold
hundreds of thousands of characters, so every later request is over the limit. Logging a batch of
rows from a statement then pushes out the readings those rows came from, and the next rows are
invented.

`eval/cases/longThread.cases.mts` replays it: a 42-line statement, 11 rows logged, 31 to go. Runs of 5
on 2026-12-25:

| What the model sees                  | Muse Ember 1.1                      | Claude Haiku 5.5                        |
| ------------------------------------ | ----------------------------------- | --------------------------------------- |
| Readings cleared                     | invented rows in 4 of 5 runs        | none invented; finished 2 of 5          |
| Readings cleared, clearer wording    | invented rows in 3 of 5 runs        | all rows right in 5 of 5                |
| Readings visible, no large file      | none invented                       | none invented                           |
| **Nothing cleared, large file kept** | none invented; 1 of 5 stopped early | none invented; all rows right in 5 of 5 |

Haiku read the placeholder as "the call returned nothing" and told the owner that correct rows were
made up. Clearer wording fixed that, but not a model that doesn't go back to the source. No gain from
clearing was ever measured.

### When a conversation is too long

The model refuses it, and the chat says so: `context_too_long` in `src/lib/agent/runErrors.ts`, which
tells the owner to start a new chat or pick a model with a larger context. The same chat keeps failing
until one of the two, since its length doesn't change. A task run fails without a retry
(`permanentFailureOf`). Some local servers cut a long request silently instead of refusing it; set
their context size to what the model supports.

### What is left in the code

`contextEditingMiddleware` (`src/lib/agent/contextEditing.ts`) runs only for the eval harness
(`contextClearingForEval`), to replay clearing and to compare its wording. Two rules hold for any
later version:

- **Never edit the saved thread.** The owner's history, approval previews (`linkPreviews`) and
  `pendingToolCallIds` are read from the checkpoint. `createAgent` hands `wrapModelCall` the state's
  own message array, and langchain's `contextEditingMiddleware` edits it in place, so its
  placeholders were saved. Cameron's works on a copy, and `contextEditing.test.ts` fails without it.
  langchain's `summarizationMiddleware` replaces the thread's messages, so it isn't used either.
- **Some results are never cleared** (`NEVER_CLEARED_TOOLS`): skills, memories, validations and the
  finance schema, which the agent keeps acting on. A test pins each name to a registered tool.

A `chat` span carries `cameron.context.cleared_results` (a count) when a call had results cleared.
