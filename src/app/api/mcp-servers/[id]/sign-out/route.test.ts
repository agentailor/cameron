import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MCPServer } from "@/types/mcp";

const h = vi.hoisted(() => ({
  owner: true,
  rows: new Map<string, Record<string, unknown>>(),
  clear: vi.fn(),
  invalidate: vi.fn(),
}));

vi.mock("@/lib/auth/requireOwner", () => ({
  requireOwner: async () =>
    h.owner
      ? { ok: true, owner: { email: null, sessionId: null, local: true } }
      : { ok: false, response: Response.json({ error: "unauthorized" }, { status: 401 }) },
}));
vi.mock("@/lib/repositories/mcpServerRepository", () => ({
  getById: async (id: string) => h.rows.get(id) ?? null,
  clearOAuthCredentials: h.clear,
}));
vi.mock("@/lib/repositories/mcpServerIdentityRepository", () => ({ get: async () => null }));
vi.mock("@/lib/mcp/pool", () => ({ mcpPool: { invalidate: h.invalidate } }));

const { POST } = await import("./route");
const post = (id: string) =>
  POST(new Request(`http://x/api/mcp-servers/${id}/sign-out`, { method: "POST" }), {
    params: Promise.resolve({ id }),
  });

const remote = {
  id: "s1",
  name: "files",
  type: "http",
  url: "https://mcp.example.com",
  enabled: true,
  oauthStatus: "CONNECTED",
  authTokens: { access_token: "secret" },
} as unknown as MCPServer;

beforeEach(() => {
  h.owner = true;
  h.rows = new Map([["s1", { ...remote }]]);
  h.clear.mockReset().mockImplementation(async (id: string) => {
    const row = h.rows.get(id)!;
    h.rows.set(id, { ...row, authTokens: null, oauthStatus: "REQUIRED" });
  });
  h.invalidate.mockReset();
});

describe("POST /api/mcp-servers/{id}/sign-out", () => {
  it("is refused without the owner", async () => {
    h.owner = false;
    expect((await post("s1")).status).toBe(401);
    expect(h.clear).not.toHaveBeenCalled();
  });

  it("deletes the sign-in, closes the pooled connection and returns the server", async () => {
    const response = await post("s1");
    expect(response.status).toBe(200);
    expect(h.clear).toHaveBeenCalledWith("s1", "signin");
    expect(h.invalidate).toHaveBeenCalledWith("s1");
    const body = await response.json();
    expect(body.oauthStatus).toBe("REQUIRED");
    expect(JSON.stringify(body)).not.toContain("secret");
  });

  it("answers 404 for an unknown server and 400 for a stdio one", async () => {
    expect((await post("nope")).status).toBe(404);
    h.rows.set("s2", { ...remote, id: "s2", type: "stdio", url: null, command: "npx" });
    expect((await post("s2")).status).toBe(400);
    expect(h.clear).not.toHaveBeenCalled();
  });
});
