import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  config: {} as Record<string, string>,
  thread: null as { model: unknown } | null,
}));
vi.mock("@/lib/repositories/configRepository", () => ({
  get: async (key: string) => (h.config[key] ? { key, value: h.config[key] } : null),
}));
vi.mock("@/lib/repositories/threadRepository", () => ({ getById: async () => h.thread }));

const { ModelSettingsError, checkChatModel, readThreadModelSettings } =
  await import("./modelSettings");

const ENDPOINT = "https://models.example/v1";

beforeEach(() => {
  h.config = { model_provider: "anthropic", model_name: "default-model" };
  h.thread = { model: null };
});

describe("readThreadModelSettings", () => {
  it("follows the default until the chat has its own model", async () => {
    expect(await readThreadModelSettings("t")).toMatchObject({ model: "default-model" });
    h.thread = { model: { provider: "google", model: "own" } };
    expect(await readThreadModelSettings("t")).toMatchObject({ provider: "google", model: "own" });
  });

  it("uses the saved endpoint for a compatible model, whatever the default is", async () => {
    h.config.openai_compatible_base_url = ENDPOINT;
    h.thread = { model: { provider: "openai-compatible", model: "own" } };
    expect(await readThreadModelSettings("t")).toEqual({
      provider: "openai-compatible",
      model: "own",
      baseUrl: ENDPOINT,
    });
  });

  it("falls back to the default for a thread that is gone or a provider no longer supported", async () => {
    h.thread = null;
    expect(await readThreadModelSettings("t")).toMatchObject({ model: "default-model" });
    h.thread = { model: { provider: "retired", model: "own" } };
    expect(await readThreadModelSettings("t")).toMatchObject({ model: "default-model" });
  });
});

describe("checkChatModel", () => {
  it("trims a usable model", async () => {
    expect(await checkChatModel({ provider: "google", model: " own " })).toEqual({
      provider: "google",
      model: "own",
    });
  });

  it("refuses an unknown provider, a blank model, and a compatible one with no endpoint", async () => {
    for (const input of [
      { provider: "nope", model: "m" },
      { provider: "google", model: "  " },
      { provider: "openai-compatible", model: "m" },
    ]) {
      await expect(checkChatModel(input)).rejects.toBeInstanceOf(ModelSettingsError);
    }
    h.config.openai_compatible_base_url = ENDPOINT;
    expect(await checkChatModel({ provider: "openai-compatible", model: "m" })).toBeTruthy();
  });
});
