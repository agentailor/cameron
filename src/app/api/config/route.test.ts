import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  owner: true,
  set: vi.fn(async (key: string, value: string) => ({ key, value, updatedAt: new Date() })),
  list: vi.fn(async () => [] as { key: string; value: string }[]),
}));

vi.mock("@/lib/auth/requireOwner", () => ({
  requireOwner: async () =>
    h.owner
      ? { ok: true, owner: { email: "o@example.com", sessionId: "s", local: false } }
      : { ok: false, response: Response.json({ error: "unauthorized" }, { status: 401 }) },
}));
vi.mock("@/lib/repositories/configRepository", () => ({ set: h.set, list: h.list }));

const { GET, PUT } = await import("./route");

const put = (body: unknown) =>
  PUT(new Request("http://x/api/config", { method: "PUT", body: JSON.stringify(body) }));

beforeEach(() => {
  h.owner = true;
  h.set.mockClear();
  h.list.mockClear();
});

describe("PUT /api/config", () => {
  it("is refused without the owner, writing nothing", async () => {
    h.owner = false;
    const res = await put({ key: "currency", value: "EUR" });
    expect(res.status).toBe(401);
    expect(h.set).not.toHaveBeenCalled();
  });

  it("refuses a key outside the catalog", async () => {
    const res = await put({ key: "model", value: "x" });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ ok: false, error: "unknown_key" });
    expect(h.set).not.toHaveBeenCalled();
  });

  it("refuses an invalid value, the same way set_config does", async () => {
    for (const [key, value] of [
      ["timezone", "CET"],
      ["timezone", "+01:00"],
      ["currency", "€"],
    ]) {
      const res = await put({ key, value });
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ ok: false, error: "invalid_value" });
    }
    expect(h.set).not.toHaveBeenCalled();
  });

  it("stores the normalized value", async () => {
    const res = await put({ key: "currency", value: " eur " });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, key: "currency", value: "EUR" });
    expect(h.set).toHaveBeenCalledWith("currency", "EUR");
  });

  it("refuses a body without a key and value", async () => {
    expect((await put({ key: "currency" })).status).toBe(400);
    expect(h.set).not.toHaveBeenCalled();
  });
});

describe("GET /api/config", () => {
  it("is refused without the owner", async () => {
    h.owner = false;
    expect((await GET()).status).toBe(401);
  });

  it("says which settings the owner set and which are fallbacks", async () => {
    h.list.mockResolvedValueOnce([{ key: "currency", value: "EUR" }]);
    const body = await (await GET()).json();
    const by = Object.fromEntries(body.settings.map((s: { key: string }) => [s.key, s]));
    expect(by.currency).toMatchObject({ value: "EUR", isSet: true });
    expect(by.timezone).toMatchObject({ isSet: false });
  });
});
