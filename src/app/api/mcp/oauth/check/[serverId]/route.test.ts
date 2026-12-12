import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";

const h = vi.hoisted(() => ({
  server: {} as Record<string, unknown>,
  statuses: [] as string[],
  auth: vi.fn(),
}));

vi.mock("@/lib/auth/requireOwner", () => ({ requireOwner: async () => ({ ok: true }) }));
vi.mock("@/lib/repositories/mcpServerRepository", () => ({
  getHttpById: async () => h.server,
  setOAuthStatus: async (_id: string, status: string) => void h.statuses.push(status),
  markConnected: async () => void h.statuses.push("CONNECTED"),
}));
vi.mock("@/lib/mcp/oauth-provider", () => ({
  ServerOAuthProvider: class {
    pendingAuthorizationUrl = new URL("https://auth.example/authorize");
  },
}));
vi.mock("@modelcontextprotocol/client", () => ({ auth: h.auth }));

const { GET } = await import("./route");

const connect = async (oauthStatus: string | null, over: Record<string, unknown> = {}) => {
  h.server = { id: "s1", name: "notes", url: "https://mcp.example/mcp", oauthStatus, ...over };
  const response = await GET({} as NextRequest, { params: Promise.resolve({ serverId: "s1" }) });
  return response.json();
};

/** What the server answers to the probe's plain GET. */
const probeAnswers = (status: number) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(null, { status })),
  );

beforeEach(() => {
  h.statuses = [];
  h.auth.mockReset().mockResolvedValue("REDIRECT");
  probeAnswers(405);
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("Connect on a server whose probe finds no sign-in", () => {
  it.each(["REQUIRED", "EXPIRED"])("starts the sign-in when a call recorded %s", async (status) => {
    const result = await connect(status);
    expect(result.authorizationUrl).toBe("https://auth.example/authorize");
    expect(h.statuses).toEqual(["REQUIRED"]);
  });

  it("resets the status and says why when sign-in can't start", async () => {
    h.auth.mockRejectedValue(new Error("no dynamic client registration"));
    const result = await connect("REQUIRED");
    expect(result).toMatchObject({ requiresAuth: false, oauthStatus: "NOT_REQUIRED" });
    expect(result.error).toContain("no dynamic client registration");
    expect(h.statuses.at(-1)).toBe("NOT_REQUIRED");
  });

  it("doesn't try a sign-in nothing asked for", async () => {
    expect(await connect("UNKNOWN")).toMatchObject({ oauthStatus: "NOT_REQUIRED" });
    expect(h.auth).not.toHaveBeenCalled();
  });
});

describe("Connect keeps REQUIRED when sign-in fails", () => {
  beforeEach(() => void h.auth.mockRejectedValue(new Error("metadata unavailable")));

  it("if the server asks for it", async () => {
    probeAnswers(401);
    expect(await connect("REQUIRED")).toMatchObject({ oauthStatus: "REQUIRED" });
  });

  it("if the server couldn't be reached", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("ECONNREFUSED")));
    expect(await connect("REQUIRED")).toMatchObject({ oauthStatus: "REQUIRED" });
  });

  it("if the owner set up an OAuth client", async () => {
    const result = await connect("REQUIRED", { oauthClient: { clientId: "c" } });
    expect(result).toMatchObject({ oauthStatus: "REQUIRED", error: "metadata unavailable" });
  });
});
