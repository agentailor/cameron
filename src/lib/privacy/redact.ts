/**
 * Links and email addresses removed from text before the model reads it, each on its own switch.
 * Used by the email channel (inbound mail) and connected servers (their results), each with the
 * owner's settings. Imports nothing: pure. See docs/PRIVACY.md.
 */

export interface Redaction {
  links: boolean;
  emails: boolean;
}

export const REDACT_NOTHING: Redaction = { links: false, emails: false };
export const REDACT_ALL: Redaction = { links: true, emails: true };

const EMAIL_ADDRESS = /[A-Z0-9._%+-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)*\.[A-Z]{2,}/gi;

/**
 * Every email address replaced. Mail carries the owner's address, Cameron's and the vendor's; the
 * agent needs none of them to log an expense, and one can't be told from another reliably.
 */
export function redactAddresses(text: string): string {
  return text.replace(EMAIL_ADDRESS, "[email address]");
}

// No word boundary before the scheme: in a JSON result "<" arrives as "<", so a link follows
// a letter. A backslash ends a link: in JSON, "\n" and ">" are text, not part of the URL.
const LINK = /(?:https?:\/\/|\bwww\.)[^\s<>"'()[\]\\]+/gi;

/**
 * Every web link replaced: a receipt's "download" link is a signed URL that opens it for anyone,
 * a tracker can't be told from a useful link, and the agent fetches no pages.
 */
export function redactLinks(text: string): string {
  // Punctuation ending the sentence stays outside the link.
  return text.replace(LINK, (url) => `[link]${url.match(/[.,;:!?]+$/)?.[0] ?? ""}`);
}

/** Links first: an address inside a link goes with the link. */
export function redactText(text: string, redaction: Redaction): string {
  let out = text;
  if (redaction.links) out = redactLinks(out);
  if (redaction.emails) out = redactAddresses(out);
  return out;
}

export const redactsAnything = (r: Redaction) => r.links || r.emails;

const isPlainObject = (v: unknown): v is Record<string, unknown> => {
  if (v === null || typeof v !== "object") return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
};

/**
 * Every string inside a value redacted, keys and structure kept: a tool result's ids, numbers and
 * shape survive, only text changes. A string holding JSON is redacted as text, which keeps it
 * valid JSON (the replacements contain no quotes).
 */
export function redactDeep<T>(value: T, redaction: Redaction): T {
  if (!redactsAnything(redaction)) return value;
  if (typeof value === "string") return redactText(value, redaction) as T;
  if (Array.isArray(value)) return value.map((v) => redactDeep(v, redaction)) as T;
  if (isPlainObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, redactDeep(v, redaction)]),
    ) as T;
  }
  return value;
}
