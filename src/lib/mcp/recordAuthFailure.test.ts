import { beforeEach, describe, expect, it, vi } from "vitest";
import { MCPServerType, type MCPServer } from "@/types/mcp";

const setOAuthStatus = vi.fn(async () => {});
vi.mock("@/lib/repositories/mcpServerRepository", () => ({ setOAuthStatus }));
vi.mock("@/lib/mcp/clientSource", () => ({}));
vi.mock("@langchain/mcp-adapters", () => ({ MultiServerMCPClient: class {} }));

const { recordAuthFailure } = await import("./connector");

const server = (oauthStatus: string | null) =>
  ({ id: "s1", type: MCPServerType.http, oauthStatus }) as unknown as MCPServer;

describe("recordAuthFailure", () => {
  beforeEach(() => setOAuthStatus.mockClear());

  it("moves a connected server to EXPIRED, so Connections offers Connect again", async () => {
    await recordAuthFailure(server("CONNECTED"));
    expect(setOAuthStatus).toHaveBeenCalledWith("s1", "EXPIRED");
  });

  it("marks a server that was never signed in REQUIRED", async () => {
    await recordAuthFailure(server("NOT_REQUIRED"));
    expect(setOAuthStatus).toHaveBeenCalledWith("s1", "REQUIRED");
  });
});
