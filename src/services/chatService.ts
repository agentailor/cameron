import type { MessageOptions, MessageResponse, Thread } from "@/types/message";
import type { ModelRef } from "@/types/model";
import type { ThreadUsage } from "@/types/usage";

export interface ChatServiceConfig {
  baseUrl?: string;
  endpoints?: {
    history?: string;
    chat?: string;
    stream?: string;
    threads?: string;
    config?: string;
  };
  headers?: Record<string, string>;
}

const config: ChatServiceConfig = {
  baseUrl: process.env.NEXT_PUBLIC_API_BASE_URL || "/api/agent",
  endpoints: {
    history: "/history",
    chat: "/chat",
    stream: "/stream",
    threads: "/threads",
    config: "/config",
  },
};

function getUrl(endpoint: keyof Required<ChatServiceConfig>["endpoints"]): string {
  return `${config.baseUrl}${config.endpoints?.[endpoint] || ""}`;
}

export interface ChatState {
  messages: MessageResponse[];
  /** A run is working on this chat now, whoever started it. */
  running: boolean;
}

export async function fetchChatState(threadId: string): Promise<ChatState> {
  const response = await fetch(`${getUrl("history")}/${threadId}`, {
    headers: config.headers,
  });
  if (!response.ok) {
    throw new Error("Failed to load history");
  }
  const data = await response.json();
  return data as ChatState;
}

export interface ProviderInfo {
  id: string;
  label: string;
  apiKeyEnvVar: string;
  apiKeyRequired: boolean;
  requiresBaseUrl: boolean;
  envNote: string;
}

export interface AgentConfig {
  configured: boolean;
  provider: string | null;
  model: string | null;
  baseUrl: string | null;
  providers: ProviderInfo[];
  documentModel: DocumentModelConfig;
}

export interface ModelChoice {
  provider: string;
  model: string;
  baseUrl: string | null;
}

/** Which model reads documents: saved here, else the CAMERON_DOCUMENT_MODEL_* variables, else chat. */
export interface DocumentModelConfig {
  saved: ModelChoice | null;
  env: ModelChoice | null;
  /** The variables are set but wrong: nothing is read until they are fixed or a model is saved. */
  envError: string | null;
}

export interface ModelSettingsInput {
  provider: string;
  model: string;
  baseUrl?: string | null;
}

export async function fetchAgentConfig(): Promise<AgentConfig> {
  const response = await fetch(getUrl("config"), { headers: config.headers });
  if (!response.ok) {
    throw new Error("Failed to load agent config");
  }
  return (await response.json()) as AgentConfig;
}

export async function saveModelSettings(input: ModelSettingsInput): Promise<void> {
  const response = await fetch(getUrl("config"), {
    method: "PUT",
    headers: { "Content-Type": "application/json", ...config.headers },
    body: JSON.stringify(input),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.error || "Failed to save model settings");
  }
}

export async function saveDocumentModel(input: ModelSettingsInput): Promise<void> {
  const response = await fetch(`${getUrl("config")}/document-model`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", ...config.headers },
    body: JSON.stringify(input),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.error || "Failed to save the model for reading documents");
  }
}

/** Back to the default: the CAMERON_DOCUMENT_MODEL_* variables, else the chat model. */
export async function clearDocumentModel(): Promise<void> {
  const response = await fetch(`${getUrl("config")}/document-model`, {
    method: "DELETE",
    headers: config.headers,
  });
  if (!response.ok) throw new Error("Failed to reset the model for reading documents");
}

export function createMessageStream(
  threadId: string,
  message: string,
  opts?: MessageOptions,
): EventSource {
  const params = new URLSearchParams({ content: message, threadId });
  if (opts?.tools?.length) params.set("tools", opts.tools.join(","));
  if (opts?.decisions) params.set("decisions", JSON.stringify(opts.decisions));
  if (opts?.alwaysAllow?.length) params.set("alwaysAllow", JSON.stringify(opts.alwaysAllow));
  if (opts?.answers) params.set("answers", JSON.stringify(opts.answers));
  if (opts?.questions) params.set("questions", JSON.stringify(opts.questions));
  if (opts?.attachments && opts.attachments.length > 0) {
    // Serialize attachments as JSON string for query parameter
    params.set("attachments", JSON.stringify(opts.attachments));
  }
  return new EventSource(`${getUrl("stream")}?${params}`);
}

export interface ThreadCursor {
  updatedAt: string;
  id: string;
}

export interface ThreadPage {
  threads: Thread[];
  /** Total ignoring the limit, so the UI can say how many are still hidden. */
  total: number;
  nextCursor: ThreadCursor | null;
}

export async function fetchThreads(
  params: { limit?: number; cursor?: ThreadCursor | null } = {},
): Promise<ThreadPage> {
  const query = new URLSearchParams();
  if (params.limit !== undefined) query.set("limit", String(params.limit));
  if (params.cursor) {
    query.set("cursorUpdatedAt", params.cursor.updatedAt);
    query.set("cursorId", params.cursor.id);
  }
  const qs = query.toString();
  const response = await fetch(`${getUrl("threads")}${qs ? `?${qs}` : ""}`, {
    headers: config.headers,
  });
  if (!response.ok) {
    throw new Error("Failed to load threads");
  }
  return await response.json();
}

/** The chat's own model; null when it follows the default. */
export async function fetchThreadModel(threadId: string): Promise<ModelRef | null> {
  const response = await fetch(`${getUrl("threads")}/${threadId}/model`, {
    headers: config.headers,
  });
  // A chat that is gone has no model of its own.
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("Failed to load the chat's model");
  return ((await response.json()) as { model: ModelRef | null }).model;
}

export async function fetchThreadUsage(threadId: string): Promise<ThreadUsage | null> {
  const response = await fetch(`${getUrl("threads")}/${threadId}/usage`, {
    headers: config.headers,
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("Failed to load the chat's usage");
  return (await response.json()) as ThreadUsage;
}

/** Sets the chat's own model, or null to follow the default. Returns what was saved. */
export async function saveThreadModel(
  threadId: string,
  model: ModelRef | null,
): Promise<ModelRef | null> {
  const response = await fetch(`${getUrl("threads")}/${threadId}/model`, {
    method: model ? "PUT" : "DELETE",
    headers: { "Content-Type": "application/json", ...config.headers },
    ...(model ? { body: JSON.stringify(model) } : {}),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || "Failed to save the chat's model");
  return (body as { model: ModelRef | null }).model;
}

export async function createNewThread(title?: string, model?: ModelRef | null): Promise<Thread> {
  const response = await fetch(getUrl("threads"), {
    method: "POST",
    headers: { "Content-Type": "application/json", ...config.headers },
    body: JSON.stringify({ ...(title ? { title } : {}), ...(model ? { model } : {}) }),
  });
  if (!response.ok) {
    throw new Error("Failed to create thread");
  }
  return await response.json();
}

export async function deleteThread(threadId: string): Promise<void> {
  const response = await fetch(getUrl("threads"), {
    method: "DELETE",
    headers: {
      "Content-Type": "application/json",
      ...config.headers,
    },
    body: JSON.stringify({ id: threadId }),
  });
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.error || "Failed to delete thread");
  }
}
