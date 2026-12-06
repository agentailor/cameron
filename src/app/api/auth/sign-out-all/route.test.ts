import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  owner: true,
  local: false,
  revokeAllActive: vi.fn(),
  log: vi.fn(),
}));

vi.mock("@/lib/auth/requireOwner", () => ({
  requireOwner: async () =>
    h.owner
      ? {
          ok: true,
          owner: h.local
            ? { email: null, sessionId: null, local: true }
            : { email: "o@example.com", sessionId: "current", local: false },
        }
      : { ok: false, response: Response.json({ error: "unauthorized" }, { status: 401 }) },
}));
vi.mock("@/lib/repositories/sessionRepository", () => ({ revokeAllActive: h.revokeAllActive }));
vi.mock("@/lib/auth/config", () => ({
  readSignInConfig: () => ({ owners: ["o@example.com", "second@example.com"] }),
  trustsProxy: () => false,
}));
vi.mock("@/lib/auth/signInLog", () => ({ logSignIn: h.log }));
vi.mock("@/lib/config/app-url", () => ({ getAppUrl: () => "http://localhost:3100" }));

const { POST } = await import("./route");
const post = () => POST(new Request("http://x/api/auth/sign-out-all", { method: "POST" }));

beforeEach(() => {
  h.owner = true;
  h.local = false;
  h.revokeAllActive.mockReset().mockResolvedValue(3);
  h.log.mockReset();
});

describe("POST /api/auth/sign-out-all", () => {
  it("is refused without the owner", async () => {
    h.owner = false;
    expect((await post()).status).toBe(401);
    expect(h.revokeAllActive).not.toHaveBeenCalled();
  });

  it("is refused when sign-in isn't configured", async () => {
    h.local = true;
    expect((await post()).status).toBe(409);
    expect(h.revokeAllActive).not.toHaveBeenCalled();
  });

  it("ends every session, records the count and clears the cookie", async () => {
    const res = await post();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, count: 3 });
    expect(h.revokeAllActive).toHaveBeenCalledWith(
      ["o@example.com", "second@example.com"],
      expect.any(Date),
    );
    expect(h.log).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "sessions_revoked_all",
        detail: { count: 3, keptCurrent: false },
        sessionId: "current",
      }),
    );
    const cookie = res.headers.get("set-cookie") ?? "";
    expect(cookie).toContain("cameron_session=;");
    expect(cookie).toMatch(/Max-Age=0/i);
  });
});
