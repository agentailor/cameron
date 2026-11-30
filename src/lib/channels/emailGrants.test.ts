import { beforeEach, describe, expect, it, vi } from "vitest";

const repo = vi.hoisted(() => {
  let stored: string[] = [];
  return {
    listTools: vi.fn(async () => stored),
    replaceGrants: vi.fn(async (_scope, grants: { tool: string }[]) => {
      stored = grants.map((g) => g.tool);
    }),
    reset: () => (stored = []),
  };
});
vi.mock("@/lib/repositories/toolGrantRepository", () => repo);

import { EMAIL_SUGGESTED_GRANTS, readEmailGrants, saveEmailGrants } from "./emailGrants";

beforeEach(() => {
  repo.reset();
  vi.clearAllMocks();
});

describe("email grants", () => {
  it("lists Cameron's own writes, suggests the receipt pair, and no server tools", async () => {
    const view = await readEmailGrants();

    expect(view.servers).toEqual([]);
    expect(view.builtIn.filter((t) => t.suggested).map((t) => t.tool)).toEqual(
      expect.arrayContaining(EMAIL_SUGGESTED_GRANTS),
    );
    expect(view.builtIn.every((t) => !t.granted)).toBe(true);
  });

  it("saves built-in writes under the channel scope", async () => {
    const result = await saveEmailGrants(["log_from_document", "log_expense"]);

    expect(result.ok).toBe(true);
    expect(repo.replaceGrants).toHaveBeenCalledWith({ kind: "channel", id: "email" }, [
      { tool: "log_from_document", serverId: null },
      { tool: "log_expense", serverId: null },
    ]);
  });

  it.each(["delete_transaction", "gmail_send_email", "query_transactions"])(
    "refuses %s",
    async (tool) => {
      expect(await saveEmailGrants([tool])).toMatchObject({ ok: false });
      expect(repo.replaceGrants).not.toHaveBeenCalled();
    },
  );
});
