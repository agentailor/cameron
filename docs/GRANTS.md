# Tool grants

The approval gate was designed for an owner sitting in the thread: every write, and every tool
from a connected server, stops for a click. A scheduled task runs while nobody is there, so it
would stop on every call. A **grant** is that click given in advance: the owner lets a tool run
without stopping, within one **scope**, from the next run.

The gate itself doesn't change. A run collects the grants that apply to it and passes them to
`approvalGateMiddleware({ preApproved })`; `pausesFor(name, preApproved)` (`gatedTools.ts`) is
the whole rule. Cameron's identity rule holds: every capability still passes the gate, either by
a click on the call or by a standing grant the owner made, can see, and can revoke.

## A grant

One row in `tool_grant`: `(scope_kind, scope_id, tool)`, unique together.

- **Scope.** `task` (`scope_id` is the task's name) or `channel` (v9: `email`, set on `/settings/email`).
  A channel may only be granted Cameron's own writes (`isGrantableIn`): mail is untrusted input,
  and only built-in writes are recorded with an undo. Another consumer (all of chat, one thread) is
  a new `GrantScope` kind (`src/types/grant.ts`) and a caller that collects its grants; storage
  and the gate already fit. A run's scope is its source (`grantScopeOf`).
- **Tool.** One tool name. An MCP server is granted tool by tool: "all tools listed now" on
  `/tasks` grants each one listed at that moment. A tool the server adds later asks first until
  the owner grants it, so a catalog refresh can never widen a grant.

- **Server.** An MCP grant stores its server's id (`server_id`, NULL for Cameron's own tools),
  resolved from the catalog when the owner saves (`withServers`). A tool name alone can't say
  which server a grant belongs to: server names allow `_`, so `a` + `b_x` and `a_b` + `x` are both
  `a_b_x`.
  - **Deleting the server deletes its grants** (`ON DELETE CASCADE`), so a server re-added under
    the same name, or a different one given that name, starts with none and every tool asks first.
  - **Renaming it** drops them too, in the same transaction (`mcpServerRepository.update`): its tool
    names changed, and a grant left behind could match a future server of the old name.
  - **Turning it off** keeps them: the row still exists, and the editor lists them as "not found
    now", revocable.

`toolGrantRepository` is the only ORM seam. Which tools may be granted is `lib/tasks/grants.ts`.

## What can be granted

| Tool                                                  | Grantable | Shown as                                      |
| ----------------------------------------------------- | --------- | --------------------------------------------- |
| `log_expense`, `log_from_document`, `create_category` | yes       | adds records you can delete                   |
| `update_transaction`, `set_config`                    | yes       | changes records in place                      |
| `import_transactions_csv`                             | yes       | adds many records at once                     |
| `delete_transaction`                                  | **never** | a hard delete: always asks                    |
| `create_task`, `update_task`                          | **never** | a run must never create or change tasks       |
| any MCP tool                                          | yes       | the server's own `readOnlyHint`, or a warning |
| built-in reads, memory, `load_tools`                  | no need   | they already run                              |

The risk is a description, not a rule: the owner decides. Only `delete_transaction`,
`create_task` and `update_task` are barred: a hard delete has no undo, and a run must never create
or change tasks unattended; `NEVER_GRANTABLE_TOOL_NAMES` makes `pausesFor` pause it
whatever it is given. `grants.test.ts` fails if a new built-in write isn't classified, so a new
write can't become grantable without a risk.

An MCP server's `readOnlyHint` is its own claim, read from the stored catalog (nothing connects
to show it). Many servers don't set it, so the page warns rather than refuses.

## Tasks

- **`tools`** in `TASK.md` declares the tools a task expects to use. The package passes it on
  without reading it; Cameron marks those tools "suggested" in the editor. It grants nothing, and
  it's also where limiting what a run can see would read from later.
- **Granted on `/tasks`**, in each task's editor (`GET` / `PUT /api/tasks/{name}/grants`). `PUT`
  replaces the set; it refuses the hard delete, a tool that already runs, and a tool no server
  lists, unless it was already granted (a server turned off for a while keeps its grants).
- **Fixed per run.** A run stores the grants it started with (`task_run.granted_tools`); its
  retries, its recovery and the owner's resumes reuse them. A grant changed on `/tasks` while a
  run is paused can't change the step it paused on, and applies from the next run. The one
  exception is "always allow", below.
- **Always allow, from a paused run.** On a task run's page, an approval card for a tool the
  editor could grant has a third button, **Always allow for this task** (`alwaysAllowable` on
  `GET /api/tasks/runs/{id}`: the grantable built-in writes and the tools servers list now). It
  approves the call and grants the tool to the task, **this run included**, so a run logging ten
  invoices asks once. The agent is told too, so its report says which changes ran without asking
  (`alwaysAllowNotes.ts`): the gate marks the paused message with the tools just granted, and every
  model request gets a `[cameron]` note after that step's results. The mark is saved with the
  thread, so a later pause or a recovery keeps it; the note is not, so it isn't in the transcript.
  On that resume the gate still treats the tool as gated for the paused step, so the owner's
  decisions match the calls they were made for. The resume carries `alwaysAllow` (tool names) beside the decisions;
  `alwaysAllowRefusal` refuses the whole resume, before the claim, unless the run is a task's and
  each tool is an approved call of this pause and grantable now (`grantRefusal`). After the claim
  the grant is added beside the task's own (`addGrants`, never a replace) and to the run's
  `granted_tools`; the call itself is recorded as `approved` (`approvedCallIds`), later ones as
  `granted`. Email runs don't offer it: their grants are set on `/settings/email`.
- **The run is told.** The task's first message lists the same grants (`taskMessage`), so the
  agent's report can say which changes ran without asking instead of claiming they await approval.
- **A resumed turn keeps them.** When the owner approves a paused step on the run's page, the
  continued turn is still the task's work: the server-owned resume (`lib/tasks/resumeRun.ts`) takes
  the run's grants from its thread (`grantsForThread`). Never from the request, except a checked
  "always allow": `approvalGate.test.ts` pins that neither route can carry grants otherwise, and
  that the resume checks `alwaysAllow` before anything runs.
  Chat has its own, below, and the stream refuses a task's thread.
- **What ran under a grant is recorded**, per run, as `granted` (approved calls as `approved`),
  MCP tools included, and shown on the run page. See [TASKS.md](TASKS.md#what-a-run-wrote).
- **A grant never answers a server's question.** A granted MCP call skips the approval gate, but
  a question its server asks mid-call (MCP elicitation) still pauses the run, with reason
  `server_request`. See [MCP_ELICITATION.md](MCP_ELICITATION.md).

## Chat

One scope for every conversation (`kind: "chat"`, `id: "chat"`, `src/lib/chat/chatGrants.ts`). The
owner is in the thread, so a connected server's tools can be granted too, tool by tool, as for
tasks; `delete_transaction`, `create_task` and `update_task` still always ask.

- **Read per message.** `streamResponse` passes `chatGrantedTools()` to the agent, which is rebuilt
  for every message, so a change applies from the next one. Nothing on the request can carry
  grants: the stream route only accepts `alwaysAllow` beside `decisions`.
- **Set in two places.** `/settings/capabilities` lists and edits them (`GET`/`PUT
/api/chat/grants`, same checks as the task editor); **Always allow in chat** on an approval card
  approves the call and adds its tool.
- **Always allow on a card** travels as `alwaysAllow` (tool names) on the resuming stream request.
  `streamResponse` refuses it, before resuming anything, unless each tool is a call the owner
  approved in this pause (`alwaysAllowChatRefusal`) and grantable now (`addChatGrants`, all or
  none). The security log marks those approvals `alwaysAllow`.
- **It applies from the next message, not the rest of the turn.** The resume's gate has to see the
  grants it paused with: its batch is aligned by position, and a tool newly granted would change
  which calls it asks about. The call just approved is recorded `approved` (`approvedCallIds`),
  later ones `granted`.

## Mixed steps

One model step can now hold a granted call and a gated one. `readPendingBatch` therefore matches
the gate's own `actionRequests` to the step's calls, in order, instead of re-deriving the batch
from `requiresApproval`: the old derivation included the granted call, misaligned the batch, and
refused every resume.

## Not yet

- Grants for a single thread (chat's are one scope for every conversation).
- Conditions on a call ("import up to 10 rows", "expenses up to €100"), checked against the call's
  real arguments. That deliberately changes the rule that approval never depends on arguments,
  which exists so a _model-written_ flag can't decide approval; an owner-set bound is different.
- Undo for more than one-row writes. What ran under a grant is recorded per run, with undo for
  `log_expense` and `log_from_document` only: see
  [TASKS.md](TASKS.md#what-a-run-wrote).
