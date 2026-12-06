import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ owner: true, list: vi.fn() }));

vi.mock("@/lib/auth/requireOwner", () => ({
  requireOwner: async () =>
    h.owner
      ? { ok: true, owner: { email: "o@example.com", sessionId: "s", local: false } }
      : { ok: false, response: Response.json({ error: "unauthorized" }, { status: 401 }) },
}));
vi.mock("@/lib/repositories/securityEventRepository", () => ({ list: h.list }));

const { GET } = await import("./route");
const get = (query = "") => GET(new Request(`http://x/api/security/events${query}`));

beforeEach(() => {
  h.owner = true;
  h.list.mockReset().mockResolvedValue({
    rows: [
      {
        id: "e1",
        occurredAt: new Date("2026-12-03T20:00:00.000Z"),
        kind: "sign_in",
        sessionId: null,
        ip: null,
        userAgent: null,
        detail: {},
      },
    ],
    nextCursor: { occurredAt: "2026-12-03T20:00:00.000Z", id: "e1" },
  });
});

describe("GET /api/security/events", () => {
  it("is refused without the owner", async () => {
    h.owner = false;
    expect((await get()).status).toBe(401);
    expect(h.list).not.toHaveBeenCalled();
  });

  it("returns rows in words, and the cursor", async () => {
    const body = await (await get()).json();
    expect(body.rows[0]).toMatchObject({ id: "e1", text: "Signed in", tone: "normal", from: "—" });
    expect(body.nextCursor).toEqual({ occurredAt: "2026-12-03T20:00:00.000Z", id: "e1" });
  });

  it("passes the cursor to the repository", async () => {
    await get("?cursorOccurredAt=2026-12-01T10:00:00.000Z&cursorId=abc");
    expect(h.list).toHaveBeenCalledWith(
      expect.objectContaining({ cursor: { occurredAt: "2026-12-01T10:00:00.000Z", id: "abc" } }),
    );
  });

  it("refuses a bad query", async () => {
    expect((await get("?limit=0")).status).toBe(400);
  });
});
