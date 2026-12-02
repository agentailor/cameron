/**
 * The closed catalog of owner-level settings.
 *
 * The `config` table holds only `(key, value, updated_at)`: meaning and validation live here, where
 * they typecheck and can't go stale in a row nobody reads. `set_config` rejects any key not listed
 * below, so an agent-invented key never becomes a row the application ignores.
 *
 * A ZERO-IMPORT leaf — every caller reaches DEFAULT_CURRENCY through it, so the literal exists once.
 */

/** Last-resort currency when the owner has not set one. */
export const DEFAULT_CURRENCY = "USD";

/** The server's zone (`TZ`, else the system's): what an unset `timezone` falls back to. */
export function serverTimezone(): string {
  return process.env.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

/**
 * Whether a name is an IANA Area/Location zone this runtime knows (`Europe/Paris`), or `UTC`.
 * `Intl` also takes abbreviations ('CET') and offsets ('+01:00'), which don't follow daylight
 * saving where the owner lives, so they are refused.
 */
export function isTimezone(name: string): boolean {
  if (name !== "UTC" && !/^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)+$/.test(name)) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

export interface ConfigKeyDef {
  key: string;
  /** Shown to the agent by `get_config` so it knows what the key is for. */
  description: string;
  /** What reads see when the owner has set nothing; a function when it depends on the server. */
  fallback: string | (() => string);
  /**
   * Normalize + validate a proposed value. Returns the value to store, or an error string
   * explaining the rejection in terms the agent can act on.
   */
  parse: (raw: string) => { ok: true; value: string } | { ok: false; error: string };
}

const ISO_CURRENCY = /^[A-Za-z]{3}$/;

export const CONFIG_KEYS = {
  currency: {
    key: "currency",
    description:
      "The owner's default ISO 4217 currency code, used for transactions that don't specify one " +
      "(e.g. 'EUR', 'USD', 'GBP').",
    fallback: DEFAULT_CURRENCY,
    parse: (raw: string) => {
      const trimmed = raw.trim();
      if (!ISO_CURRENCY.test(trimmed)) {
        return {
          ok: false,
          // A symbol or a word is what an agent relaying the user's phrasing actually sends.
          error:
            `"${raw}" is not an ISO 4217 currency code. Use the three-letter code, not a symbol ` +
            `or a name (e.g. 'EUR' for euros/€, 'USD' for dollars/$, 'GBP' for pounds/£).`,
        };
      }
      return { ok: true, value: trimmed.toUpperCase() };
    },
  },
  timezone: {
    key: "timezone",
    description:
      "The owner's IANA time zone (e.g. 'Europe/Paris', 'America/New_York'), used for today's " +
      "date and for when their scheduled tasks run.",
    fallback: serverTimezone,
    parse: (raw: string) => {
      const trimmed = raw.trim();
      if (!isTimezone(trimmed)) {
        return {
          ok: false,
          error:
            `"${raw}" is not an IANA time zone. Use a name like 'Europe/Paris' or ` +
            `'America/New_York', not an abbreviation ('CET') or an offset ('+01:00').`,
        };
      }
      return { ok: true, value: trimmed };
    },
  },
} as const satisfies Record<string, ConfigKeyDef>;

/** A key's fallback, resolved now. */
export function fallbackOf(def: ConfigKeyDef): string {
  return typeof def.fallback === "function" ? def.fallback() : def.fallback;
}

export type ConfigKey = keyof typeof CONFIG_KEYS;

export const CONFIG_KEY_NAMES = Object.keys(CONFIG_KEYS) as ConfigKey[];

export function isConfigKey(key: string): key is ConfigKey {
  return Object.prototype.hasOwnProperty.call(CONFIG_KEYS, key);
}

export function getConfigKeyDef(key: ConfigKey): ConfigKeyDef {
  return CONFIG_KEYS[key];
}
