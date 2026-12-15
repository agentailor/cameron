/**
 * Which model reads documents (`read_document`). Pure: reads only the env and settings it is
 * given. See docs/DOCUMENTS.md ("Which model reads").
 *
 * First that applies: the choice saved on Settings > Model, then the CAMERON_DOCUMENT_MODEL_*
 * variables, then the chat model.
 */
import {
  parseBaseUrl,
  parseModelName,
  parseProvider,
  providerRequiresBaseUrl,
  type ProviderId,
} from "./modelSettings";

export const DOCUMENT_MODEL_PROVIDER_KEY = "document_model_provider";
export const DOCUMENT_MODEL_NAME_KEY = "document_model_name";
export const DOCUMENT_MODEL_BASE_URL_KEY = "document_model_base_url";

export const DOCUMENT_MODEL_PROVIDER_ENV = "CAMERON_DOCUMENT_MODEL_PROVIDER";
export const DOCUMENT_MODEL_ENV = "CAMERON_DOCUMENT_MODEL";
export const DOCUMENT_MODEL_BASE_URL_ENV = "CAMERON_DOCUMENT_MODEL_BASE_URL";
/** The reader's own key, for any provider. Unset, the provider's usual variable is used. */
export const DOCUMENT_MODEL_API_KEY_ENV = "CAMERON_DOCUMENT_MODEL_API_KEY";

export const DOCUMENT_MODEL_ENV_VARS = [
  DOCUMENT_MODEL_PROVIDER_ENV,
  DOCUMENT_MODEL_ENV,
  DOCUMENT_MODEL_BASE_URL_ENV,
] as const;

export interface ModelChoice {
  provider: ProviderId;
  model: string;
  baseUrl: string | null;
}

export type DocumentModelSource = "saved" | "env" | "chat";

export interface DocumentModel extends ModelChoice {
  source: DocumentModelSource;
}

type Env = Record<string, string | undefined>;

export type EnvChoice =
  { ok: true; value: ModelChoice | null } | { ok: false; variable: string; error: string };

/**
 * The CAMERON_DOCUMENT_MODEL_* variables. None set is `null`: the chat model reads. Set but
 * incomplete or invalid is an error, never ignored: falling back to the chat model would send
 * documents to a provider the owner chose not to send them to.
 */
export function documentModelFromEnv(env: Env): EnvChoice {
  const rawProvider = env[DOCUMENT_MODEL_PROVIDER_ENV]?.trim() ?? "";
  const rawModel = env[DOCUMENT_MODEL_ENV]?.trim() ?? "";
  const rawBaseUrl = env[DOCUMENT_MODEL_BASE_URL_ENV]?.trim() ?? "";
  if (!rawProvider && !rawModel && !rawBaseUrl) return { ok: true, value: null };

  if (!rawProvider) {
    return {
      ok: false,
      variable: DOCUMENT_MODEL_PROVIDER_ENV,
      error: `${DOCUMENT_MODEL_PROVIDER_ENV} is not set, but ${rawModel ? DOCUMENT_MODEL_ENV : DOCUMENT_MODEL_BASE_URL_ENV} is. Set both, or neither.`,
    };
  }
  const provider = parseProvider(rawProvider);
  if (!provider.ok) {
    return { ok: false, variable: DOCUMENT_MODEL_PROVIDER_ENV, error: provider.error };
  }
  const model = parseModelName(rawModel);
  if (!model.ok) {
    return {
      ok: false,
      variable: DOCUMENT_MODEL_ENV,
      error: `${DOCUMENT_MODEL_ENV} is not set. Name the model that reads documents.`,
    };
  }
  let baseUrl: string | null = null;
  if (providerRequiresBaseUrl(provider.value)) {
    const parsed = parseBaseUrl(rawBaseUrl);
    if (!parsed.ok) {
      return { ok: false, variable: DOCUMENT_MODEL_BASE_URL_ENV, error: parsed.error };
    }
    baseUrl = parsed.value;
  }
  return { ok: true, value: { provider: provider.value, model: model.value, baseUrl } };
}

export class DocumentModelEnvError extends Error {
  readonly variable: string;
  constructor(variable: string, message: string) {
    super(message);
    this.name = "DocumentModelEnvError";
    this.variable = variable;
  }
}

/** The model that reads, first that applies. Throws on invalid CAMERON_DOCUMENT_MODEL_* variables. */
export function resolveDocumentModel(input: {
  saved: ModelChoice | null;
  env: Env;
  chat: ModelChoice;
}): DocumentModel {
  if (input.saved) return { ...input.saved, source: "saved" };
  const fromEnv = documentModelFromEnv(input.env);
  if (!fromEnv.ok) throw new DocumentModelEnvError(fromEnv.variable, fromEnv.error);
  if (fromEnv.value) return { ...fromEnv.value, source: "env" };
  return { ...input.chat, source: "chat" };
}

/** The reader's own key when set; undefined lets the provider read its usual variable. */
export function documentModelApiKey(env: Env): string | undefined {
  return env[DOCUMENT_MODEL_API_KEY_ENV]?.trim() || undefined;
}
