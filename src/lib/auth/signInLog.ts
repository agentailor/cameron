import * as securityLog from "@/lib/repositories/securityEventRepository";
import type { SecurityEventInput } from "@/lib/security/events";

/** Records a sign-in event; a log failure is reported, not thrown, so the redirect still happens. */
export async function logSignIn(event: SecurityEventInput): Promise<void> {
  try {
    await securityLog.record(event);
  } catch (error) {
    console.error(`[sign-in] Could not record ${event.kind}:`, error);
  }
}
