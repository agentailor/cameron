import { beforeEach, describe, expect, it, vi } from "vitest";
import { MCPServerType, type MCPServer } from "@/types/mcp";

const recordAuthFailure = vi.fn(async () => {});
vi.mock("@/lib/mcp/connector", () => ({
  ConnectError: class extends Error {},
  openSession: vi.fn(),
  recordAuthFailure,
}));
vi.mock("@/lib/mcp/catalog", () => ({ refreshCatalogFromManifest: vi.fn() }));

const { createErrorClassifier } = await import("./pool");

const server = (over: Partial<MCPServer>) =>
  ({ id: "s1", type: MCPServerType.http, ...over }) as MCPServer;
const unauthorized = Object.assign(new Error("Error POSTing to endpoint"), { status: 401 });

describe("createErrorClassifier", () => {
  beforeEach(() => recordAuthFailure.mockClear());

  it("maps a 401 from an HTTP server to auth_required and records it", async () => {
    const classify = createErrorClassifier([server({})]);
    expect(await classify("s1", unauthorized)).toBe("auth_required");
    expect(recordAuthFailure).toHaveBeenCalledOnce();
  });

  it("leaves a non-auth failure, a stdio server and an unknown server alone", async () => {
    const classify = createErrorClassifier([
      server({}),
      server({ id: "s2", type: MCPServerType.stdio }),
    ]);
    expect(await classify("s1", new Error("boom"))).toBeNull();
    expect(await classify("s2", unauthorized)).toBeNull();
    expect(await classify("nope", unauthorized)).toBeNull();
    expect(recordAuthFailure).not.toHaveBeenCalled();
  });
});
