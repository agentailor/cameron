import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ getById: vi.fn(), setModel: vi.fn(), check: vi.fn() }));
vi.mock("@/lib/auth/requireOwner", () => ({ requireOwner: async () => ({ ok: true }) }));
vi.mock("@/lib/repositories/threadRepository", () => ({
  getById: h.getById,
  setModel: h.setModel,
}));
vi.mock("@/lib/agent/modelSettings", () => ({
  ModelSettingsError: class extends Error {
    constructor(_field: string, message: string) {
      super(message);
    }
  },
  checkChatModel: h.check,
}));

const { DELETE, GET, PUT } = await import("./route");
const { ModelSettingsError } = await import("@/lib/agent/modelSettings");

const context = { params: Promise.resolve({ id: "t" }) };
const put = (body: unknown) =>
  PUT(new Request("http://x", { method: "PUT", body: JSON.stringify(body) }), context);
const MODEL = { provider: "google", model: "m" };

beforeEach(() => {
  h.getById.mockReset();
  h.setModel.mockReset().mockResolvedValue(true);
  h.check.mockReset().mockImplementation(async (m) => m);
});

describe("a chat's model", () => {
  it("is saved, read and cleared", async () => {
    expect(await (await put(MODEL)).json()).toEqual({ model: MODEL });
    expect(h.setModel).toHaveBeenLastCalledWith("t", MODEL);
    h.getById.mockResolvedValue({ kind: "chat", model: MODEL });
    expect(await (await GET(new Request("http://x"), context)).json()).toEqual({ model: MODEL });
    await DELETE(new Request("http://x"), context);
    expect(h.setModel).toHaveBeenLastCalledWith("t", null);
  });

  it("saves nothing when the model can't be used", async () => {
    h.check.mockRejectedValue(new ModelSettingsError("provider", "no endpoint"));
    const refused = await put(MODEL);
    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual({ error: "no endpoint" });
    expect((await put({ provider: "google" })).status).toBe(400);
    expect(h.setModel).not.toHaveBeenCalled();
  });

  it("isn't offered for a run's thread", async () => {
    h.getById.mockResolvedValue({ kind: "task", model: null });
    expect((await GET(new Request("http://x"), context)).status).toBe(404);
    h.setModel.mockResolvedValue(false);
    expect((await put(MODEL)).status).toBe(404);
  });
});
