/**
 * One run at a time per chat thread. A second message, approval or answer on a thread that is
 * already running is refused, never run beside the first (docs/ARCHITECTURE.md, "One run per chat").
 *
 * In memory: Cameron is one process per database (docs/DEPLOYING.md), and a restart, which ends
 * every run, also drops every claim. Zero imports.
 */

export const THREAD_BUSY = "thread_busy";
export const THREAD_BUSY_MESSAGE =
  "Nothing was sent: Cameron was already working on this chat. Send it again once it is done.";

// On globalThis: each route bundle has its own copy of this module.
const CLAIMS = Symbol.for("cameron.chat.runClaims");

function claims(): Set<string> {
  const store = globalThis as { [CLAIMS]?: Set<string> };
  return (store[CLAIMS] ??= new Set());
}

/**
 * Takes the thread, or returns null when something already holds it. The returned release is safe
 * to call twice, and a late second call never frees someone else's claim.
 */
export function claimThread(threadId: string): (() => void) | null {
  const held = claims();
  if (held.has(threadId)) return null;
  held.add(threadId);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    held.delete(threadId);
  };
}

export function isThreadRunning(threadId: string): boolean {
  return claims().has(threadId);
}
