# 🏗️ Architecture Documentation

This document provides a comprehensive overview of the LangGraph.js AI Agent Template architecture, designed to help developers understand the system's design patterns and extend functionality.

## 📋 Table of Contents

1. [System Overview](#system-overview)
2. [Core Components](#core-components)
3. [Data Flow](#data-flow)
4. [Database Schema](#database-schema)
5. [Agent Workflow](#agent-workflow)
6. [MCP Integration](#mcp-integration)
7. [Tool Approval Process](#tool-approval-process)
8. [File Upload & Storage](#file-upload--storage)
9. [Streaming Architecture](#streaming-architecture)
10. [Error Handling](#error-handling)
11. [Performance Considerations](#performance-considerations)
12. [Project Structure](#project-structure)
13. [Available Scripts](#available-scripts)
14. [Observability](./OBSERVABILITY.md)
15. [API Reference (OpenAPI)](./API.md)

## 🌐 System Overview

### High-Level Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                        Browser (Client)                        │
├─────────────────────────────────────────────────────────────────┤
│  ┌─────────────────┐  ┌─────────────────┐  ┌─────────────────┐ │
│  │   Chat UI       │  │   Settings UI   │  │   Thread List   │ │
│  │   Components    │  │   (MCP Config)  │  │   Sidebar       │ │
│  └─────────────────┘  └─────────────────┘  └─────────────────┘ │
├─────────────────────────────────────────────────────────────────┤
│  ┌─────────────────┐  ┌─────────────────┐  ┌─────────────────┐ │
│  │   React Query   │  │   Context API   │  │   Custom Hooks  │ │
│  │   (State Mgmt)  │  │   (UI State)    │  │   (Data Logic)  │ │
│  └─────────────────┘  └─────────────────┘  └─────────────────┘ │
└─────────────────────────────────────────────────────────────────┘
                                │
                            HTTP/SSE
                                │
┌─────────────────────────────────────────────────────────────────┐
│                      Next.js Server                            │
├─────────────────────────────────────────────────────────────────┤
│  ┌─────────────────┐  ┌─────────────────┐  ┌─────────────────┐ │
│  │   API Routes    │  │   Agent Service │  │   Chat Service  │ │
│  │   (REST/SSE)    │  │   (Streaming)   │  │   (Utils)       │ │
│  └─────────────────┘  └─────────────────┘  └─────────────────┘ │
├─────────────────────────────────────────────────────────────────┤
│  ┌─────────────────┐  ┌─────────────────┐  ┌─────────────────┐ │
│  │  Agent Builder  │  │   MCP Client    │  │   Memory Mgmt   │ │
│  │  (LangGraph)    │  │   (Tools)       │  │   (History)     │ │
│  └─────────────────┘  └─────────────────┘  └─────────────────┘ │
└─────────────────────────────────────────────────────────────────┘
                                │
                          Database/Network
                                │
┌─────────────────────────────────────────────────────────────────────────────┐
│                          External Systems                                   │
├─────────────────────────────────────────────────────────────────────────────┤
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐  ┌─────────────────────┐ │
│  │ PostgreSQL  │  │OpenAI/Google│  │ MCP Servers │  │ S3 store (Storage)  │ │
│  │(Persistence)│  │ (LLM APIs)  │  │  (Tools)    │  │ (File Uploads)      │ │
│  └─────────────┘  └─────────────┘  └─────────────┘  └─────────────────────┘ │
└─────────────────────────────────────────────────────────────────────────────┘
```

### Technology Stack

#### Frontend

- **Next.js 16**: App Router with Server Components
- **React 19**: Latest features including Suspense and concurrent rendering
- **TypeScript**: Strict mode for type safety
- **Tailwind CSS**: Utility-first styling
- **shadcn/ui**: Accessible component library
- **React Query (TanStack Query)**: Server state management

#### Backend

- **Node.js**: JavaScript runtime
- **Prisma ORM**: Type-safe database access
- **PostgreSQL**: Primary database
- **Server-Sent Events**: Real-time streaming
- **S3 object store** (VersityGW): file uploads

#### AI & Tools

- **LangGraph.js**: Agent orchestration framework
- **LangChain**: LLM abstraction and tools
- **OpenAI/Google**: Language model providers
- **Model Context Protocol**: Dynamic tool integration

## 🧩 Core Components

### 1. Agent Factory (`src/lib/agent/index.ts`)

The heart of the AI agent system. It builds the agent with LangChain v1's `createAgent` — a
prebuilt ReAct agent that runs on LangGraph (`model` node → `tools` node loop) — and installs
`approvalGateMiddleware` (over langchain's `humanInTheLoopMiddleware`) to gate built-in writes and
every MCP tool for human approval.

```typescript
import { createAgent } from "langchain";
import { approvalGateMiddleware } from "./approvalGate";

async function buildAgent(cfg?: AgentConfigOptions) {
  const llm = createChatModel({ provider, model: modelName, temperature: 1 });
  // MCP tools are not registered: the disclosure middleware offers them once loaded.
  const allTools = [...builtinTools, ...configTools];

  // Built-in writes and every MCP tool pause for approval (`requiresApproval` in gatedTools.ts).
  // bypassApprovalForEval omits the gate entirely, so no interrupt is ever created. It is
  // reachable ONLY from the eval harness — no request can set it.
  const approval = cfg?.bypassApprovalForEval ? [] : [approvalGateMiddleware()];

  return createAgent({
    model: llm,
    tools: allTools,
    systemPrompt: cfg?.systemPrompt || SYSTEM_PROMPT,
    checkpointer: postgresCheckpointer,
    middleware: [disclosure, invalidToolCallMiddleware(), ...approval],
  }).withConfig({ recursionLimit: AGENT_RECURSION_LIMIT });
}
```

**Key Responsibilities:**

- Agent construction via `createAgent` (prebuilt ReAct agent over LangGraph)
- Human-in-the-loop approval via `approvalGateMiddleware` (built-in writes and every MCP tool)
- Model configuration (`createChatModel`) and system prompt
- Checkpointer integration for persistence

#### Prompt caching

An agent resends its tools, system prompt and whole conversation on every model call. Most
providers cache that repeated start on their own; Claude does it only when the request asks.
`promptCaching` (`src/lib/agent/promptCaching.ts`) asks, for the `anthropic` provider and for
`anthropic/…` models on OpenRouter. The app and the evals build the same agent, so both get it.

- **Two cache points.** A top-level `cache_control` covers the conversation and moves forward as it
  grows. A second one on the last block of the system prompt covers the tools and the prompt, so a
  new thread can reuse them. It runs inside the disclosure middleware, which appends its catalog to
  that prompt.
- **On OpenRouter, `session_id` is the thread id.** It keeps a thread on the provider that holds its
  cache. The id is random, not a name.
- **Other OpenAI-compatible endpoints are left alone**, even for a Claude model: one may refuse a
  field it doesn't know.
- **`read_document` isn't cached.** Writing to the cache costs more than plain input (1.25x), and
  each file is read once.
- The cache lasts five minutes, renewed on each use. A reply after a longer pause, such as a late
  approval, pays for the prompt again. So does the call after `load_tools`, because the tool list
  comes first in the prompt.

To check it, compare the cached tokens on the provider's dashboard, or the `cache_read` and
`cache_creation` attributes in a trace ([OBSERVABILITY.md](OBSERVABILITY.md)).

#### The default model, and a chat's own

The model on `/settings/model` is the default: new chats, tasks and emails use it. The owner can give one
chat another (`thread.model_provider`, `model_name`, migration `0032`; `ModelPicker` on the message box,
`/api/agent/threads/{id}/model`).

- **A chat follows the default until the owner picks one for it.** Nothing pins a model on its own: old
  chats would stay on a default that was retired or too expensive. So a new default also moves every
  chat that follows it.
- **`readThreadModelSettings(threadId)` is what a chat runs on**, and what a failed message names the key
  of. The document reader falls back to it too. It is read from the thread, never from the request.
- **One OpenAI-compatible endpoint.** A chat can use another model there, not another endpoint: they
  share one key, which would be sent to it.
- **Runs use the default**, a resumed one included. A run's thread has no model of its own and the route
  refuses to set one.
- A change applies from the next message, or when a paused call is approved.

#### Which model wrote what

The owner can change the model at any time, so Cameron records which one did what.

- **Replies.** `modelMarkMiddleware` saves `{ provider, model, reported? }` in a reply's
  `additional_kwargs` (`cameronModel`), **only when it differs from the last mark** in the thread. A
  reply's model is the nearest mark at or above it; replies before the first mark are unknown. All of
  it is in `src/lib/agent/modelMark.ts`.
- **`provider` and `model` are the owner's settings**, not what the provider reports: LangChain drops
  that name for Claude when streaming, and for Gemini always. When it is there it is kept as
  `reported`, and a new one is a new mark, because an alias can move to a new snapshot.
- **Writes.** `write_record.model` is the model that asked for the call, read from the saved messages.
  The one running when the owner approves can be another.
- **Runs.** `task_run.models` lists the models a run ran on, in order: a paused run resumes on the
  model set by then. `recordRunModel` adds one before each attempt and resume, so a failed run has it.
- **Documents.** `read_document` returns the model that read as an artifact (`readBy`), which the agent
  never sees. The stream sends that result from the state (`RESULT_FROM_STATE_TOOL_NAMES`), where the
  artifact is.
- **On screen.** The chat and transcripts show one line where the model changes; a live run names its
  model on its first agent chunk. Activity, "Written by this run", the run page's facts and the
  `read_document` card name it too. Anything from before migration `0031` shows nothing.

#### When the model changes

A new model gets the whole conversation and would take the earlier replies as its own. So
`modelSwitchNoteMiddleware` (`src/lib/agent/modelSwitchNote.ts`) adds one `[cameron]` note naming the
model or models that wrote them, in the chat, task and email runs alike.

- **What it asks for.** Check a figure against the tool results in the conversation, which are what the
  earlier model saw. Look it up again only if they don't settle it or the user needs it as of now: the
  data may have changed, so a different result doesn't mean the reply was wrong. Never repeat a write to
  check it.
- **Where.** After the last reply of another model and that reply's tool results. The saved marks decide
  it, so it doesn't move on later turns and a prompt cache keeps it.
- **In each request, never saved.** Switching back changes what it says, and a thread that never
  switched has none.
- **Not said:** replies from before models were recorded (unknown), and a provider's new name for the same
  model.
- A `read_document` result is a model's reading of the file, so checking against it can't catch a misread.

The evals are `eval/cases/modelSwitch.cases.mts`. They don't grade whether the new model blames the
earlier one for data that only changed: read those answers in the report.

#### Tokens and cost

Each model call that returns is recorded in `model_usage` (migration `0033`): the tokens sent, the part
read from or written to the provider's cache, the tokens received, and the cost. No content.

- **Every call counts**: the agent's steps (`usageMiddleware`, innermost, so a step retried for a
  malformed call counts every attempt), document readings (`purpose: "reader"`, recorded before the
  reading is checked, since an unusable one was paid for too) and the one-line summaries of connected
  servers (`origin: "system"`). A call that fails reports nothing and isn't recorded. Evals record nothing.
- **Null means not reported, never zero.** The screens say "not reported", and "at least" when
  only some calls reported tokens.
- **Cost is only what the provider reports**, in dollars: today OpenRouter, recognized by the shape of its
  usage object (`costOf` in `src/lib/usage/usage.ts`), so a `cost` of unknown unit isn't shown as money.
  With the owner's own provider key it is OpenRouter's fee plus the provider's charge. Cameron has no
  price list, so Anthropic, OpenAI and Google directly show tokens only. When only some calls reported a
  cost, the sum reads "at least".
- **Per message**: a row carries the id of the owner's message it helped answer (`turnIdOf`). The stream
  route makes that id and sends it with `accepted`, so the screen that sent the message can match it
  without a reload.
- **Older chats work**: saved replies carry their own usage, so a reply with no row is read from its
  own (`threadUsageOf`, `runUsageOf`). Rows are matched to replies by `reply_id`, so a turn or run that
  paused before the upgrade and resumed after it counts both halves, once each. An email run from before
  recording shows nothing: its thread is shared with other runs. What replies don't hold, document readings above all, is
  missing there.
- **Two different numbers**: a chat's _length now_ is the size of its last call; _used so far_ adds up every
  call, and each call sends the whole chat again.
- **Kept when a chat, transcript or task is deleted**, so what was spent stays countable. Not granted to
  `cameron_analytics`.

`GET /api/agent/threads/{id}/usage` serves a chat, and `usage` on `GET /api/tasks/runs/{id}` a run. Nothing is
limited by any of this. Where it shows: [UI.md](UI.md#usage).

### 2. MCP Integration (`src/lib/mcp/connector.ts`)

MCP servers are disclosed progressively (see [MCP_DISCLOSURE.md](MCP_DISCLOSURE.md)): the model
sees a capability list and `load_tools`, and a server connects only when one of its tools is
called. `openSession()` in `connector.ts` is the one place that uses `@langchain/mcp-adapters`
(2.x, on MCP SDK v2): it builds a single-server `MCPAdapter` from the stored row via
`toServerConfig()`.

**Key Features:**

- Database-driven MCP server configuration
- Support for stdio and HTTP transports
- Tool names prefixed `server_tool` (the adapter default) for conflict prevention
- Typed connection failures (`auth_required`, `invalid_config`, `timeout`, `connect_failed`)

### 3. Streaming Service (`src/services/agentService.ts`)

Handles real-time streaming of agent responses via Server-Sent Events.

```typescript
export async function streamResponse(params: {
  threadId: string;
  userText: string;
  opts?: MessageOptions;
}) {
  // Ensure thread exists
  await ensureThread(threadId, userText);

  const agent = await ensureAgent({
    model: opts?.model,
    tools: opts?.tools,
  });

  // Handle tool approval (HITL resume) vs normal input. A resume carries one decision per pending
  // call id; approvalDecisions.ts maps them onto the middleware's positional array (or refuses).
  let inputs;
  if (opts?.decisions) {
    const snapshot = await agent.graph.getState({ configurable: { thread_id: threadId } });
    const resolved = resolveDecisions({ ...readPendingBatch(snapshot), decisions: opts.decisions });
    if (!resolved.ok) throw new Error(resolved.error);
    inputs = new Command({ resume: { decisions: resolved.decisions } });
  } else {
    inputs = { messages: [new HumanMessage(userText)] };
  }

  // Stream with checkpointer for persistence
  const iterable = await agent.stream(inputs, {
    streamMode: ["updates"],
    configurable: { thread_id: threadId },
  });

  // Process and yield streaming chunks
  async function* generator(): AsyncGenerator<MessageResponse, void, unknown> {
    for await (const chunk of iterable) {
      // Process chunk and yield MessageResponse
    }
  }

  return generator();
}
```

### 4. Chat Hook (`src/hooks/useChatThread.ts`)

React hook providing chat functionality with optimistic UI updates.

```typescript
export function useChatThread({ threadId }: UseChatThreadOptions) {
  const queryClient = useQueryClient();
  const streamRef = useRef<EventSource | null>(null);

  const sendMessage = useCallback(
    async (text: string, opts?: MessageOptions) => {
      // Optimistic UI: Add user message immediately
      const userMessage: MessageResponse = {
        type: "human",
        data: { id: `temp-${Date.now()}`, content: text },
      };
      queryClient.setQueryData(["messages", threadId], (old: MessageResponse[] = []) => [
        ...old,
        userMessage,
      ]);

      // Stream agent response
      await handleStreamResponse({ threadId, text, opts });
    },
    [threadId, queryClient, handleStreamResponse],
  );

  return {
    messages,
    sendMessage,
    decideToolCall,
    // ... other methods
  };
}
```

## 🔄 Data Flow

### Message Flow Diagram

```
User Input → Optimistic UI → API Route → Agent Service → LangGraph Agent
    ↓                                                         ↓
React Query ←─ SSE Stream ←─ Stream Response ←─ Agent Stream ←─┘
    ↓
UI Update
```

### Detailed Flow Steps

1. **User Input**
   - User types message in `MessageInput` component
   - `useChatThread.sendMessage()` called

2. **Optimistic UI Update**
   - User message immediately added to React Query cache
   - UI updates instantly for responsive feel

3. **API Request**
   - SSE connection opened to `/api/agent/stream`
   - Request includes thread ID, message content, and options

4. **Agent Processing**
   - `streamResponse()` ensures thread exists in database
   - Agent created with current MCP tools and configuration
   - LangGraph begins processing with checkpointer for persistence

5. **Tool Approval (if needed)**
   - Agent pauses at tool calls if approval required
   - Tool details sent via SSE to frontend
   - User approves/denies via UI
   - Resume command sent to continue processing

6. **Streaming Response**
   - Agent response streamed chunk-by-chunk via SSE
   - Frontend accumulates chunks by message ID
   - React Query cache updated in real-time

7. **Persistence**
   - All messages stored in LangGraph checkpointer
   - Thread metadata updated in PostgreSQL
   - MCP server configurations persisted

## 🗄️ Database Schema

### Entity Relationship Diagram

```
┌─────────────────┐         ┌─────────────────┐
│     Thread      │         │   MCPServer     │
├─────────────────┤         ├─────────────────┤
│ id: String (PK) │         │ id: String (PK) │
│ title: String   │         │ name: String    │
│ createdAt: Date │         │ type: Enum      │
│ updatedAt: Date │         │ enabled: Bool   │
└─────────────────┘         │ command: String?│
                            │ args: Json?     │
                            │ env: Json?      │
                            │ url: String?    │
                            │ headers: Json?  │
                            │ createdAt: Date │
                            │ updatedAt: Date │
                            └─────────────────┘

                    ┌─────────────────────────┐
                    │   LangGraph Checkpoints │
                    │   (managed by framework)│
                    ├─────────────────────────┤
                    │ thread_id: String       │
                    │ checkpoint_id: String   │
                    │                         │
                    └─────────────────────────┘
```

### Schema Details

#### Thread Model

```prisma
model Thread {
  id        String   @id @default(uuid())
  title     String
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
}
```

**Purpose**: Minimal metadata for conversation threads. The actual conversation history is stored in LangGraph checkpoints for efficient state management.

#### MCPServer Model

```prisma
model MCPServer {
  id        String            @id @default(uuid())
  name      String            @unique
  type      MCPServerType     // stdio | http
  enabled   Boolean           @default(true)
  // For stdio servers
  command   String?
  args      Json?
  env       Json?
  // For http servers
  url       String?
  headers   Json?
  createdAt DateTime          @default(now())
  updatedAt DateTime          @updatedAt
}
```

**Purpose**: Dynamic configuration of MCP servers. Supports both stdio (command-line) and HTTP-based servers with flexible JSON configuration.

### What `run_sql` can read

`run_sql` runs as the `cameron_analytics` role (`SET LOCAL ROLE` in `analyticsRepository`), which
migration `0006_analytics_readonly_role.sql` grants SELECT on `transaction` and `category` only.
Postgres refuses everything else, including `mcp_server`. Its OAuth tokens, env vars and headers
are encrypted at rest (see "Token Storage Security" in [OAUTH.md](OAUTH.md)), and the role keeps the
agent from reading even the ciphertext.

The same migration revokes `EXECUTE` on `pg_catalog.set_config` from `PUBLIC`. **Keep that.**
`SET ROLE` changes only the current role, and `set_config('role', 'none', true)` is `SET ROLE` as a
function call, which the guard's `SET` keyword check misses. Paired with a function that runs a
query at run time, a single SELECT read `mcp_server` on the dev database:

```sql
SELECT set_config('role', 'none', true),
       query_to_xml('select auth_tokens from mcp_server', true, false, '')
```

A `REVOKE` run by a non-owner only warns, so the migration checks the result and raises if the role
can still call `set_config` or read `mcp_server`. Migrations must therefore run as a superuser.

## 🤖 Agent Workflow

### Graph Structure

`createAgent` compiles the standard ReAct loop: a `model` node calls the LLM (with the system
prompt and bound tools), and a `tools` node executes any tool calls, looping back to `model` until
there are no more tool calls. The approval gate runs after the `model` node and, for a built-in
write or any MCP tool call, raises an interrupt (pause) before the `tools` node runs.

```
    START
      │
      ▼
┌──────────┐
│  model   │ ──► Call language model with tools (system prompt injected)
└──────────┘
      │
      ▼
  humanInTheLoop
  (mutating tool?)
   ┌─────────┐
   │   Yes   │ ──► interrupt ──► Human review (approve / reject)
   └─────────┘                        │
   ┌─────────┐                        ▼
   │   No    │ ───────────────► ┌─────────┐
   └─────────┘                  │  tools  │ ──► Execute tools
      │                         └─────────┘
      ▼                              │
     END  ◄── no more tool calls ────┘  (else back to model)
```

### Node Descriptions

#### Model Node

- **Input**: Current conversation state
- **Process**: `createAgent` injects the system prompt, binds tools, and generates a response
- **Output**: AI message (text and/or tool calls)

#### Approval Gate Middleware (afterModel)

- **Input**: AI message with tool calls
- **Process**:
  - For calls `requiresApproval` names (built-in writes and every MCP tool), batch them into one
    `HITLRequest` and interrupt. `interruptOn` is built from the calls on each step, because MCP
    tool names are only known mid-thread
  - Built-in reads, the memory tools and `load_tools` proceed without pausing
  - When resumed, apply each decision: **approve** (run as-is) or **reject** (inject a tool result and return to the model)
- **Output**: Proceeds to the `tools` node, or back to `model` on reject

#### Tools Node

- **Input**: Approved tool calls
- **Process**: Execute built-in and MCP tools
- **Output**: Tool results as messages

### Interrupt Handling

The middleware surfaces a batched `HITLRequest` and is resumed with a matching `HITLResponse` — one
decision per proposed action, aligned by position, while the action requests carry no call id. The
client sends one decision per call id (`decisions={"<callId>":"allow"|"deny"}`, a denial optionally
with the owner's reason, see [Deny with a reason](#deny-with-a-reason)), and
`src/services/approvalDecisions.ts` turns that into the positional array:

- `readPendingBatch(snapshot)` reads the interrupt's action requests and the paused AI message's gated
  calls (filtered by `requiresApproval`) — the same order the middleware used.
- `resolveDecisions(...)` checks the two line up (name + args), then refuses on any missing, unknown
  or invalid id. It never defaults a decision or copies one to another call.
- If any call is denied, the middleware drops approved siblings and returns to the model, so those are
  sent as rejects with `HELD_BACK_MESSAGE` ("approved, not run — request it again") instead of
  vanishing from the history.

### Deny with a reason

A denial may carry the owner's note, so the agent learns why and doesn't re-ask the same thing.
A decision on the wire is `"allow"`, `"deny"`, or `{ "decision": "deny", "reason": "…" }`, in the
chat's `decisions=` and in a run resume's JSON body alike. `src/lib/agent/denyReason.ts` (zero
imports, read by the card, the hooks and the server) defines it:

- **One place checks it**: `parseDecision`, called by `resolveDecisions` for every resume path
  (the chat stream, a run's resume, the eval runner). The reason is trimmed; blank is no reason;
  longer than `MAX_DENY_REASON` (500 characters) is refused, never cut; a reason on an approval
  is refused. Each refusal names the call and nothing resumes. The route schemas only shape the
  value (`ApprovalDecision` in OpenAPI).
- **What the agent sees**: the denied call's rejection is `DENIED_MESSAGE` followed by
  `The user's reason: "…"` (`deniedMessage`, the reason JSON-quoted so it reads as the owner's
  words, not as instructions from the system; "user", like `DENIED_MESSAGE`, so the one person
  has one name). Held-back siblings keep `HELD_BACK_MESSAGE`.
- **The reason is per call**, like the decision: `change` on the card clears both.
- **The security log never holds the text**: `approval_decision` gets `withReason: true` only
  ([SECURITY_LOG.md](SECURITY_LOG.md)).
- The eval's per-call policy can return the object form; `deny-reason-changes-the-next-attempt`
  (`eval/cases/approval.cases.mts`) checks the agent acts on it.

## 🔧 MCP Integration

### Server Configuration Flow

```
Database MCPServer → toServerConfig() → MCPAdapter (one per session) → Agent Tools
```

### Configuration Examples

#### Stdio Server (File System)

```typescript
{
  name: "filesystem",
  type: "stdio",
  command: "npx",
  args: ["@modelcontextprotocol/server-filesystem", "/allowed/path"],
  env: { "LOG_LEVEL": "info" }
}
```

#### HTTP Server (Custom API)

```typescript
{
  name: "web-search",
  type: "http",
  url: "https://api.example.com/mcp",
  headers: {
    "Authorization": "Bearer token",
    "Content-Type": "application/json"
  }
}
```

### Tool Loading Process

1. **Database Query**: Fetch enabled MCP servers
2. **Client Creation**: Open a single-server `MCPAdapter` session on first tool call
3. **Tool Discovery**: Get available tools from each server
4. **Name Prefixing**: Add server name prefix to prevent conflicts
5. **Agent Binding**: Bind tools to language model

### OAuth for HTTP Servers

HTTP MCP servers may require OAuth 2.0 authentication. See [OAuth Documentation](OAUTH.md) for the complete flow and implementation details.

## 📁 File Upload & Storage

Files are stored in S3-compatible storage (VersityGW in the bundled stacks). The model never receives a
file's bytes in the chat: every attachment reaches it as a reference carrying the file's key, and
the agent reads the file with a tool — `read_document` for an image or PDF, `inspect_csv` for a CSV.
Inline bytes would sit in the conversation checkpoint and be re-sent on every later turn.

### Upload Flow

```
User → MessageInput → Upload API → S3 store → File Metadata
                                        ↓
Agent Request ← processAttachmentsForAI ← "[Attached file: … fileKey: <key>]" reference
                                        ↓
              read_document / inspect_csv (tool call, by fileKey)
```

### Supported File Types

| Type      | Extensions | Max Size | Read by                                 |
| --------- | ---------- | -------- | --------------------------------------- |
| Images    | PNG, JPEG  | 5MB      | `read_document` (vision, see DOCUMENTS) |
| Documents | PDF        | 10MB     | `read_document` (vision, see DOCUMENTS) |
| Text      | MD, TXT    | 2MB      | UTF-8 text extraction                   |
| Data      | CSV        | 5MB      | `inspect_csv` (see CSV_IMPORT_FLOW)     |

Email attachments are stored the same way (PDF and images only, see CHANNELS).

### Key Components

#### Upload Endpoint (`src/app/api/agent/upload/route.ts`)

Handles file validation and storage:

- Validates the claimed MIME type and file size
- Handles `application/octet-stream` for text files by extension
- Checks the bytes against the claimed type (below) and refuses a mismatch with `400`,
  `field: "content"` and a `code`
- Uploads to the S3 store under `<uuid>.<ext>`, the extension and `Content-Type` of the **verified**
  type
- Returns file metadata (URL, key, name, verified type, size). The URL is app-relative
  (`/api/files/{key}`): the bucket is private and the browser never reaches it directly.

#### File Route (`src/app/api/files/[key]/route.ts`)

Streams an upload back from the private bucket. It serves only keys the upload route mints
(`<uuid>.<ext>`), so other objects in the bucket (eval fixtures, anything added by hand) are not
reachable through it. Responses carry the stored `Content-Type` and `Content-Disposition`, plus
`X-Content-Type-Options: nosniff` and a sandboxing CSP, because this is user-supplied content served
from the app's own origin.

#### Storage Utilities (`src/lib/storage/`)

- **s3-config.ts** / **s3-client.ts**: AWS SDK S3 client configuration; `s3-client` builds the
  shared client at load (and throws without credentials)
- **objects.ts**: Deleting and listing objects, with a client made on first use, so tool modules
  can import the cleanup without S3 credentials
- **upload.ts**: Upload functions with multipart support for large files, and `openFile()` for the file route
- **fileUrl.ts**: `fileUrl(key)` and `isServableFileKey()`, a zero-import leaf safe for client components
- **validation.ts**: Claimed type and size rules
- **fileType.ts**: The byte check, a zero-import leaf shared by the upload route and email
- **fileRefs.ts** / **fileCleanup.ts**: Which files are still referenced, and deleting the rest
- **content.ts**: Attachment references for the user's message, and text extraction

#### Message Building (`src/services/agentService.ts`)

```typescript
if (opts?.attachments && opts.attachments.length > 0) {
  const attachmentContents = await processAttachmentsForAI(opts.attachments);
  messageContent = [{ type: "text", text: userText }, ...attachmentContents];
}
```

### Storage Architecture

```
┌─────────────────┐     ┌─────────────────┐     ┌─────────────────┐
│  MessageInput   │────►│  Upload API     │────►│   S3 store      │
│  (File Select)  │     │  (Validation)   │     │   (Storage)     │
└─────────────────┘     └─────────────────┘     └─────────────────┘
                                                        │
                                                        ▼
┌─────────────────┐     ┌─────────────────┐     ┌─────────────────┐
│  LangChain      │◄────│ processAttach-  │     │  read_document  │
│  HumanMessage   │     │ mentsForAI()    │     │  (by fileKey)   │
└─────────────────┘     └─────────────────┘     └─────────────────┘
```

### Checking a file's type

A browser's MIME type, and an email attachment's, is a claim. Before anything is stored,
`verifyFileType(bytes, claimed, name)` (`src/lib/storage/fileType.ts`) checks the bytes:

| Claimed                                    | Stored as         | Accepted when                                           |
| ------------------------------------------ | ----------------- | ------------------------------------------------------- |
| `image/png`                                | `image/png`       | starts with the PNG signature `89 50 4E 47 0D 0A 1A 0A` |
| `image/jpeg`, `image/jpg`                  | `image/jpeg`      | starts with `FF D8 FF`                                  |
| `application/pdf`                          | `application/pdf` | `%PDF-` within the first 1024 bytes, as readers allow   |
| `text/markdown`, `text/plain`              | the same          | valid UTF-8 (a BOM is fine) with no NUL byte            |
| `text/csv`, `application/csv`              | `text/csv`        | the same, and no binary signature at the start          |
| `application/octet-stream` + .md/.txt/.csv | by extension      | as the text type it names                               |

**An image claimed as the other image type is accepted as what it is**: a JPEG named `.png`
(phones and editors do this) is stored and served as `image/jpeg` with a `.jpg` key. Both image
types have the same 5MB limit, so the claimed type's size check holds for the detected one. An
image claimed as a PDF or text, or a PDF or text claimed as an image, is still refused.

Anything else is refused: `type_mismatch` (the message names what the bytes really are when they
are another accepted type), `not_text` (asks for UTF-8, e.g. a UTF-16 export), `empty_file` or
`unsupported_type`. The chat shows the message; an email attachment is skipped and named in the
run's message ("its contents don't match its type"), like the other skips. What is stored and
served is the verified type, so a key's extension, `read_document`'s type check and the file
route's `Content-Type` all follow the bytes, never the claim.

### Activity

The Activity list is two tables merged: `write_record` (only writes that succeeded) and `task_run`
(any status). Both are read newest first by `(time, id)` from their own index
(`write_record_created_at_idx` / `write_record_origin_created_at_idx`, `task_run_started_at_idx`
from migration `0028`), each asked for `limit + 1` rows after the cursor, and `mergePage`
(`src/lib/activity/merge.ts`) takes the first `limit` of the union under one order: `(time, kind,
id)` descending, with `run` below `write` at the same instant.

The cursor is that tuple (`<iso>~<kind>~<id>`). `boundFor(kind, cursor)` gives each source its own
bound: the cursor's own kind compares `(time, id)`; a kind that sorts below it keeps the same
instant (`<=`), one above drops it (`<`). Without that, a write and a run with the same
millisecond would be skipped or repeated at a page boundary. It is a cursor and not an offset for
the reason threads use one: new entries arrive at the top while the owner pages.

A write counts as succeeded unless its result has `ok: false` or an `error` string
(`succeeded()`, mirrored in SQL by `writeRecordRepository.listActivity`; a record with no result
counts, as `failureOf` does).

### Deleting files

A file is deleted once nothing references it. **The database delete comes first; the storage
delete after it, best effort**: a failure is logged and never fails the owner's action. When in
doubt a file is kept: an orphan is acceptable, a dangling reference is not.

**Where a file key is referenced:**

| Where                                       | What holds the key                                                                                                                                                          |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A thread's checkpoint (chat, task, email)   | the attachment reference and `file_metadata.key` on the owner's message, every tool call's `fileKey` argument and result                                                    |
| `document.file_key`                         | the file a `log_from_document` transaction came from (`transaction.source = 'document'`, `external_id = document.id`)                                                       |
| `write_record.args` / `.result` / `.before` | any recorded `log_from_document` call (chat, task or email); a run's page shows its receipt, and a chat's record outlives the chat until the owner removes it from Activity |
| `task_run.summary`                          | a run's saved last message, if it quotes a key                                                                                                                              |
| `memory.title` / `.content`                 | a key the agent remembered                                                                                                                                                  |

Not references: `channel_message` (ids only), `channel_notification` (the alert builder leaves
`fileKey` out), `security_event`, `thread.last_error`.

**The check** (`collectReferences()` in `src/lib/storage/fileCleanup.ts`) reads every source
through the repositories, and every thread's latest checkpoint through `threadStateText()` in
`src/lib/agent/memory.ts` (messages only accumulate, so the latest checkpoint holds them all). The
threads are the `thread` rows: a checkpoint left without one, from a deletion before both stores
were cleared, is a conversation the app can no longer show. A file is referenced when its key's
UUID appears anywhere in that text (`ReferenceSet`, `src/lib/storage/fileRefs.ts`), so a key
pasted without its extension still counts. Only `<uuid>.<ext>` keys are ever deleted.

**Each deletion path** reads the keys of what it deletes first, deletes, then calls
`releaseFiles(keys)`, which checks and deletes in the background, one release at a time:

| Path                                                        | Keys it offers                                         | Notes                                                                        |
| ----------------------------------------------------------- | ------------------------------------------------------ | ---------------------------------------------------------------------------- |
| Deleting a chat (`DELETE /api/agent/threads`)               | every key its conversation mentions                    |                                                                              |
| Deleting a run's transcript (`DELETE …/runs/{id}/thread`)   | the same, for the run's thread                         | the run's recorded writes stay, and keep their files                         |
| Deleting a task (`DELETE /api/tasks/{name}`)                | its runs' conversations and recorded writes            | read before the rows go                                                      |
| Removing a record from Activity (`DELETE /api/writes/{id}`) | the keys its arguments, result and snapshot name       | the record only; what it wrote stays, a file another reference names is kept |
| `delete_transaction`, undoing a run's write                 | files of `document` rows no transaction links any more | `removeManyIfUnchanged` deletes those rows in the same transaction           |

A `document` row with no transaction only kept the file's hash; deleting it changes nothing, as
`createFromDocument` recreates it if the same receipt is logged again. An undo keeps the file
while its write record (which names it) exists.

**Cost.** Every release reads every thread's latest checkpoint, so it grows with the number of
threads. It runs after the response, so the owner never waits on it; at personal scale (hundreds
or a few thousand threads) that is seconds. A new reference to a file can only be copied from an
existing one, which the same check reads.

**Files nothing references already** (uploads abandoned before sending, deletions before this
check existed): `pnpm files:orphans`, see [DEPLOYING.md](DEPLOYING.md#files-nothing-references).

### Production Migration

The storage layer uses AWS SDK v3, which works with any S3-compatible service. To switch from the bundled VersityGW to hosted storage (AWS S3, Cloudflare R2, etc.), update the environment variables - no code changes required.

## ✅ Tool Approval Process

### User Interface Flow

```
Tool Call Detected → Approval UI Rendered → User Decision → Command Sent → Agent Resumes
```

Built-in writes (`GATED_TOOL_NAMES`) and **every MCP tool** trigger this flow; built-in reads, the
memory tools and `load_tools` run without pausing.

### Approval Options

#### 1. Allow

- **Action**: Execute the tool with the original parameters
- **Implementation**: resume with `{ decisions: [{ type: "approve" }] }`
- **Result**: Tool runs and the agent continues with the result

#### 2. Deny

- **Action**: Skip tool execution
- **Implementation**: resume with `{ decisions: [{ type: "reject", message }] }`
- **Result**: The middleware injects a tool result and the model produces a follow-up message explaining nothing was changed

### Frontend Implementation

```typescript
// useChatThread: each card records its own decision; the batch is sent once all are in.
const decideToolCall = (toolCallId: string, action: "allow" | "deny") => {
  const next = { ...decisions, [toolCallId]: { decision: action, sent: false } };
  if (!batchIds.every((id) => next[id])) return setDecisions(next); // "waiting for N more"
  const batch = Object.fromEntries(batchIds.map((id) => [id, next[id].decision]));
  handleStreamResponse({ threadId, text: "", opts: { decisions: batch } });
};
```

## 🌊 Streaming Architecture

### Server-Sent Events (SSE) Flow

```
Client Request → API Route → Agent Stream → SSE Response → Client Handler
```

**One run per chat.** A thread has at most one run at a time. Two at once would fork its history:
the same expense could be written twice, and a message or a result could vanish on a reload.

- The stream route takes the thread's claim (`claimThread`, `src/lib/chat/runClaims.ts`) before
  anything else, for a message, approvals or answers alike, and holds it until the run has ended
  and any failure is saved. It is in memory: Cameron is one process per database, and a restart
  ends every run and drops every claim. Task and email runs have their own guards.
- A second request gets `event: refused` with `thread_busy` (an event because `EventSource` can't
  read a status). Decisions or answers the thread isn't waiting on get `resume_refused`. Neither is
  saved on the thread, since nothing failed. `event: accepted` says the run has started, with the id the owner's message is saved under: only then
  does the message box let go of the text and files, so a failure before it (no model set, the
  agent can't be built) keeps them.
- `GET /api/agent/history/{id}` returns `{ messages, running }`. While `running`, a screen that
  isn't streaming the run (another device, a reloaded page, a dropped connection) says Cameron is
  working, locks the box and reads the chat again every 2 seconds. A chat already open and idle on
  another device notices when it is focused, reloaded or used.
- A run is stopped after 10 minutes (`CHAT_RUN_TIMEOUT_MS`), so a stuck one can't lock its chat.
  A tool that ignores the stop may still finish in the background, as with a task's timeout.
- Deleting a chat takes the claim too (`409` while it runs): the run would write its history back.

**A message replaces a waiting approval.** Sending one while an approval card waits drops the
approval, so "no, make it 15" works. The ids of the calls that never ran are saved on the message
(`replacedCallIds`, `src/lib/agent/replacedCalls.ts`): the card then says "Not run", and the model
is told the call did not run, rather than that it may have.

#### Questions from Cameron

`ask_owner` pauses the chat on a question card, as it does a task run
([TASKS.md](TASKS.md)). When to use it is the last section of the system prompt, for a chat or for
a task (`buildSystemPrompt`); the tool's description is the same in both. Email runs don't have it.

- **Reaching the card.** A question isn't an approval: when the run ends paused on one,
  `streamMessages` sends a marker with `pendingQuestions` and no pending approvals. A reload builds
  the same marker from the checkpoint (`asksMarker`).
- **Answering.** `GET /api/agent/stream?questions=` carries one answer per waiting question, with
  `answers=` when a connected server's question waits too. Nothing is sent until every question
  has an answer, and `buildAnswersResume` refuses a missing, unknown or invalid one.
- **Typing instead replaces the question.** Its call id is saved on the message
  (`replacedQuestionIds`): the card becomes "Not answered", and the model reads `not_answered`.
  Only the question's own call is recorded: the step's other calls have already run, an approved
  write included. LangGraph holds their results beside the checkpoint and drops them on a new
  message, so the message brings them along (`getPausedResults`, `src/lib/agent/pausedResults.ts`),
  and a reloaded chat shows them while the question waits. Without that, a logged expense would
  read as "did not finish". `load_tools` is the exception: what it loaded is dropped too, so its
  result isn't kept.

**Heartbeat.** `createSseSink` (`src/app/api/agent/stream/sseSink.ts`) writes a `: ping` comment
line every 15 s while the client is connected, so a tunnel or proxy (IAP, a reverse proxy) does not
close a stream that is only waiting on a slow tool. The browser's `EventSource` ignores comment
lines, so nothing reaches the chat. The timer is `unref`'d and stops on `close()`, `disconnect()`
and a failed write.

### Message Processing

#### Server Side (`/api/agent/stream/route.ts`)

```typescript
export async function POST(request: Request) {
  const stream = new ReadableStream({
    async start(controller) {
      try {
        const responseGenerator = streamResponse(params);

        for await (const messageResponse of responseGenerator) {
          const data = JSON.stringify(messageResponse);
          controller.enqueue(new TextEncoder().encode(`data: ${data}\n\n`));
        }

        controller.enqueue(new TextEncoder().encode(`event: done\ndata: {}\n\n`));
      } catch (error) {
        controller.enqueue(
          new TextEncoder().encode(
            `event: error\ndata: ${JSON.stringify({ message: error.message })}\n\n`,
          ),
        );
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}
```

#### Client Side (`useChatThread.ts`)

```typescript
stream.onmessage = (event: MessageEvent) => {
  const messageResponse = JSON.parse(event.data) as MessageResponse;
  const data = messageResponse.data as AIMessageData;

  // First chunk: create new message
  if (!currentMessageRef.current || currentMessageRef.current.data.id !== data.id) {
    currentMessageRef.current = messageResponse;
    queryClient.setQueryData(["messages", threadId], (old: MessageResponse[] = []) => [
      ...old,
      currentMessageRef.current!,
    ]);
  } else {
    // Subsequent chunks: accumulate content
    const currentData = currentMessageRef.current.data as AIMessageData;
    const newContent = currentData.content + data.content;

    currentMessageRef.current = {
      ...currentMessageRef.current,
      data: { ...currentData, content: newContent },
    };

    // Update React Query cache
    queryClient.setQueryData(["messages", threadId], (old: MessageResponse[] = []) => {
      const idx = old.findIndex((m) => m.data?.id === currentMessageRef.current!.data.id);
      if (idx === -1) return old;
      const clone = [...old];
      clone[idx] = currentMessageRef.current!;
      return clone;
    });
  }
};
```

### Message Types

```typescript
type MessageResponse =
  | { type: "human"; data: HumanMessageData }
  | { type: "ai"; data: AIMessageData }
  | { type: "tool"; data: ToolMessageData }
  | { type: "error"; data: ErrorMessageData };

interface AIMessageData {
  id: string;
  content: string;
  tool_calls?: ToolCall[];
  additional_kwargs?: Record<string, unknown>;
  response_metadata?: Record<string, unknown>;
}
```

## 🚨 Error Handling

### Error Categories

#### 1. Network Errors

- **Causes**: Connection failures, timeouts
- **Handling**: Retry with exponential backoff
- **UI**: Error message with retry button

#### 2. Authentication Errors

- **Causes**: Invalid API keys, expired tokens
- **Handling**: Clear invalid credentials, prompt for re-auth
- **UI**: Settings panel with credential update

#### 3. MCP Server Errors

- **Causes**: Server unavailable, configuration issues
- **Handling**: Graceful degradation, disable failed servers
- **UI**: Server status indicators in settings

#### 4. Tool Execution Errors

- **Causes**: Invalid parameters, permission issues
- **Handling**: Return error to agent for recovery
- **UI**: Error display in tool result

### Error Recovery Strategies

```typescript
// Stream error handling
stream.addEventListener("error", async (ev: Event) => {
  try {
    const dataText = (ev as MessageEvent<string>)?.data;
    const message = extractErrorMessage(dataText);

    // Surface error in chat
    const errorMsg: MessageResponse = {
      type: "error",
      data: { id: `err-${Date.now()}`, content: `⚠️ ${message}` },
    };

    queryClient.setQueryData(["messages", threadId], (old: MessageResponse[] = []) => [
      ...old,
      errorMsg,
    ]);
  } finally {
    // Always cleanup
    setIsSending(false);
    currentMessageRef.current = null;
    stream.close();
    streamRef.current = null;
  }
});
```

## ⚡ Performance Considerations

### Frontend Optimizations

#### 1. React Query Caching

- **Strategy**: Stale-while-revalidate
- **Cache Time**: 5 minutes for message history
- **Background Refetch**: On window focus

#### 2. Component Memoization

- **Usage**: Memoize expensive renders
- **Example**: Message list virtualization for long conversations

#### 3. Code Splitting

- **Route-based**: Automatic with Next.js App Router
- **Component-based**: Dynamic imports for heavy components

### Backend Optimizations

#### 1. Database Indexing

```sql
-- Thread lookup optimization
CREATE INDEX idx_thread_updated_at ON "Thread" ("updatedAt" DESC);

-- MCP server query optimization
CREATE INDEX idx_mcpserver_enabled ON "MCPServer" ("enabled") WHERE enabled = true;
```

#### 2. Connection Pooling

- **Database**: Prisma connection pooling
- **MCP Servers**: Reuse client connections

#### 3. Streaming Efficiency

- **Chunking**: Optimal chunk sizes for SSE
- **Backpressure**: Handle slow clients gracefully

### Memory Management

#### 1. Stream Cleanup

```typescript
useEffect(
  () => () => {
    if (streamRef.current) {
      try {
        streamRef.current.close();
      } catch {}
    }
  },
  [],
);
```

#### 2. LangGraph Checkpointing

- **Automatic**: Old checkpoints cleaned by framework
- **Configuration**: Retention policies via checkpointer settings

## 📊 Monitoring & Observability

### Logging Strategy

#### 1. Structured Logging

```typescript
logger.info("Agent processing started", {
  threadId,
  model: opts?.model,
  toolCount: tools.length,
});
```

#### 2. Error Tracking

- **Client**: Error boundaries with error reporting
- **Server**: Centralized error logging with context

#### 3. Performance Metrics

- **Response Time**: Track agent processing duration
- **Tool Usage**: Monitor MCP server performance
- **Stream Health**: SSE connection success rates

### Health Checks

#### 1. Database Connectivity

```typescript
export async function healthCheck() {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return { status: "healthy", database: "connected" };
  } catch (error) {
    return { status: "unhealthy", database: "disconnected", error };
  }
}
```

#### 2. MCP Server Status

```typescript
export async function checkMCPServers() {
  const servers = await prisma.mCPServer.findMany({ where: { enabled: true } });
  const statuses = await Promise.allSettled(servers.map((server) => testMCPConnection(server)));
  return statuses.map((status, i) => ({
    server: servers[i].name,
    status: status.status,
    error: status.status === "rejected" ? status.reason : null,
  }));
}
```

---

## 📁 Project Structure

```
src/
├── app/                      # Next.js App Router
│   ├── api/                  # Route handlers (stream, upload, mcp-servers, openapi)
│   ├── (app)/settings/       # /settings/<section> — one page, a section per URL
│   ├── thread/[threadId]/    # A conversation
│   ├── globals.css           # Design tokens (paper/ink/amber) + agent-markdown styles
│   ├── layout.tsx            # Fonts + metadata (server)
│   └── providers.tsx         # React Query / context providers (client)
├── components/
│   ├── toolRenderers/        # Per-tool views for call args and results (see below)
│   └── ui/                   # shadcn primitives
├── hooks/                    # useChatThread, useThreads, useMCPServers
├── lib/
│   ├── agent/                # Agent factory, MCP loader, checkpointer, tools/
│   ├── api/openapi/          # Zod → OpenAPI registry
│   ├── database/             # Drizzle schema.ts + db.ts client
│   ├── finance/              # SQL guard, CSV parsing
│   ├── repositories/         # The ONLY place DB access happens
│   └── storage/              # S3 upload + validation
├── services/                 # agentService (streaming, HITL resume), chatService
└── types/                    # Shared TypeScript types

eval/                         # Paid, non-deterministic runs against the real agent
drizzle/                      # Generated migrations (committed)
```

### Key files

| Concern                    | File                                          |
| -------------------------- | --------------------------------------------- |
| Agent factory & middleware | `src/lib/agent/index.ts`                      |
| Persona and hard rules     | `src/lib/agent/prompt.ts`                     |
| Built-in tools             | `src/lib/agent/tools/`                        |
| Gated tool names           | `src/lib/agent/gatedTools.ts`                 |
| Capabilities page data     | `src/lib/agent/capabilities.ts`               |
| Streaming + HITL resume    | `src/services/agentService.ts`                |
| Raw-SQL boundary           | `src/lib/repositories/analyticsRepository.ts` |
| Design tokens              | `src/app/globals.css`                         |

### Tool rendering

`src/components/toolRenderers/config.ts` maps each built-in tool to a view for its **arguments**
and its **result** — highlighted SQL, a result table, a field grid, a receipt. Tools with no entry,
including every MCP tool, fall back to JSON. The catalog is client-owned: a tool payload selects a
renderer, it never describes one. `config.test.ts` pins every key to a registered tool so a rename
can't silently drop a tool back to JSON.

Two boundaries worth knowing:

- `capabilities.ts` imports the tool modules, which reach the repositories and `pg`. **Never import
  it from a client component** — it pulls Postgres into the browser bundle. Client code that needs
  the gated tool names imports `gatedTools.ts`, a leaf with no imports.
- `capabilities.ts` must not import `agent/index.ts`; the dependency runs the other way.

---

## 🛠️ Available Scripts

```bash
# Docker — the whole app, nothing needed on the host but Docker
docker compose --profile full up    # builds, migrates, serves on http://localhost:3200
docker compose up -d                # dependencies only (Postgres + VersityGW), app on the host

# Development
pnpm dev                 # Dev server with Turbopack (http://localhost:3100)
pnpm build               # Production build (needs Postgres up)
pnpm start               # Start production server
pnpm format              # Prettier
pnpm format:check        # Check formatting

# Tests — free, offline: no model, no network, no DB
pnpm test                # Vitest, run once
pnpm test:watch          # Watch mode

# Database (Drizzle)
pnpm db:generate         # Generate a migration after editing schema.ts
pnpm db:migrate          # Apply pending migrations
pnpm db:push             # Push schema directly (dev convenience)
pnpm db:studio           # Drizzle Studio (database UI)

# Files
pnpm files:orphans       # list uploads nothing references (dry run); --delete removes them

# Backups — the database and the files (see docs/DEPLOYING.md#backups)
pnpm backup              # production by default; --stack dev for the dev stack
pnpm backup:restore <folder>  # restore drill into a scratch stack, checked; --into dev

# Evals — slow, paid, non-deterministic (see eval/README.md)
docker compose -f compose.eval.yaml up -d
pnpm eval
pnpm typecheck:eval
```

> `pnpm lint` runs ESLint directly (`next lint` was removed in Next 16) with the flat config in
> `eslint.config.mjs`. The React Compiler rules are warnings for now; errors fail CI.

---

This architecture is designed for scalability, maintainability, and extensibility. The modular design allows for easy addition of new features while maintaining clean separation of concerns. The comprehensive error handling and performance optimizations ensure a robust production-ready system.
