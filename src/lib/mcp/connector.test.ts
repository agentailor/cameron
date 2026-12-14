import { afterEach, describe, expect, it, vi } from "vitest";
import { MCPServerType, type MCPServer } from "@/types/mcp";

const adapter = vi.hoisted(() => vi.fn());
vi.mock("@langchain/mcp-adapters", () => ({ MCPAdapter: adapter }));
vi.mock("@/lib/mcp/oauth-provider", () => ({ ServerOAuthProvider: class {} }));
vi.mock("@/lib/repositories/mcpServerRepository", () => ({ setOAuthStatus: vi.fn() }));
vi.mock("@/lib/mcp/recordIdentity", () => ({ recordServerIdentity: vi.fn() }));

import { ConnectError, openSession } from "./connector";

const stdio = {
  id: "s1",
  name: "files",
  type: MCPServerType.stdio,
  enabled: true,
  command: "npx",
  args: ["some-server"],
  env: null,
} as unknown as MCPServer;

afterEach(() => vi.unstubAllEnvs());

describe("openSession on a hosted install", () => {
  it("refuses to start a stdio server unless allowed, before any process", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const refused = openSession(stdio);
    await expect(refused).rejects.toBeInstanceOf(ConnectError);
    await expect(refused).rejects.toMatchObject({ code: "stdio_disabled" });
    expect(adapter).not.toHaveBeenCalled();
  });

  it("starts it with CAMERON_ALLOW_STDIO=true", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("CAMERON_ALLOW_STDIO", "true");
    adapter.mockImplementation(function () {
      return { listTools: async () => [], getClient: async () => null, close: async () => {} };
    });
    // Past the refusal: it reaches the adapter (which here never connects).
    await expect(openSession(stdio)).rejects.toMatchObject({ code: "connect_failed" });
    expect(adapter).toHaveBeenCalledOnce();
  });
});
