import {
  pgTable,
  pgEnum,
  text,
  varchar,
  boolean,
  integer,
  json,
  numeric,
  jsonb,
  timestamp,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/**
 * Drizzle table definitions.
 *
 * Naming convention: physical DB identifiers are lowercase snake_case (the Postgres
 * norm — avoids the forced double-quoting that Prisma's PascalCase/camelCase names
 * required). TypeScript property names stay camelCase for idiomatic JS, mapped to their
 * snake_case column via the first arg to each column helper (e.g. `createdAt` ->
 * "created_at"). Callers/domain objects are unaffected by the DB names.
 *
 * Column types were reconciled against the live database — ids are text (uuids are
 * generated app-side), `type` is a real pg enum, and `updated_at` has no DB default
 * (the repositories set it explicitly on writes).
 *
 * NOTE: This is the ONLY place the physical schema is described. The LangGraph
 * PostgresSaver checkpointer manages its own tables via its own connection and is
 * intentionally not represented here.
 */

export const mcpServerType = pgEnum("mcp_server_type", ["stdio", "http"]);

export const threads = pgTable("thread", {
  id: text("id").primaryKey().notNull(),
  title: text("title").notNull(),
  createdAt: timestamp("created_at", { precision: 3, mode: "string" })
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
  updatedAt: timestamp("updated_at", { precision: 3, mode: "string" }).notNull(),
  // Why the last run failed ({ code, message, detail, at }); cleared when the next run starts.
  lastError: jsonb("last_error"),
  // "chat", or "task" for a scheduled run's thread: those are shown as runs, not in the chat list.
  kind: text("kind").default("chat").notNull(),
  // The chat's own model, both or neither; NULL follows the default (always so for a run's thread).
  modelProvider: text("model_provider"),
  modelName: text("model_name"),
});

export const mcpServers = pgTable(
  "mcp_server",
  {
    id: text("id").primaryKey().notNull(),
    name: text("name").notNull(),
    // Owner-written; shown to the agent instead of the catalog's summary.
    description: text("description"),
    type: mcpServerType("type").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    // stdio servers
    command: text("command"),
    args: jsonb("args"),
    env: jsonb("env"),
    // http servers
    url: text("url"),
    headers: jsonb("headers"),
    // OAuth (http servers)
    requiresAuth: boolean("requires_auth").default(false),
    authTokens: json("auth_tokens"),
    clientInfo: json("client_info"),
    codeVerifier: varchar("code_verifier"),
    // The `state` of the sign-in in progress: how the shared callback finds this server.
    oauthState: varchar("oauth_state"),
    oauthStatus: varchar("oauth_status"),
    // A pre-registered client (sealed). Set means no dynamic registration.
    oauthClient: json("oauth_client"),
    // Redact links / email addresses in this server's results before the model reads them.
    redactLinks: boolean("redact_links").default(false).notNull(),
    redactEmails: boolean("redact_emails").default(false).notNull(),
    createdAt: timestamp("created_at", { precision: 3, mode: "string" })
      .default(sql`CURRENT_TIMESTAMP`)
      .notNull(),
    updatedAt: timestamp("updated_at", { precision: 3, mode: "string" }).notNull(),
  },
  (table) => [
    uniqueIndex("mcp_server_name_key").using("btree", table.name.asc().nullsLast()),
    uniqueIndex("mcp_server_oauth_state_key").on(table.oauthState),
  ],
);

// What a server says about itself when Cameron connects (title, description, website) and the
// icon found for it, for the Connections page. See docs/MCP_IDENTITY.md. Not granted to
// cameron_analytics; deleting a server cascades to its row.
export const mcpServerIdentity = pgTable("mcp_server_identity", {
  serverId: text("server_id")
    .primaryKey()
    .notNull()
    .references(() => mcpServers.id, { onDelete: "cascade" }),
  title: text("title"),
  description: text("description"),
  websiteUrl: text("website_url"),
  version: text("version"),
  // Fingerprint of what the server sent plus its URL or command: unchanged means nothing to do.
  infoHash: text("info_hash").notNull(),
  // The icon's verified type and bytes (base64, at most 64 KB decoded), or null when none found.
  iconType: text("icon_type"),
  iconData: text("icon_data"),
  // "server" (declared in its serverInfo) or "favicon" (its site's own icon).
  iconSource: text("icon_source"),
  // When an icon was last looked for, so a server without one isn't fetched on every connect.
  iconCheckedAt: timestamp("icon_checked_at", { precision: 3, mode: "string" }).notNull(),
  updatedAt: timestamp("updated_at", { precision: 3, mode: "string" }).notNull(),
});

// Cached `tools/list` per server, so the agent can describe a server without connecting to it.
// See docs/MCP_DISCLOSURE.md.
export const mcpServerCatalog = pgTable("mcp_server_catalog", {
  serverId: text("server_id")
    .primaryKey()
    .notNull()
    .references(() => mcpServers.id, { onDelete: "cascade" }),
  toolsHash: text("tools_hash").notNull(),
  tools: jsonb("tools").notNull(),
  toolCount: integer("tool_count").notNull(),
  schemaTokens: integer("schema_tokens").notNull(),
  summary: text("summary").notNull(),
  // 'instructions' | 'heuristic' | 'generated'
  summarySource: text("summary_source").notNull(),
  refreshedAt: timestamp("refreshed_at", { precision: 3, mode: "string" }).notNull(),
});

// --- Finance (v1) ---
// Cameron's own store: `transaction` is the system of record. External sources (a bank
// CSV/export, or a connector) normalize INTO it; the finance tools read/write it.

export const account = pgEnum("account", ["CHECKING", "SAVINGS", "CREDIT", "CASH"]);
export const transactionType = pgEnum("transaction_type", ["expense", "income"]);

export const categories = pgTable(
  "category",
  {
    id: text("id").primaryKey().notNull(),
    name: text("name").notNull(),
    // Optional presentation hints for later reports/charts.
    icon: text("icon"),
    color: text("color"),
    createdAt: timestamp("created_at", { precision: 3, mode: "string" })
      .default(sql`CURRENT_TIMESTAMP`)
      .notNull(),
    updatedAt: timestamp("updated_at", { precision: 3, mode: "string" }).notNull(),
  },
  (table) => [uniqueIndex("category_name_key").using("btree", table.name.asc().nullsLast())],
);

export const transactions = pgTable(
  "transaction",
  {
    id: text("id").primaryKey().notNull(),
    // When the transaction happened (distinct from created_at, the row insert time).
    occurredAt: timestamp("occurred_at", { precision: 3, mode: "string" }).notNull(),
    // ALWAYS positive, in major units (12.50); direction is carried by `type`.
    amount: numeric("amount", { precision: 14, scale: 2, mode: "number" }).notNull(),
    type: transactionType("type").notNull(),
    // Required short human-readable label — a transaction with only an amount is not usable.
    note: text("note").notNull(),
    currency: text("currency").notNull(),
    description: text("description"), // optional longer detail
    merchant: text("merchant"),
    // Nullable so imports can land uncategorized and be classified later.
    categoryId: text("category_id"),
    account: account("account").notNull(),
    // Provenance + a source-native id used to dedup re-imports.
    source: text("source").notNull(),
    externalId: text("external_id"),
    createdAt: timestamp("created_at", { precision: 3, mode: "string" })
      .default(sql`CURRENT_TIMESTAMP`)
      .notNull(),
    updatedAt: timestamp("updated_at", { precision: 3, mode: "string" }).notNull(),
  },
  (table) => [
    // Dedup key: the same (source, external_id) is imported at most once.
    uniqueIndex("transaction_source_external_id_key").using(
      "btree",
      table.source.asc(),
      table.externalId.asc(),
    ),
  ],
);

// --- Documents (v6) ---
// Provenance for transactions logged from an uploaded receipt or invoice: one row per distinct
// file, keyed by the hash of its bytes, so the same receipt re-uploaded is recognised as already
// logged. A transaction points here through (source = 'document', external_id = document.id).
// No reading is stored: the file is the source of truth.
export const documents = pgTable(
  "document",
  {
    id: text("id").primaryKey().notNull(),
    // The upload it was first logged from; a re-upload of the same bytes has another key.
    fileKey: text("file_key").notNull(),
    contentHash: text("content_hash").notNull(),
    mimeType: text("mime_type").notNull(),
    createdAt: timestamp("created_at", { precision: 3, mode: "string" })
      .default(sql`CURRENT_TIMESTAMP`)
      .notNull(),
  },
  (table) => [uniqueIndex("document_content_hash_key").using("btree", table.contentHash.asc())],
);

/**
 * Owner-level settings the agent reads and writes through `get_config` / `set_config`.
 *
 * Deliberately NOT a general key/value store: the set of valid keys and their validation live
 * in `src/lib/config/catalog.ts`, so a row here is always one the application knows about.
 * `description` is not a column for the same reason — it varies per key, not per install.
 */
export const configs = pgTable("config", {
  key: text("key").primaryKey().notNull(),
  value: text("value").notNull(),
  updatedAt: timestamp("updated_at", { precision: 3, mode: "string" }).notNull(),
});

// --- Memory (v7) ---
// Preferences the owner stated that no code reads ("Costco counts as groceries"). The agent sees
// titles in its prompt and reads content on request. Not granted to `cameron_analytics`.
export const memories = pgTable(
  "memory",
  {
    id: text("id").primaryKey().notNull(),
    // What the agent sees in its prompt: names when the memory applies.
    title: text("title").notNull(),
    content: text("content").notNull(),
    // The thread it was saved in. No FK (like category_id): a deleted thread keeps its memories.
    sourceThreadId: text("source_thread_id"),
    createdAt: timestamp("created_at", { precision: 3, mode: "string" })
      .default(sql`CURRENT_TIMESTAMP`)
      .notNull(),
    updatedAt: timestamp("updated_at", { precision: 3, mode: "string" }).notNull(),
  },
  // Case-insensitive, so "Costco" and "costco" can't be two memories.
  (table) => [uniqueIndex("memory_title_key").on(sql`lower(${table.title})`)],
);

// --- Scheduled tasks (v8) ---
// Task definitions are files (`tasks/<name>/TASK.md`); these hold only what the owner decided and
// what ran. Not granted to `cameron_analytics`.

/** Whether the owner turned a task on, and since when: slots before `enabled_at` never run. */
/**
 * Tasks of the owner's own (v10): the same fields as a `TASK.md`, kept in the database. Built-in
 * tasks stay files; the registry merges both, and a name is unique across both. `updated_at` is
 * the version an edit checks. Not granted to `cameron_analytics`. See docs/TASKS.md.
 */
export const ownTasks = pgTable("task", {
  name: text("name").primaryKey().notNull(),
  description: text("description").notNull(),
  schedule: text("schedule").notNull(),
  timezone: text("timezone"),
  tools: text("tools")
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  brief: text("brief").notNull(),
  createdAt: timestamp("created_at", { precision: 3, mode: "string" })
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
  updatedAt: timestamp("updated_at", { precision: 3, mode: "string" }).notNull(),
});

export const taskSettings = pgTable("task_setting", {
  taskName: text("task_name").primaryKey().notNull(),
  enabled: boolean("enabled").notNull(),
  enabledAt: timestamp("enabled_at", { precision: 3, mode: "string" }),
  // The owner's overrides for this task; NULL uses the global value, then the default.
  timeoutMinutes: integer("timeout_minutes"),
  maxRetries: integer("max_retries"),
  // Email the run's summary when it finishes (v9 channels). Off unless the owner opts in.
  emailSummary: boolean("email_summary").default(false).notNull(),
  updatedAt: timestamp("updated_at", { precision: 3, mode: "string" }).notNull(),
});

/**
 * One run: of a task (`source_kind = 'task'`), or of a message on a channel (`'channel'`, v9:
 * `task_name` is then the channel, `source_ref` the provider's message id). The table keeps its
 * v8 name. For tasks `(task_name, slot)` is unique: that is what stops a slot running twice.
 */
export const taskRuns = pgTable(
  "task_run",
  {
    id: text("id").primaryKey().notNull(),
    taskName: text("task_name").notNull(),
    sourceKind: text("source_kind").default("task").notNull(),
    // The message a channel run answers; NULL for a task run.
    sourceRef: text("source_ref"),
    slot: timestamp("slot", { precision: 3, mode: "string" }).notNull(),
    trigger: text("trigger").notNull(),
    status: text("status").notNull(),
    pauseReason: text("pause_reason"),
    error: text("error"),
    // The thread the run wrote to. No FK: deleting the thread keeps the run's record.
    threadId: text("thread_id"),
    // When the current attempt started; a retry or a recovery after a restart moves it.
    startedAt: timestamp("started_at", { precision: 3, mode: "string" }).notNull(),
    finishedAt: timestamp("finished_at", { precision: 3, mode: "string" }),
    attempts: integer("attempts").default(1).notNull(),
    // The grants this run started with, kept for its retries and resumes; NULL until it starts.
    grantedTools: text("granted_tools").array(),
    // Set when the owner deleted the run's thread from its page; `thread_id` is cleared then.
    threadDeletedAt: timestamp("thread_deleted_at", { precision: 3, mode: "string" }),
    // The run's last agent message with text, saved when it settles; Home shows it.
    summary: text("summary"),
    // When `status` last changed (claimed, paused, finished, resumed). The email outbox reads
    // runs by it: a paused run has no finish time, and its start can be long before the pause.
    statusChangedAt: timestamp("status_changed_at", { precision: 3, mode: "string" }),
    // When the owner last acted on this run in the app (Run now, a resume): a pause soon after
    // isn't emailed, since they were just there. Null for a scheduled or email-started run.
    ownerActedAt: timestamp("owner_acted_at", { precision: 3, mode: "string" }),
    // The models it ran on, in order (`ModelRef[]`): a paused run can resume on another one.
    // NULL for a run from before this was recorded.
    models: jsonb("models"),
  },
  (table) => [
    uniqueIndex("task_run_slot_key")
      .on(table.taskName, table.slot)
      .where(sql`${table.sourceKind} = 'task'`),
    // One run per message.
    uniqueIndex("task_run_source_ref_key")
      .on(table.sourceKind, table.taskName, table.sourceRef)
      .where(sql`${table.sourceRef} IS NOT NULL`),
    // Activity pages runs by time.
    index("task_run_started_at_idx").on(table.startedAt, table.id),
  ],
);

// --- Tool grants (v8) ---
// A tool the owner lets run without stopping for approval, within one scope. Only `task` scopes
// exist today (scope_id = task name); chat or other triggers can add kinds. See docs/GRANTS.md.
export const toolGrants = pgTable(
  "tool_grant",
  {
    id: text("id").primaryKey().notNull(),
    scopeKind: text("scope_kind").notNull(),
    scopeId: text("scope_id").notNull(),
    tool: text("tool").notNull(),
    // The MCP server the tool belongs to (NULL for Cameron's own). Deleting the server deletes
    // its grants, so one re-added under the same name starts with none.
    serverId: text("server_id").references(() => mcpServers.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { precision: 3, mode: "string" })
      .default(sql`CURRENT_TIMESTAMP`)
      .notNull(),
  },
  (table) => [uniqueIndex("tool_grant_key").on(table.scopeKind, table.scopeId, table.tool)],
);

/**
 * One record of every write Cameron made, whatever started it: a gated call that returned (chat,
 * task run or email run) and every `remember` / `forget`. Written where the call returns
 * (`writeRecorderMiddleware`), so the record never depends on the agent's report. Was
 * `task_run_write` before v11. Not granted to `cameron_analytics`. See docs/TASKS.md.
 */
export const writeRecords = pgTable(
  "write_record",
  {
    id: text("id").primaryKey().notNull(),
    // What started it: `chat`, `task` or `email`.
    origin: text("origin").notNull(),
    // The run (task or email) it belongs to; NULL for a chat write. Deleting the run deletes it.
    runId: text("run_id").references(() => taskRuns.id, { onDelete: "cascade" }),
    // The conversation it ran on. No FK: deleting a chat or a transcript keeps the record.
    threadId: text("thread_id"),
    // The call, unique in its thread (writeKeyOf in agent/writeGuard.ts); empty when unknown.
    toolCallId: text("tool_call_id").notNull(),
    tool: text("tool").notNull(),
    // `granted`: ran without asking. `approved`: the owner approved it. `ungated`: a tool that
    // never asks (the memory tools).
    allowance: text("allowance").notNull(),
    args: jsonb("args").notNull(),
    result: jsonb("result"),
    // What an undo removes: `{ id, version }[]`, the rows as they were right after the write.
    // NULL for a tool with no undo.
    targets: jsonb("targets"),
    // What the write replaced or deleted, for an undo that puts it back: `{ memories: [...] }`.
    before: jsonb("before"),
    // The model that asked for the call (`ModelMark`); NULL when unknown.
    model: jsonb("model"),
    createdAt: timestamp("created_at", { precision: 3, mode: "string" }).notNull(),
    undoneAt: timestamp("undone_at", { precision: 3, mode: "string" }),
  },
  (table) => [
    index("write_record_run_id_idx").on(table.runId),
    index("write_record_created_at_idx").on(table.createdAt, table.id),
    index("write_record_origin_created_at_idx").on(table.origin, table.createdAt, table.id),
    // A call is recorded once, so a replayed write can be answered from its record.
    uniqueIndex("write_record_thread_call_key")
      .on(table.threadId, table.toolCallId)
      .where(sql`${table.threadId} is not null and ${table.toolCallId} <> ''`),
  ],
);

/**
 * What one model call used, as its provider reported it: NULL is "not reported", never zero. No
 * content. Kept when its chat or run is deleted, so what was spent stays countable. Not granted to
 * `cameron_analytics`. See docs/ARCHITECTURE.md, "Tokens and cost".
 */
export const modelUsage = pgTable(
  "model_usage",
  {
    id: text("id").primaryKey().notNull(),
    // `chat`, `task`, `email`, or `system` (a connected server's summary).
    origin: text("origin").notNull(),
    runId: text("run_id"),
    threadId: text("thread_id"),
    // The owner's message it helped answer.
    messageId: text("message_id"),
    // The reply's own id: a saved reply with no row here is read from its own usage.
    replyId: text("reply_id"),
    // `agent`, `reader` or `summary`.
    purpose: text("purpose").notNull(),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    // Cached tokens are part of the input.
    inputTokens: integer("input_tokens"),
    cacheReadTokens: integer("cache_read_tokens"),
    cacheWriteTokens: integer("cache_write_tokens"),
    outputTokens: integer("output_tokens"),
    // US dollars, only from a provider that reports it.
    cost: numeric("cost", { precision: 16, scale: 10, mode: "number" }),
    createdAt: timestamp("created_at", { precision: 3, mode: "string" }).notNull(),
  },
  (table) => [
    index("model_usage_thread_id_idx").on(table.threadId, table.createdAt),
    index("model_usage_run_id_idx").on(table.runId),
    index("model_usage_created_at_idx").on(table.createdAt),
  ],
);

// --- Channels (v9) ---
// Email to and from the owner. See packages/agent-channels. Not granted to `cameron_analytics`.

/** One row per channel (`email`): what the owner set. Mail before `enabled_at` is never read. */
export const channelSettings = pgTable("channel_setting", {
  channel: text("channel").primaryKey().notNull(),
  enabled: boolean("enabled").notNull(),
  enabledAt: timestamp("enabled_at", { precision: 3, mode: "string" }),
  // The owner's addresses: the only ones Cameron reads from. The first is where it writes.
  ownerAddresses: text("owner_addresses")
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  // Cameron's own address on the channel (for email, the inbox).
  channelAddress: text("channel_address"),
  notifyNeedsYou: boolean("notify_needs_you").default(true).notNull(),
  notifyFailed: boolean("notify_failed").default(true).notNull(),
  // Off: alerts carry a headline and a link. On: also the figures.
  includeFigures: boolean("include_figures").default(false).notNull(),
  // Redact links / email addresses in an inbound message before the agent reads it.
  redactLinks: boolean("redact_links").default(true).notNull(),
  redactEmails: boolean("redact_emails").default(true).notNull(),
  // The outbox has emailed about every run whose status changed up to here. Reset to
  // `enabled_at` when the channel is turned on, so a toggle switched on never emails the past.
  notifiedThrough: timestamp("notified_through", { precision: 3, mode: "string" }),
  updatedAt: timestamp("updated_at", { precision: 3, mode: "string" }).notNull(),
});

/** Every inbound message the poller claimed. `(channel, message_id)` is what stops a repeat. */
export const channelMessages = pgTable(
  "channel_message",
  {
    channel: text("channel").notNull(),
    messageId: text("message_id").notNull(),
    threadId: text("thread_id").notNull(),
    // owner | unverified | stranger
    verdict: text("verdict").notNull(),
    receivedAt: timestamp("received_at", { precision: 3, mode: "string" }).notNull(),
    claimedAt: timestamp("claimed_at", { precision: 3, mode: "string" }).notNull(),
    // processing | handled | failed | rejected
    status: text("status").notNull(),
    error: text("error"),
    settledAt: timestamp("settled_at", { precision: 3, mode: "string" }),
    // The Cameron thread this message's run is on. Every message of one provider thread shares
    // it, so a reply continues the conversation.
    runThreadId: text("run_thread_id"),
  },
  (table) => [
    uniqueIndex("channel_message_key").on(table.channel, table.messageId),
    index("channel_message_status_idx").on(table.channel, table.status),
  ],
);

/**
 * Every email Cameron sent (or is sending) the owner, keyed so each alert goes once: e.g.
 * `run:<id>:paused:<started_at>`. The key is also the provider's idempotency key.
 */
export const channelNotifications = pgTable(
  "channel_notification",
  {
    channel: text("channel").notNull(),
    key: text("key").notNull(),
    runId: text("run_id"),
    // needs_you | failed | summary | test | reply | unverified
    kind: text("kind").notNull(),
    // pending | sent | failed
    status: text("status").notNull(),
    attempts: integer("attempts").default(0).notNull(),
    error: text("error"),
    providerId: text("provider_id"),
    // What was first sent, so a retry sends the same body under the same idempotency key.
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { precision: 3, mode: "string" }).notNull(),
    sentAt: timestamp("sent_at", { precision: 3, mode: "string" }),
  },
  (table) => [uniqueIndex("channel_notification_key").on(table.channel, table.key)],
);

/**
 * The security log: sign-ins, revoked sessions, approval decisions. Insert-only, enforced by
 * triggers in its migration; what a row may hold is `src/lib/security/events.ts`.
 * docs/SECURITY_LOG.md.
 */
export const securityEvents = pgTable(
  "security_event",
  {
    id: text("id").primaryKey(),
    occurredAt: timestamp("occurred_at", { precision: 3, mode: "string" }).notNull(),
    kind: text("kind").notNull(),
    // No FK: sessions arrive later, and a log row outlives the session it names.
    sessionId: text("session_id"),
    ip: text("ip"),
    userAgent: text("user_agent"),
    detail: jsonb("detail").notNull(),
  },
  (table) => [index("security_event_occurred_at_idx").on(table.occurredAt, table.id)],
);

/**
 * The owner's sign-in sessions. Only a hash of each token is stored; the cookie holds the token.
 * docs/SIGN_IN.md.
 */
export const ownerSessions = pgTable(
  "owner_session",
  {
    id: text("id").primaryKey(),
    tokenHash: text("token_hash").notNull(),
    ownerEmail: text("owner_email").notNull(),
    createdAt: timestamp("created_at", { precision: 3, mode: "string" }).notNull(),
    lastSeenAt: timestamp("last_seen_at", { precision: 3, mode: "string" }).notNull(),
    expiresAt: timestamp("expires_at", { precision: 3, mode: "string" }).notNull(),
    revokedAt: timestamp("revoked_at", { precision: 3, mode: "string" }),
    ip: text("ip"),
    userAgent: text("user_agent"),
  },
  (table) => [uniqueIndex("owner_session_token_hash_key").on(table.tokenHash)],
);
