import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OwnerSession } from "@/types/ownerSession";

const h = vi.hoisted(() => ({
  owner: true,
  local: false,
  findById: vi.fn(),
  revoke: vi.fn(),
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
vi.mock("@/lib/repositories/sessionRepository", () => ({
  findById: h.findById,
  revoke: h.revoke,
}));
vi.mock("@/lib/auth/config", () => ({
  readSignInConfig: () => ({ owners: ["o@example.com", "second@example.com"] }),
  trustsProxy: () => false,
}));
vi.mock("@/lib/auth/signInLog", () => ({ logSignIn: h.log }));

const { DELETE } = await import("./route");

const now = Date.now();
const session = (over: Partial<OwnerSession> = {}): OwnerSession => ({
  id: "other",
  ownerEmail: "o@example.com",
  createdAt: new Date(now - 3_600_000),
  lastSeenAt: new Date(now - 60_000),
  expiresAt: new Date(now + 86_400_000),
  revokedAt: null,
  ip: null,
  userAgent: null,
  ...over,
});

const del = (id: string) =>
  DELETE(new Request(`http://x/api/auth/sessions/${id}`, { method: "DELETE" }), {
    params: Promise.resolve({ id }),
  });

beforeEach(() => {
  h.owner = true;
  h.local = false;
  h.findById.mockReset().mockResolvedValue(session());
  h.revoke.mockReset().mockResolvedValue(true);
  h.log.mockReset();
});

describe("DELETE /api/auth/sessions/[id]", () => {
  it("is refused without the owner", async () => {
    h.owner = false;
    expect((await del("other")).status).toBe(401);
    expect(h.revoke).not.toHaveBeenCalled();
  });

  it("is refused when sign-in isn't configured", async () => {
    h.local = true;
    expect((await del("other")).status).toBe(409);
    expect(h.revoke).not.toHaveBeenCalled();
  });

  it("refuses the current session", async () => {
    const res = await del("current");
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: "current_session" });
    expect(h.revoke).not.toHaveBeenCalled();
    expect(h.log).not.toHaveBeenCalled();
  });

  it("refuses an unknown id", async () => {
    h.findById.mockResolvedValue(null);
    expect((await del("nope")).status).toBe(404);
    expect(h.revoke).not.toHaveBeenCalled();
  });

  it("refuses a session whose address isn't listed", async () => {
    h.findById.mockResolvedValue(session({ ownerEmail: "someone@example.com" }));
    expect((await del("other")).status).toBe(404);
    expect(h.revoke).not.toHaveBeenCalled();
  });

  it("ends a session of another listed address", async () => {
    h.findById.mockResolvedValue(session({ ownerEmail: "Second@Example.com" }));
    expect((await del("other")).status).toBe(200);
    expect(h.revoke).toHaveBeenCalledWith("other", expect.any(Date));
  });

  it.each([
    ["revoked", { revokedAt: new Date(now - 1000) }],
    ["expired", { expiresAt: new Date(now - 1000) }],
    ["idle", { lastSeenAt: new Date(now - 8 * 86_400_000) }],
  ])("refuses a session that is already %s", async (_name, over) => {
    h.findById.mockResolvedValue(session(over));
    expect((await del("other")).status).toBe(404);
    expect(h.revoke).not.toHaveBeenCalled();
  });

  it("ends the session and records it", async () => {
    const res = await del("other");
    expect(res.status).toBe(200);
    expect(h.revoke).toHaveBeenCalledWith("other", expect.any(Date));
    expect(h.log).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "session_revoked",
        detail: { revokedSessionId: "other" },
        sessionId: "current",
      }),
    );
  });
});
