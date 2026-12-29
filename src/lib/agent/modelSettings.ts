import * as configRepo from "@/lib/repositories/configRepository";
import * as threadRepo from "@/lib/repositories/threadRepository";
import type { ModelRef } from "@/types/model";
import {
  MODEL_NAME_KEY,
  MODEL_PROVIDER_KEY,
  OPENAI_COMPATIBLE_BASE_URL_KEY,
  parseBaseUrl,
  parseModelName,
  parseProvider,
  providerRequiresBaseUrl,
  type ProviderId,
} from "@/lib/config/modelSettings";
import {
  DOCUMENT_MODEL_BASE_URL_KEY,
  DOCUMENT_MODEL_NAME_KEY,
  DOCUMENT_MODEL_PROVIDER_KEY,
  documentModelApiKey,
  resolveDocumentModel,
  type DocumentModel,
} from "@/lib/config/documentModel";

export interface ModelSettings {
  provider: ProviderId;
  model: string;
  baseUrl: string | null;
}

export class ModelSettingsError extends Error {
  readonly field: string;
  constructor(field: string, message: string) {
    super(message);
    this.name = "ModelSettingsError";
    this.field = field;
  }
}

export class ModelNotConfiguredError extends Error {
  constructor() {
    super("No model provider is configured. Choose one in Settings.");
    this.name = "ModelNotConfiguredError";
  }
}

// These keys are deliberately absent from the agent's config catalog, so `set_config` cannot
// reach them and the agent cannot change which model it runs on.
export async function readModelSettings(): Promise<ModelSettings | null> {
  const [providerRow, modelRow, baseUrlRow] = await Promise.all([
    configRepo.get(MODEL_PROVIDER_KEY),
    configRepo.get(MODEL_NAME_KEY),
    configRepo.get(OPENAI_COMPATIBLE_BASE_URL_KEY),
  ]);

  const provider = parseProvider(providerRow?.value ?? "");
  if (!provider.ok) return null;

  const model = parseModelName(modelRow?.value ?? "");
  if (!model.ok) return null;

  const baseUrl = baseUrlRow?.value ?? null;
  if (providerRequiresBaseUrl(provider.value) && !baseUrl) return null;

  return { provider: provider.value, model: model.value, baseUrl };
}

export async function writeModelSettings(input: {
  provider: string;
  model: string;
  baseUrl?: string | null;
}): Promise<ModelSettings> {
  const provider = parseProvider(input.provider);
  if (!provider.ok) throw new ModelSettingsError("provider", provider.error);

  const model = parseModelName(input.model);
  if (!model.ok) throw new ModelSettingsError("model", model.error);

  let baseUrl: string | null = null;
  if (providerRequiresBaseUrl(provider.value)) {
    const parsed = parseBaseUrl(input.baseUrl ?? "");
    if (!parsed.ok) throw new ModelSettingsError("baseUrl", parsed.error);
    baseUrl = parsed.value;
  }

  await configRepo.set(MODEL_PROVIDER_KEY, provider.value);
  await configRepo.set(MODEL_NAME_KEY, model.value);
  if (baseUrl) await configRepo.set(OPENAI_COMPATIBLE_BASE_URL_KEY, baseUrl);

  return { provider: provider.value, model: model.value, baseUrl };
}

/**
 * The model a thread runs on: a chat's own, else the default. Every compatible model uses the one
 * saved endpoint, because they share one key and a chat's own endpoint would be sent it.
 */
export async function readThreadModelSettings(threadId: string): Promise<ModelSettings | null> {
  const own = (await threadRepo.getById(threadId))?.model;
  const provider = own ? parseProvider(own.provider) : null;
  if (!own || !provider?.ok) return readModelSettings();
  const baseUrl = (await configRepo.get(OPENAI_COMPATIBLE_BASE_URL_KEY))?.value ?? null;
  return { provider: provider.value, model: own.model, baseUrl };
}

/** A model the owner picked for one chat, checked like the default; throws `ModelSettingsError`. */
export async function checkChatModel(input: ModelRef): Promise<ModelRef> {
  const provider = parseProvider(input.provider);
  if (!provider.ok) throw new ModelSettingsError("provider", provider.error);
  const model = parseModelName(input.model);
  if (!model.ok) throw new ModelSettingsError("model", model.error);
  if (
    providerRequiresBaseUrl(provider.value) &&
    !(await configRepo.get(OPENAI_COMPATIBLE_BASE_URL_KEY))?.value
  ) {
    throw new ModelSettingsError(
      "provider",
      "Set this provider's base URL in Settings first; chats share it.",
    );
  }
  return { provider: provider.value, model: model.value };
}

// The model that reads documents, when the owner picked one other than the chat model. Same
// rules as the chat model's keys: outside the agent's catalog, so `set_config` can't reach them.
export async function readDocumentModelSettings(): Promise<ModelSettings | null> {
  const [providerRow, modelRow, baseUrlRow] = await Promise.all([
    configRepo.get(DOCUMENT_MODEL_PROVIDER_KEY),
    configRepo.get(DOCUMENT_MODEL_NAME_KEY),
    configRepo.get(DOCUMENT_MODEL_BASE_URL_KEY),
  ]);
  if (!providerRow) return null;

  const provider = parseProvider(providerRow.value);
  if (!provider.ok) return null;
  const model = parseModelName(modelRow?.value ?? "");
  if (!model.ok) return null;
  const baseUrl = baseUrlRow?.value ?? null;
  if (providerRequiresBaseUrl(provider.value) && !baseUrl) return null;

  return {
    provider: provider.value,
    model: model.value,
    baseUrl: providerRequiresBaseUrl(provider.value) ? baseUrl : null,
  };
}

export async function writeDocumentModelSettings(input: {
  provider: string;
  model: string;
  baseUrl?: string | null;
}): Promise<ModelSettings> {
  const provider = parseProvider(input.provider);
  if (!provider.ok) throw new ModelSettingsError("provider", provider.error);

  const model = parseModelName(input.model);
  if (!model.ok) throw new ModelSettingsError("model", model.error);

  let baseUrl: string | null = null;
  if (providerRequiresBaseUrl(provider.value)) {
    const parsed = parseBaseUrl(input.baseUrl ?? "");
    if (!parsed.ok) throw new ModelSettingsError("baseUrl", parsed.error);
    baseUrl = parsed.value;
  }

  await configRepo.set(DOCUMENT_MODEL_PROVIDER_KEY, provider.value);
  await configRepo.set(DOCUMENT_MODEL_NAME_KEY, model.value);
  if (baseUrl) await configRepo.set(DOCUMENT_MODEL_BASE_URL_KEY, baseUrl);
  else await configRepo.remove(DOCUMENT_MODEL_BASE_URL_KEY);

  return { provider: provider.value, model: model.value, baseUrl };
}

/** Back to the default: the CAMERON_DOCUMENT_MODEL_* variables, else the chat model. */
export async function clearDocumentModelSettings(): Promise<void> {
  await Promise.all([
    configRepo.remove(DOCUMENT_MODEL_PROVIDER_KEY),
    configRepo.remove(DOCUMENT_MODEL_NAME_KEY),
    configRepo.remove(DOCUMENT_MODEL_BASE_URL_KEY),
  ]);
}

/**
 * The model `read_document` uses, given the chat model in use. Throws `DocumentModelEnvError`
 * when the CAMERON_DOCUMENT_MODEL_* variables are set but invalid.
 */
export async function readDocumentModel(
  chat: ModelSettings,
  env: Record<string, string | undefined> = process.env,
): Promise<DocumentModel & { apiKey?: string }> {
  const resolved = resolveDocumentModel({ saved: await readDocumentModelSettings(), env, chat });
  // The reader's own key only for a model that isn't the chat model.
  const apiKey = resolved.source === "chat" ? undefined : documentModelApiKey(env);
  return { ...resolved, apiKey };
}
