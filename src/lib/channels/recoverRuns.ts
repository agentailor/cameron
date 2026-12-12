export const RETRY_FIRST_MS = 5_000;
export const RETRY_MAX_MS = 60_000;

/**
 * Fails the email runs a restart interrupted, trying again until the database answers: nothing
 * else recovers them, and an open run keeps its conversation from being read. `before` is the
 * startup time on every attempt, so a run started since is never failed. Settles on success.
 */
export async function recoverInterruptedRuns(
  fail: (before: Date, error: string) => Promise<number>,
  before: Date,
  wait: (ms: number) => Promise<void> = unrefWait,
): Promise<void> {
  for (let delay = RETRY_FIRST_MS, attempt = 1; ; attempt++) {
    try {
      const failed = await fail(
        before,
        "Interrupted: Cameron restarted while this run was working.",
      );
      if (failed > 0) console.warn(`[channels] Marked ${failed} interrupted email run(s) failed.`);
      return;
    } catch (error) {
      // Logged once: the database being down is already in the log many times over.
      if (attempt === 1) {
        console.error("[channels] Failing interrupted runs failed, will keep trying:", error);
      }
    }
    await wait(delay);
    delay = Math.min(delay * 2, RETRY_MAX_MS);
  }
}

/** A wait that never keeps the process alive. */
const unrefWait = (ms: number) =>
  new Promise<void>((resolve) => void setTimeout(resolve, ms).unref());
