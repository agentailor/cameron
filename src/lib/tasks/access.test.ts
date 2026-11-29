import { describe, expect, it } from "vitest";
import { mergeAccess, missingAccessFor, recheck, type AccessServer } from "./access";
import { describeAll } from "./missingAccess";

const server = (name: string, over: Partial<AccessServer> = {}): AccessServer => ({
  id: `id-${name}`,
  name,
  enabled: true,
  needsAuth: false,
  ...over,
});

describe("missingAccessFor", () => {
  it("needs nothing for a task using Cameron's own tools only", () => {
    expect(
      missingAccessFor({
        tools: ["log_expense", "query_transactions", "load_tools"],
        grants: [{ tool: "log_expense", serverId: null }],
        servers: [],
      }),
    ).toEqual([]);
  });

  it("finds a declared tool's server by prefix, the longest name winning", () => {
    const servers = [server("mail", { needsAuth: true }), server("mail_eu", { enabled: false })];
    expect(missingAccessFor({ tools: ["mail_eu_search"], grants: [], servers })).toEqual([
      { server: "mail_eu", serverId: "id-mail_eu", problem: "off" },
    ]);
    expect(missingAccessFor({ tools: ["mail_search"], grants: [], servers })).toEqual([
      { server: "mail", serverId: "id-mail", problem: "sign_in" },
    ]);
  });

  it("names the tool when no server provides it", () => {
    expect(missingAccessFor({ tools: ["mail_search"], grants: [], servers: [] })).toEqual([
      { server: null, serverId: null, problem: "missing", tool: "mail_search" },
    ]);
  });

  it("follows a grant by its server's id, whatever the server is called now", () => {
    const renamed = server("mailbox", { id: "id-mail", needsAuth: true });
    expect(
      missingAccessFor({
        tools: [],
        grants: [{ tool: "mail_search", serverId: "id-mail" }],
        servers: [renamed],
      }),
    ).toEqual([{ server: "mailbox", serverId: "id-mail", problem: "sign_in" }]);
  });

  it("lists each server once, and leaves out usable ones", () => {
    const servers = [server("mail", { needsAuth: true }), server("notes")];
    expect(
      missingAccessFor({
        tools: ["mail_search", "mail_read", "notes_search"],
        grants: [{ tool: "mail_read", serverId: "id-mail" }],
        servers,
      }),
    ).toEqual([{ server: "mail", serverId: "id-mail", problem: "sign_in" }]);
  });
});

describe("recheck", () => {
  const recorded = [
    { server: "mail", serverId: "id-mail", problem: "sign_in" as const },
    { server: "notes", serverId: "id-notes", problem: "off" as const },
  ];

  it("drops what is usable now and updates what changed", () => {
    const servers = [server("mail"), server("notes", { needsAuth: true })];
    expect(recheck(recorded, servers)).toEqual([
      { server: "notes", serverId: "id-notes", problem: "sign_in" },
    ]);
  });

  it("finds a server added back under the same name", () => {
    expect(recheck([recorded[0]], [server("mail", { id: "new" })])).toEqual([]);
  });

  it("reports a server that is gone as missing", () => {
    expect(recheck([recorded[0]], [])).toEqual([
      { server: "mail", serverId: null, problem: "missing" },
    ]);
    expect(describeAll(recheck(recorded, []))).toBe("mail isn't connected; notes isn't connected");
  });
});

describe("mergeAccess", () => {
  it("keeps one entry per server, the first list winning", () => {
    const a = { server: "mail", serverId: "id-mail", problem: "off" as const };
    const b = { server: "mail", serverId: "id-mail", problem: "sign_in" as const };
    expect(mergeAccess([a], [b])).toEqual([a]);
  });
});
