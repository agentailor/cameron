import * as configRepo from "@/lib/repositories/configRepository";
import {
  CONFIG_KEY_NAMES,
  fallbackOf,
  getConfigKeyDef,
  isConfigKey,
  type ConfigKey,
} from "./catalog";

/** One owner-level setting as the General section shows it. */
export interface OwnerSetting {
  key: ConfigKey;
  value: string;
  /** False: nobody chose it, `value` is the fallback. */
  isSet: boolean;
  fallback: string;
  description: string;
}

export async function readOwnerSettings(): Promise<OwnerSetting[]> {
  const stored = new Map((await configRepo.list()).map((e) => [e.key, e.value]));
  return CONFIG_KEY_NAMES.map((key) => {
    const def = getConfigKeyDef(key);
    const value = stored.get(key);
    return {
      key,
      value: value ?? fallbackOf(def),
      isSet: value !== undefined,
      fallback: fallbackOf(def),
      description: def.description,
    };
  });
}

export type OwnerConfigResult =
  | { ok: true; key: ConfigKey; value: string }
  | { ok: false; error: "unknown_key" | "invalid_value"; message: string };

/** The same closed catalog and validation `set_config` applies; the owner needs no approval. */
export async function writeOwnerSetting(key: string, raw: string): Promise<OwnerConfigResult> {
  if (!isConfigKey(key)) {
    return {
      ok: false,
      error: "unknown_key",
      message: `"${key}" is not a setting Cameron stores.`,
    };
  }
  const parsed = getConfigKeyDef(key).parse(raw);
  if (!parsed.ok) return { ok: false, error: "invalid_value", message: parsed.error };
  const entry = await configRepo.set(key, parsed.value);
  return { ok: true, key, value: entry.value };
}
