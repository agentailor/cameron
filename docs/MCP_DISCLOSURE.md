# MCP progressive disclosure

Every enabled MCP server used to be connected (stdio servers spawned) and its tools bound to the
model on every request. Context grew with each server, tool selection got worse, and every server
cost a connection whether it was used or not. Progressive disclosure reduces both:

- **Context** — the model sees a short **list of capabilities** and `load_tools`. A tool's
  definition is sent only once a search has loaded it in the thread.
- **Connections** — nothing connects when the agent is built. A server is connected the first
  time one of its tools is **called**, then kept in a process-wide pool until idle.

The unit the model loads is the **tool**; sign-in, connections and the catalog stay per server. It
needs no configuration: there is no mode, and no per-tool or per-server setting.

The logic lives in the workspace package [`packages/mcp-disclosure`](../packages/mcp-disclosure)
(`@agentailor/mcp-disclosure`). It imports nothing from the app and **nothing from the MCP client
library** — only MCP protocol shapes (`tools/list`) and LangChain tool types. The app supplies:

| App file                        | Role                                                               |
| ------------------------------- | ------------------------------------------------------------------ |
| `src/lib/mcp/connector.ts`      | The only file using `@langchain/mcp-adapters`: one session         |
| `src/lib/mcp/pool.ts`           | The process-wide pool singleton and the middleware's `resolveTool` |
| `src/lib/mcp/catalog.ts`        | Catalog refresh and loading, through the connector                 |
| `src/lib/agent/index.ts`        | Registers core tools only, plus the middleware                     |
| `src/lib/agent/approvalGate.ts` | Gates every MCP call for approval (see Approval)                   |

Moving to another MCP client means rewriting `connector.ts`; the catalog rows, the pool and the
middleware are unaffected. The Connections page's "list tools" probe (`listServerTools`) opens a
session through the connector too, so it connects exactly as the agent does.

The connector runs on `@langchain/mcp-adapters` 2.x (MCP TypeScript SDK v2,
`@modelcontextprotocol/client`), and the package is built to be a pass-through over it:

- **Tool names are the adapter's own.** v2 names tools `{server}_{tool}` by default, and
  `prefixedToolName()` in `policy.ts` builds the same name for the catalog's stand-ins, the search
  index and `activeTools`. The tool the model is shown and the tool that runs carry one name, so
  the connector keys its tools by the adapter's name and `getTool` / `resolveTool` take the name
  as the model called it. A server name may itself contain `_`; `createToolServerIndex` resolves
  that by preferring the server whose catalog lists the remainder.
- **Elicitation is on.** `toServerConfig` sets `elicitation: true`: v2 raises a server's question
  as a LangGraph interrupt inside the tool call, which the owner answers on a card in the thread.
  See [MCP_ELICITATION.md](MCP_ELICITATION.md).

## Overview

The catalog is written and read on separate paths. Only a refresh (a server added or edited, or
OAuth completed) connects outside a tool call; answering a message reads Postgres, and the pool
connects only when a tool is actually called.

```mermaid
%%{init: {"themeVariables": {"fontSize": "18px"}}}%%
flowchart TB
  Conn["Connections page"]
  Refresh["Catalog refresh"]
  DB[("Postgres<br/>servers + catalog")]
  Agent["Agent + core tools"]
  MW["Disclosure middleware"]
  CP[("Checkpointer<br/>activeTools")]
  Pool["Connection pool"]
  MCP["MCP servers"]

  Conn -->|add · edit · OAuth| Refresh
  Refresh -->|tools/list| MCP
  Refresh -->|upsert| DB
  DB -->|read per message| MW
  Agent --- MW
  MW <-->|per thread| CP
  MW -->|tool call| Pool
  Pool -->|first call only| MCP
  Pool -.->|catalog stale| Refresh
```

One message: `load_tools` searches the cached catalog without connecting, and the first call to a
loaded tool opens the server's pooled session.

```mermaid
%%{init: {"sequence": {"actorFontSize": 18, "messageFontSize": 17, "noteFontSize": 16}}}%%
sequenceDiagram
  participant A as Model
  participant M as Middleware
  participant P as Pool
  participant S as MCP server

  M->>A: tools + capability list
  A->>M: load_tools("search pages")
  M-->>A: matches loaded
  Note over M: no connection yet
  A->>M: notion_search(...)
  Note over M: approval gate pauses — the user approves
  M->>P: resolveTool
  P->>S: connect (first call)
  M->>S: run tool
  S-->>A: result
```

## Rules for changing this code

- **Keep `connector.ts` the only adapter file.** The catalog stores protocol data
  (`tools/list`), never adapter-converted schemas.
- **Don't rename tools.** `prefixedToolName()` must match the adapter's default naming; if the
  adapter ever changes it, change that one function, not the connector.
- **`load_tools` returns a plain string; `wrapToolCall` applies the state change.** The chat UI
  streams a tool's raw return value, so a tool returning a `Command` showed up as a serialized
  object. `planLoadTools` is the single source for both.
- **`sanitizeTool` is for built-in tools only.** MCP schemas are never converted (see below).
- **The package must resolve the same `langchain` and `@langchain/langgraph` instances `langchain`
  itself uses.** Its peers are ranges, so pnpm dedupes them; pinning an exact version there can
  split instances. It ships TypeScript source, compiled through `transpilePackages`.

## The flow

1. **Add a server** on the Connections page. If it needs OAuth, connect it. Its catalog row is
   written once it can be reached (on create, and again when OAuth completes).
2. **Every model call** sees the core tools, `load_tools`, previously loaded tools, and a list
   appended to the system prompt, sorted by name and byte-stable across turns:

   ```
   Additional capabilities are available. Call load_tools with a short description of what you need before using them.
   - bank: Read-only access to the user's checking and savings accounts
   - drive (sign-in required): Read and search the user's files
   ```

3. **The model calls `load_tools({ query })`**, with no connection made. The best matches (5 by
   default) are added to the end of `tools` from the next step on, for the rest of the thread.
4. **The model calls a tool**; the call pauses for the user's approval (see Approval), and its
   server is connected once approved, through the pool.

With no server available, neither `load_tools` nor the list is added.

## `load_tools`

```ts
load_tools({ query: string; server?: string; limit?: number }); // limit defaults to 5, capped at 10
```

```jsonc
// Definitions arrive through `tools`; the result carries names and short descriptions only.
{ "ok": true, "loaded": [{ "name": "notionApi__API-post-search", "description": "…" }],
  "alreadyLoaded": [], "matched": 7 }

// No match is a correctable result: search again, or with an exact name.
{ "ok": true, "loaded": [], "matched": 0, "hint": "…", "toolNames": { "notionApi": ["…"] } }
```

- `query` may be an exact tool name, prefixed or not, which loads only that tool.
- `server` limits the search to one capability; an unknown one returns `unknown_server` with the
  valid names.
- **Search** is BM25 over the cached catalog (`search.ts`), built once per agent. Indexed, most
  weight first: tool name, description and argument names, argument descriptions and server name.
  The tokenizer splits on case and punctuation, so `API-post-search` matches "search", and folds
  plurals. Ties break by name, so a query always gives the same result.

**Why `tools` and not tool results.** A schema in a tool result saves nothing, since history is
re-sent, and it can never be removed; it also loses real tool names and `tool_choice`.

**Why nothing is removed.** Changing the tool list costs a prompt-cache miss, so loaded tools stay
for the thread — even after their server is removed or turned off, since their definitions live in
the thread, not the catalog (deleting a server cascade-deletes its catalog row) and `activeTools` keeps load order, leaving the existing array as a stable prefix.
Each load still costs one miss on that prefix: measure it with the cache attributes in
[OBSERVABILITY.md](OBSERVABILITY.md). A thread only grows by tools the model asked for.

## Servers that need sign-in

A server needs the user when it is an OAuth server whose status is `REQUIRED` or `EXPIRED`
(`needsAuth()` in `connector.ts`). That is known from stored state, without connecting.

- **Never authorized** — it has no catalog row (listing its tools needs a connection), and no
  refresh is tried. It is still listed, `sign-in required`, with its description or "its tools
  are listed once it is signed in" (#90): unlisted, the model concluded the capability didn't
  exist.
- **Authorized once, now expired** — its row still exists. Its line says `sign-in required`, and
  `load_tools` never loads its tools. When it matches, is scoped, or the query names it (by name
  or description, which is all a never-authorized server can be searched by), the result is:

  ```json
  {
    "ok": false,
    "error": "auth_required",
    "server": "drive",
    "message": "drive needs to be reconnected before its tools can be used. Ask the user to reconnect it on the Connections page, then try again."
  }
  ```

  When other servers match too, their tools load and `signInRequired` names it. When nothing
  matches, the result names it in `signInRequired` too, and the hint says its tools are hidden,
  not missing: tell the owner which server needs signing in, or ask whether it is the one they
  meant, rather than conclude the capability doesn't exist (`hiddenToolsHint`).

  This is wording, not a pause. In a task run the agent reports it and the run ends `done` with
  that in its summary. Making "blocked" a pause is left to the agent's own signal (a question
  tool), not to code reacting to each connection error.

- **Expires mid-thread** — a tool call gets the same `auth_required` result. So does a server that accepts the connection and then refuses the call with a 401: the app supplies `classifyError`, which maps it and records the status so Connections offers Connect.

The user reconnects on the Connections page and asks again. Resuming the run in place (an
interrupt carrying the authorization URL, with a Connect button in the chat) is deferred.

## Tools without connections

No MCP tool is registered with `createAgent`. Instead:

1. **Stand-ins from the thread's saved definitions.** When `load_tools` loads a tool, its
   definition (`server_tool`, its description, and its `inputSchema` exactly as the server listed
   it) is saved in the thread's `toolDefinitions`. `wrapModelCall` builds a stand-in from each
   (`standInTool()`) and adds them to `request.tools` — LangChain accepts tools added there as long
   as a `wrapToolCall` runs them. A stand-in throws if it is ever run directly. A thread from
   before definitions were saved has names only, and falls back to the catalog's stand-ins.
2. **The real tool on call.** `wrapToolCall` asks `resolveTool(serverId, toolName)` for the real
   tool and passes it on as `request.tool`, which the tool node runs; result formatting stays the
   client library's. A tool the catalog does not list is refused (`unknown_tool`) without
   connecting; with no catalog this request, the live server decides. A loaded tool whose server
   was removed or turned off is answered with `server_unavailable` (naming the server and the
   Connections page), never passed on to the tool node, which knows no MCP tools. A connection failure comes back as an error result (`connect_failed`,
   `auth_required`, `timeout`) and does not load the tool.
3. **Auto-load.** A call to a catalog tool that was not loaded still runs it and loads it
   (`autoLoadOnCall`), which only happens when the model guesses a name.

**MCP schemas are never converted.** Cameron sends each one as the server listed it, whatever the
provider: stripping `anyOf` once left the model an empty schema for Notion's `parent`, so it could
only guess. A provider that rejects a schema (Gemini is the likely one) fails that model call, and
every later call in the thread, because nothing is removed; a new thread is unaffected. The real
tool still validates against the MCP client library's own converted schema, which can be looser or
stricter than what the model saw.

## Connection pool

`McpConnectionPool` (package) keeps one `McpSession` per server, process-wide (on `globalThis`, so
dev hot reload doesn't leak child processes):

- **Keyed by server id + version.** The app uses the row's `updatedAt` as the version, so any
  edit (or token write) reconnects on the next call instead of reusing stale settings.
- **Shared first connection.** Parallel calls to a server that is still connecting wait for the
  same connection.
- **Idle close** after `DEFAULT_IDLE_MS` (5 minutes, a code constant) with no call running. A
  call holds its session (`acquire` → `release`), so one longer than the timeout is not closed
  under itself; the clock restarts when the last call finishes. The timer is `unref`'d so it never
  keeps the process alive.
- **Dropped** when a connection fails, when it closes on its own (a stdio process exits), and
  explicitly (`invalidate`) when a server is disabled, edited or deleted, or OAuth completes.

When the pool opens a session it compares the live `tools/list` hash with the catalog's; if they
differ, it rewrites the catalog row from that same session (no second connection), through the
same per-version de-duplication as every other refresh.

Measured on the dev stack with three fake stdio servers, each logging its spawn:

| Run                                           | Spawns               |
| --------------------------------------------- | -------------------- |
| Bank question (2 bank calls)                  | bank ×1              |
| Same thread, weather question (1 call)        | weather ×1           |
| New thread, no tool use                       | none                 |
| Same thread, later request calling bank again | none (pooled)        |
| Before progressive disclosure, any request    | every enabled server |

## Options

| Option           | Default | Meaning                                                     |
| ---------------- | ------- | ----------------------------------------------------------- |
| `autoLoadOnCall` | true    | A call to a tool that was not loaded loads it, not an error |

Code defaults in `packages/mcp-disclosure/src/types.ts`; the pool's idle timeout is
`DEFAULT_IDLE_MS` in `pool.ts`. There is no environment configuration.

## State (per thread, via the checkpointer)

`activeTools: string[]` holds `server_tool` names in load order, through an appending, de-duplicating
reducer, so two `load_tools` calls in one step both apply.

`toolDefinitions` maps each loaded name to `{ server, tool }`, the definition as it was loaded. Its
reducer keeps the **first** definition saved for a name, so what the model is shown never changes,
even if the server later lists a different schema (the real tool still validates the call against
its current one). `load_tools` also back-fills a definition for a tool loaded before this field
existed. Neither field is ever pruned.

Why it is in the state and not the catalog: a tool removed from the model's list mid-thread is
still in the conversation, so the model calls it from memory with no schema. That produced an
unparseable call (an `invalid_tool_call`) which the agent does not run, ending the turn with no
error shown. Such calls are now retried by the app's `invalidToolCallMiddleware` (see
`AGENTS.md`, Streaming Architecture), which tells the model a tool it isn't offered is not
available.

## The catalog (`mcp_server_catalog`)

One row per server: the normalized `tools/list` (name, description, inputSchema, annotations), its
SHA-256 `tools_hash`, `tool_count`, `schema_tokens` (serialized JSON length / 4), a one-line
`summary` and its `summary_source`:

- `instructions` — the first sentence of the server's `instructions` (headings skipped).
- `heuristic` — `Tools: a, b, c, d and N more`.
- `generated` — one sentence from the owner's model (`src/lib/mcp/summarize.ts`), called when the
  tool list changed. Skipped when no model is configured, and a failure falls through to the two
  above. Tool descriptions are untrusted input, so the result is cut to one short line.

The owner can write a **description** on the Connections page (`mcp_server.description`). It is shown
instead of the summary, and no summary is generated while it is set.

Rows hold protocol data only, never client-library output, so they survive a client migration.
This line is all the model has to decide whether to search, so it is the catalog's most important
field. The first refresh after adding a server now includes a model call, and a chat message waits
at most `CATALOG_WAIT_MS` for it. When that refresh fails, chat messages stop retrying the same
server version for `FAILED_RETRY_MS` (5 minutes), so a broken server is not reconnected, or its
process respawned, on every message; an edit or the catalog POST retries at once.

Changing or clearing the description also refreshes the row, so clearing it brings back a
generated summary.

**Refreshed** after the response (`after()`) when a server is created, enabled, or its
connection settings are edited, and when OAuth completes — through a short-lived session, not the
pool's, since the settings may have just changed. `POST /api/mcp-servers/{id}/catalog` refreshes
on demand. An enabled server with no row is refreshed when the agent is built, but a chat message waits at most `CATALOG_WAIT_MS` (5s) for it: a slower server is left out of that message and the refresh finishes in the background, so a later message sees it. Connecting allows `CONNECT_TIMEOUT_MS` (60s), because a stdio server started with `npx` may download first.

**Failures never break chat.** A failed refresh keeps the previous row. A server with no row is
**unavailable**: left out of the catalog. A server that has a row but cannot be reached fails only
its own calls, as error results.

## Approval

**Every MCP tool call pauses for approval**, like a built-in write. `load_tools` does not: it only
changes what the model can see.

The gate is keyed by name, and no MCP tool name is known when the agent is built: it is loaded
mid-thread, kept in `toolDefinitions` after its server is gone, or guessed and auto-loaded. A
fixed `interruptOn` map would miss all three, and langchain's `humanInTheLoopMiddleware` runs any
name missing from its map without review. So the rule is an **allowlist**: `requiresApproval()`
in `src/lib/agent/gatedTools.ts` lets through only `UNGATED_TOOL_NAMES` (built-in reads, memory,
`load_tools`), and `approvalGateMiddleware` (`src/lib/agent/approvalGate.ts`) builds `interruptOn`
on each model step from the names actually called. Any name it does not know is gated, whoever
offered it.

The gate runs after the model and before any tool is resolved, so a call this middleware answers
itself (`server_unavailable`, `unknown_tool`, `auth_required`, `tool_not_loaded`) is approved
first and then gets that result. Nothing connects to a server before the approval.

Cached `annotations` (`readOnlyHint`, …) are stored but not used for approval: they are the
server's own claim. Pre-approving read-only tools belongs to the owner, per run (v8 scheduled
tasks): such a grant narrows `requiresApproval` in `approvalGateMiddleware`, the one place the
rule is applied.

## Evals

`eval/cases/mcp.cases.mts` holds the cases this design depends on: searching before using a tool,
reaching the right tool from different words, loading nothing for a question about Cameron's own
ledger, and reporting a capability that needs sign-in. They use in-process mock servers
(`eval/mcpMocks.mts`, opt in with `mcp: true`): they test whether the model finds and uses a
capability, so real servers would only add MCP plumbing. Other cases see no MCP servers.
None sets `approval`, so they run with the gate omitted (`bypassApprovalForEval`); that MCP
calls pause is pinned by `src/lib/agent/approvalGate.test.ts`, offline.

## Debug log

One line per model call, plus one per new connection:

```
[mcp-disclosure] loaded=0/29 tools=20
[mcp-disclosure] loaded=3/29 tools=23
[mcp-disclosure] connecting to bank
```

With content capture on, each `chat` span's `gen_ai.tool.definitions` shows the same list the
model was offered (see [OBSERVABILITY.md](OBSERVABILITY.md)).

## Deferred

- Resuming a run after sign-in in place (an interrupt with the authorization URL), instead of
  asking the user to reconnect on the Connections page and ask again.
- Provider-native tool search (`defer_loading`). The same tool could sit in front of it.
- Elicitation from servers on the older (2025) protocol, which needs the server's request held
  open while the owner answers ([MCP_ELICITATION.md](MCP_ELICITATION.md)).
- Background refresh jobs.
