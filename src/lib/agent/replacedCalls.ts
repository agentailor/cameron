/**
 * Calls that were waiting for approval when the owner sent a message instead: they never ran and
 * can no longer be approved. Their ids ride on that message, saved with it, because afterwards
 * nothing else tells them apart from a call that was cut off partway. Zero imports.
 */
export const REPLACED_CALLS_KEY = "replacedCallIds";

export function replacedCallsOf(kwargs: unknown): string[] {
  const ids = (kwargs as Record<string, unknown> | undefined)?.[REPLACED_CALLS_KEY];
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
}

/** What the model reads as such a call's result. */
export const REPLACED_PAYLOAD = {
  ok: false,
  error: "not_run",
  message:
    "This call did not run: it was waiting for the user's approval and they sent a message " +
    "instead. Nothing happened. Request it again only if their message still calls for it.",
};
