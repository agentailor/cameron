import * as configRepo from "@/lib/repositories/configRepository";
import { isTimezone, serverTimezone } from "./catalog";

/**
 * The owner's zone: the `timezone` setting, else the server's. Used for schedules, task views and
 * the date the agent is given. SERVER ONLY (reads the database).
 */
export async function ownerTimezone(): Promise<{ timezone: string; isSet: boolean }> {
  const stored = (await configRepo.get("timezone"))?.value;
  // A stored value was validated on write; a bad one (edited by hand) falls back, never throws.
  if (stored && isTimezone(stored)) return { timezone: stored, isSet: true };
  return { timezone: serverTimezone(), isSet: false };
}
