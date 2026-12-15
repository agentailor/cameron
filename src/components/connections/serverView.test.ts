import { describe, expect, it } from "vitest";
import type { MCPServerView } from "@/services/mcpService";
import { aboutOf, addressOf, displayNameOf, needsOwner, stateLabel, stateOf } from "./serverView";

const http = {
  type: "http",
  name: "files",
  serverTitle: null,
  url: "https://mcp.example.com/v1",
  command: null,
  args: null,
  enabled: true,
  oauthStatus: null,
  description: null,
  serverDescription: null,
} as unknown as MCPServerView;

describe("server view", () => {
  it("names a server by its own title, else its configured name", () => {
    expect(displayNameOf(http)).toBe("files");
    expect(displayNameOf({ ...http, serverTitle: "Example Files" })).toBe("Example Files");
  });

  it("shows the host of an http server and the command of a stdio one", () => {
    expect(addressOf(http)).toBe("mcp.example.com");
    expect(
      addressOf({ ...http, type: "stdio", command: "npx", args: ["ledger-mcp", "./books"] }),
    ).toBe("npx ledger-mcp ./books");
  });

  it("prefers the server's own description over the owner's", () => {
    expect(aboutOf({ description: "Mine", serverDescription: "Theirs" })).toBe("Theirs");
    expect(aboutOf({ description: "Mine", serverDescription: null })).toBe("Mine");
    expect(aboutOf({ description: "", serverDescription: null })).toBeNull();
  });

  it("says what a server needs, most blocking first", () => {
    expect(stateOf({ ...http, type: "stdio" }, false)).toBe("blocked");
    expect(stateOf({ ...http, enabled: false, oauthStatus: "EXPIRED" }, true)).toBe("off");
    expect(stateOf({ ...http, oauthStatus: "EXPIRED" }, true)).toBe("sign_in_expired");
    expect(stateOf({ ...http, oauthStatus: "REQUIRED" }, true)).toBe("needs_sign_in");
    expect(stateOf({ ...http, oauthStatus: "UNKNOWN" }, true)).toBe("needs_sign_in");
    expect(stateOf({ ...http, oauthStatus: "CONNECTED" }, true)).toBe("ready");
    expect(stateOf(http, true)).toBe("ready");
  });

  it("only a sign-in waits on the owner", () => {
    expect(needsOwner("needs_sign_in")).toBe(true);
    expect(needsOwner("sign_in_expired")).toBe(true);
    for (const s of ["ready", "off", "blocked"] as const) expect(needsOwner(s)).toBe(false);
  });

  it("labels states in plain words", () => {
    expect(stateLabel("ready", { ...http, oauthStatus: "CONNECTED" })).toBe("Signed in");
    expect(stateLabel("ready", http)).toBe("Ready");
    expect(stateLabel("needs_sign_in", { ...http, oauthStatus: "UNKNOWN" })).toBe(
      "Sign-in not checked",
    );
  });
});
