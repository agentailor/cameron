import { ChatOpenAI } from "@langchain/openai";
import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import { ChatAnthropic } from "@langchain/anthropic";
import { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { OPENAI_COMPATIBLE_PROVIDER, PROVIDERS } from "@/lib/config/modelSettings";

export { OPENAI_COMPATIBLE_PROVIDER };

export interface CreateChatModelOptions {
  provider: string;
  model: string;
  temperature?: number;
  baseUrl?: string | null;
  /** Overrides the provider's usual key variable (the document reader's own key). */
  apiKey?: string;
  /** Fields added to every request body. `openai-compatible` only. */
  extraBody?: Record<string, unknown>;
}

const NO_API_KEY_NEEDED = "not-needed";

export function createChatModel({
  provider,
  model,
  temperature = 1,
  baseUrl,
  apiKey,
  extraBody,
}: CreateChatModelOptions): BaseChatModel {
  // Left undefined, each SDK reads its provider's usual variable.
  const key = apiKey ? { apiKey } : {};
  switch (provider) {
    case "openai":
      return new ChatOpenAI({ model, temperature, ...key });
    case "anthropic":
      return new ChatAnthropic({ model, temperature, ...key });
    case "google":
      return new ChatGoogleGenerativeAI({ model, temperature, ...key });
    case OPENAI_COMPATIBLE_PROVIDER:
      return createOpenAICompatibleModel({ model, temperature, baseUrl, apiKey, extraBody });
    default:
      throw new Error(
        `Unknown model provider "${provider}". Expected one of: ${PROVIDERS.map((p) => p.id).join(", ")}.`,
      );
  }
}

function createOpenAICompatibleModel({
  model,
  temperature,
  baseUrl,
  apiKey,
  extraBody,
}: {
  model: string;
  temperature: number;
  baseUrl?: string | null;
  apiKey?: string;
  extraBody?: Record<string, unknown>;
}): BaseChatModel {
  if (!baseUrl) {
    throw new Error(
      `Provider "${OPENAI_COMPATIBLE_PROVIDER}" requires a base URL. Set one in Settings.`,
    );
  }
  if (!model) {
    throw new Error(`Provider "${OPENAI_COMPATIBLE_PROVIDER}" requires a model name.`);
  }

  return new ChatOpenAI({
    model,
    temperature,
    // Explicit: left undefined, ChatOpenAI would send OPENAI_API_KEY to this third-party URL.
    apiKey: apiKey || process.env.OPENAI_COMPATIBLE_API_KEY || NO_API_KEY_NEEDED,
    configuration: { baseURL: baseUrl },
    ...(extraBody ? { modelKwargs: extraBody } : {}),
  });
}
