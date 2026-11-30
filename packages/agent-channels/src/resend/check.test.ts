import { describe, expect, it } from "vitest";
import { checkResendInbox } from "./check";
import { ResendError, type ResendClient } from "./client";

function client(routes: Record<string, unknown>): ResendClient {
  return {
    async request<T>(path: string) {
      const value = routes[path];
      if (value instanceof Error) throw value;
      if (value === undefined) throw new ResendError("not_found", "Not found", 404);
      return value as T;
    },
    async download() {
      return new Uint8Array();
    },
  };
}

const INBOX = { id: "inbox-1", email_address: "cameron@example.com", from_name: "Cameron" };
const check = (routes: Record<string, unknown>) =>
  checkResendInbox({ apiKey: "k", inbox: "cameron@example.com", client: client(routes) });

describe("checkResendInbox", () => {
  it("passes for a readable inbox whose built-in agent is off", async () => {
    expect(
      await check({
        "/inboxes/cameron%40example.com": INBOX,
        "/inboxes/cameron%40example.com/agent": { actions: [] },
      }),
    ).toEqual({
      ok: true,
      inbox: { id: "inbox-1", emailAddress: "cameron@example.com", fromName: "Cameron" },
    });
  });

  it("fails while the built-in agent has any action on", async () => {
    expect(
      await check({
        "/inboxes/cameron%40example.com": INBOX,
        "/inboxes/cameron%40example.com/agent": { actions: ["draft_reply"] },
      }),
    ).toMatchObject({ ok: false, problem: "inbox_agent_enabled" });
  });

  it.each([
    [new ResendError("validation_error", "API key is invalid", 400), "invalid_api_key"],
    [new ResendError("missing_api_key", "Missing API key", 401), "invalid_api_key"],
    [new ResendError("restricted_api_key", "only send", 401), "restricted_api_key"],
    [new ResendError("not_found", "Not found", 404), "inbox_not_found"],
    [new ResendError("network_error", "Couldn't reach Resend"), "unreachable"],
  ])("names the problem: %s", async (error, problem) => {
    expect(await check({ "/inboxes/cameron%40example.com": error })).toMatchObject({
      ok: false,
      problem,
    });
  });
});
