import { beforeEach, describe, expect, it, vi } from "vitest";

const repo = vi.hoisted(() => {
  let stored: { tool: string; serverId: string | null }[] = [];
  return {
    listGrants: vi.fn(async () => stored),
    listTools: vi.fn(async () => stored.map((g) => g.tool)),
    replaceGrants: vi.fn(async (_scope, grants: { tool: string; serverId: string | null }[]) => {
      stored = grants;
    }),
    addGrants: vi.fn(async (_scope, grants: { tool: string; serverId: string | null }[]) => {
      stored = [...stored, ...grants];
    }),
    set: (grants: { tool: string; serverId: string | null }[]) => (stored = grants),
  };
});
vi.mock("@/lib/repositories/toolGrantRepository", () => repo);
vi.mock("@/lib/tasks/toolInfo", () => ({
  listServerTools: vi.fn(async () => [
    {
      server: "bank",
      serverId: "srv-1",
      tools: [{ tool: "bank_list_accounts", name: "list_accounts", readOnly: true }],
    },
  ]),
}));

import {
  CHAT_SCOPE,
  addChatGrants,
  alwaysAllowChatRefusal,
  chatGrantedTools,
  saveChatGrants,
} from "./chatGrants";

beforeEach(() => {
  repo.set([]);
  vi.clearAllMocks();
});

describe("chat grants", () => {
  it("is one scope for every chat", () => {
    expect(CHAT_SCOPE).toEqual({ kind: "chat", id: "chat" });
  });

  it("saves built-in writes and connected tools, with the server's id", async () => {
    const result = await saveChatGrants(["log_expense", "bank_list_accounts"]);

    expect(result.ok).toBe(true);
    expect(repo.replaceGrants).toHaveBeenCalledWith(CHAT_SCOPE, [
      { tool: "log_expense", serverId: null },
      { tool: "bank_list_accounts", serverId: "srv-1" },
    ]);
  });

  it.each(["delete_transaction", "create_task", "update_task", "query_transactions", "nope_x"])(
    "refuses %s and saves nothing",
    async (tool) => {
      expect(await saveChatGrants(["log_expense", tool])).toMatchObject({ ok: false });
      expect(repo.replaceGrants).not.toHaveBeenCalled();
    },
  );

  it("only names stored grants that are still grantable to the agent", async () => {
    repo.set([
      { tool: "log_expense", serverId: null },
      { tool: "delete_transaction", serverId: null },
    ]);
    expect(await chatGrantedTools()).toEqual(["log_expense"]);
  });

  it("adds always-allowed tools beside the stored ones, all or none", async () => {
    repo.set([{ tool: "set_config", serverId: null }]);

    expect(await addChatGrants(["log_expense", "delete_transaction"])).toMatchObject({
      ok: false,
    });
    expect(repo.addGrants).not.toHaveBeenCalled();

    expect(await addChatGrants(["log_expense"])).toMatchObject({ ok: true });
    expect(repo.addGrants).toHaveBeenCalledWith(CHAT_SCOPE, [
      { tool: "log_expense", serverId: null },
    ]);
  });

  it("refuses an always-allow for a tool that wasn't an approved call of this pause", () => {
    expect(alwaysAllowChatRefusal(["log_expense"], ["log_expense", "set_config"])).toBeNull();
    expect(alwaysAllowChatRefusal([], [])).toBeNull();
    expect(alwaysAllowChatRefusal(["set_config"], ["log_expense"])).toMatch(/approved call/);
  });
});
