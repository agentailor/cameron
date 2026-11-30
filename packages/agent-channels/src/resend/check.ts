import { createResendClient, ResendError, type ClientOptions, type ResendClient } from "./client";
import type { ResendAgent, ResendInbox } from "./types";

export type InboxProblem =
  /** The key is wrong or revoked. */
  | "invalid_api_key"
  /** A sending-only key: it can't read inboxes. */
  | "restricted_api_key"
  | "inbox_not_found"
  /** The inbox's built-in agent has actions on; the adapter won't poll. */
  | "inbox_agent_enabled"
  | "unreachable"
  | "other";

export type InboxCheck =
  | { ok: true; inbox: { id: string; emailAddress: string; fromName: string | null } }
  | { ok: false; problem: InboxProblem; message: string };

/** Everything the adapter needs before it can poll: the key reads the inbox, its agent is off. */
export async function checkResendInbox(
  opts: ClientOptions & { inbox: string; client?: ResendClient },
): Promise<InboxCheck> {
  const client = opts.client ?? createResendClient(opts);
  const inbox = encodeURIComponent(opts.inbox);
  try {
    const box = await client.request<ResendInbox>(`/inboxes/${inbox}`);
    const agent = await client.request<ResendAgent>(`/inboxes/${inbox}/agent`);
    if (agent.actions && agent.actions.length > 0) {
      return {
        ok: false,
        problem: "inbox_agent_enabled",
        message:
          `The inbox's built-in Resend agent has actions on (${agent.actions.join(", ")}). ` +
          "Turn them all off in Resend: it can archive, forward or delete mail first.",
      };
    }
    return {
      ok: true,
      inbox: { id: box.id, emailAddress: box.email_address, fromName: box.from_name },
    };
  } catch (error) {
    return { ok: false, ...describe(error) };
  }
}

function describe(error: unknown): { problem: InboxProblem; message: string } {
  if (!(error instanceof ResendError)) {
    return { problem: "other", message: error instanceof Error ? error.message : String(error) };
  }
  if (error.code === "network_error") return { problem: "unreachable", message: error.message };
  if (error.code === "restricted_api_key") {
    return {
      problem: "restricted_api_key",
      message: "This API key can only send. Create a key with full access so inboxes can be read.",
    };
  }
  if (
    error.status === 401 ||
    error.code === "missing_api_key" ||
    /api key is invalid/i.test(error.message)
  ) {
    return { problem: "invalid_api_key", message: "Resend refused the API key." };
  }
  if (error.status === 404) {
    return {
      problem: "inbox_not_found",
      message: "No inbox with that address in this Resend account.",
    };
  }
  return { problem: "other", message: error.message };
}
