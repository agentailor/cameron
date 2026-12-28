import { createMiddleware } from "langchain";
import { SystemMessage } from "@langchain/core/messages";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { createChatModel, type CreateChatModelOptions } from "./models";
import { OPENAI_COMPATIBLE_PROVIDER } from "@/lib/config/modelSettings";

/**
 * Claude caches a prompt only when the request asks for it; other providers do it on their own.
 * Why each piece is here: docs/ARCHITECTURE.md, "Prompt caching".
 */
const CACHE_CONTROL = { type: "ephemeral" } as const;

/** OpenRouter's limit on `session_id`. */
const MAX_SESSION_ID_CHARS = 256;

/** How this model is asked to cache, or null when it needs no asking (or can't be asked safely). */
export function promptCacheRoute({
  provider,
  model,
  baseUrl,
}: Pick<CreateChatModelOptions, "provider" | "model" | "baseUrl">):
  "anthropic" | "openrouter" | null {
  if (provider === "anthropic") return "anthropic";
  // Only OpenRouter: another compatible endpoint may refuse a field it doesn't know.
  if (provider !== OPENAI_COMPATIBLE_PROVIDER || !baseUrl || !URL.canParse(baseUrl)) return null;
  const host = new URL(baseUrl).hostname;
  const isOpenRouter = host === "openrouter.ai" || host.endsWith(".openrouter.ai");
  return isOpenRouter && /^~?anthropic\//.test(model) ? "openrouter" : null;
}

/** Marks the end of the system prompt, so a new thread reuses the tools and prompt before it. */
function markSystem(system: SystemMessage): SystemMessage {
  const blocks =
    typeof system.content === "string"
      ? [{ type: "text" as const, text: system.content }]
      : [...system.content];
  const last = blocks.at(-1);
  if (!last || (last.type === "text" && !last.text)) return system;
  blocks[blocks.length - 1] = { ...last, cache_control: CACHE_CONTROL } as typeof last;
  return new SystemMessage({ content: blocks });
}

function threadIdOf(runtime: unknown): string | undefined {
  const id = (runtime as { configurable?: { thread_id?: unknown } } | undefined)?.configurable
    ?.thread_id;
  return typeof id === "string" && id ? id.slice(0, MAX_SESSION_ID_CHARS) : undefined;
}

/**
 * Asks Claude to cache the agent's requests, directly or through OpenRouter; no middleware for any
 * other model. Must be inside every middleware that changes the system prompt.
 */
export function promptCaching(options: CreateChatModelOptions) {
  const route = promptCacheRoute(options);
  if (!route) return [];

  // The compatible client takes extra body fields only when it is built, hence a model per thread.
  const models = new Map<string | undefined, BaseChatModel>();
  const openRouterModel = (sessionId: string | undefined) => {
    let model = models.get(sessionId);
    if (!model) {
      model = createChatModel({
        ...options,
        extraBody: {
          cache_control: CACHE_CONTROL,
          // Keeps the thread on the provider that holds its cache.
          ...(sessionId ? { session_id: sessionId } : {}),
        },
      });
      models.set(sessionId, model);
    }
    return model;
  };

  return [
    createMiddleware({
      name: "PromptCaching",
      wrapModelCall: (request, handler) => {
        const systemMessage = markSystem(request.systemMessage);
        return route === "openrouter"
          ? handler({
              ...request,
              systemMessage,
              model: openRouterModel(threadIdOf(request.runtime)),
            })
          : handler({
              ...request,
              systemMessage,
              // Per call: ChatAnthropic drops a `cache_control` given to its constructor.
              modelSettings: { ...request.modelSettings, cache_control: CACHE_CONTROL },
            });
      },
    }),
  ];
}
