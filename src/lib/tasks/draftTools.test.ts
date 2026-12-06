import { describe, expect, it } from "vitest";
import { checkDraftTools, draftServersOf, needsOf, nextRuns, type DraftServer } from "./draftTools";

const gmail: DraftServer = {
  name: "gmail",
  enabled: true,
  signedIn: true,
  tools: ["gmail_search_threads", "gmail_get_message"],
};

describe("checkDraftTools", () => {
  it("knows built-in tools and whether they pause, and server tools from the catalog", () => {
    const result = checkDraftTools(["log_expense", "run_sql", "gmail_search_threads"], [gmail]);
    expect(result.tools).toEqual([
      { name: "log_expense", source: "built-in", pauses: true },
      { name: "run_sql", source: "built-in", pauses: false },
      { name: "gmail_search_threads", source: "gmail", pauses: true },
    ]);
    expect(result.problems).toEqual([]);
    // Only what pauses and can be granted is suggested.
    expect(result.suggestedGrants).toEqual(["log_expense", "gmail_search_threads"]);
  });

  it("refuses an unknown name, an off server and a signed-out one", () => {
    const result = checkDraftTools(
      ["gmail_send_everything", "drive_list_files", "notes_search_notes"],
      [
        gmail,
        { name: "drive", enabled: true, signedIn: false, tools: [] },
        { name: "notes", enabled: false, signedIn: true, tools: ["notes_search_notes"] },
      ],
    );
    expect(result.problems.map((p) => p.message)).toEqual([
      expect.stringMatching(/isn't a tool/),
      expect.stringMatching(/drive signed in/),
      expect.stringMatching(/notes, which is turned off/),
    ]);
  });

  it("never suggests granting what can't be granted", () => {
    expect(checkDraftTools(["delete_transaction", "create_task"], []).suggestedGrants).toEqual([]);
  });
});

describe("nextRuns", () => {
  it("gives the next runs in plain words in the zone", () => {
    const now = new Date("2026-12-02T10:00:00Z");
    expect(nextRuns("0 9 1 * *", "Europe/Paris", now)).toEqual([
      "Friday 1 January 2027, 09:00",
      "Monday 1 February 2027, 09:00",
      "Monday 1 March 2027, 09:00",
    ]);
  });
});

describe("draftServersOf", () => {
  it("names each server's tools with their prefix and reads sign-in from authRequired", () => {
    const servers = draftServersOf([
      { name: "bank", authRequired: false, catalog: { tools: [{ name: "get_balance" }] } },
      { name: "drive", authRequired: true, catalog: null },
    ]);
    expect(servers).toEqual([
      { name: "bank", enabled: true, signedIn: true, tools: ["bank_get_balance"] },
      { name: "drive", enabled: true, signedIn: false, tools: [] },
    ]);
    expect(checkDraftTools(["drive_list_files"], servers).problems[0].message).toContain(
      "signed in",
    );
  });
});

describe("needsOf", () => {
  it("words what a task still needs, once per cause", () => {
    const off = { ...gmail, enabled: false };
    const signedOut = { name: "drive", enabled: true, signedIn: false, tools: ["drive_list"] };
    const { problems } = checkDraftTools(
      ["gmail_get_message", "gmail_search_threads", "drive_list", "nope_tool", "log_expense"],
      [off, signedOut],
    );
    expect(needsOf(problems)).toEqual([
      "gmail turned on",
      "drive signed in",
      "a connected server with nope_tool",
    ]);
  });

  it("is empty when every tool is available", () => {
    expect(
      needsOf(checkDraftTools(["log_expense", "gmail_get_message"], [gmail]).problems),
    ).toEqual([]);
  });
});
