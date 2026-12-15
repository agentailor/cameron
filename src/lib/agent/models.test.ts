import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createChatModel, needsSchemaSanitizing, OPENAI_COMPATIBLE_PROVIDER } from "./models";

const ENV_KEYS = [
  "OPENAI_COMPATIBLE_API_KEY",
  "OPENAI_COMPATIBLE_SANITIZE_SCHEMA",
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "GOOGLE_API_KEY",
  "CAMERON_DOCUMENT_MODEL_API_KEY",
] as const;

const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const key of ENV_KEYS) {
    saved[key] = process.env[key];
    delete process.env[key];
  }
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

function apiKeyOf(model: unknown): string | undefined {
  return (model as { apiKey?: string }).apiKey;
}

function modelNameOf(model: unknown): string | undefined {
  return (model as { model?: string }).model;
}

describe("createChatModel", () => {
  it("throws on an unknown provider instead of falling back to Google", () => {
    expect(() => createChatModel({ provider: "grok", model: "grok-4" })).toThrow(
      /Unknown model provider/,
    );
  });

  it("throws when no provider is given rather than defaulting to one", () => {
    expect(() => createChatModel({ provider: "", model: "some-model" })).toThrow(
      /Unknown model provider/,
    );
  });

  it("builds the three built-in providers", () => {
    process.env.OPENAI_API_KEY = "sk-test";
    process.env.ANTHROPIC_API_KEY = "sk-ant-test";
    process.env.GOOGLE_API_KEY = "goog-test";
    expect(createChatModel({ provider: "openai", model: "gpt-4o" })).toBeDefined();
    expect(createChatModel({ provider: "anthropic", model: "claude-haiku-4-5" })).toBeDefined();
    expect(createChatModel({ provider: "google", model: "gemini-3-flash-preview" })).toBeDefined();
  });

  it("uses an explicit key over the provider's usual variable (the document reader's own)", () => {
    process.env.OPENAI_API_KEY = "sk-chat";
    expect(
      apiKeyOf(createChatModel({ provider: "openai", model: "gpt-4o", apiKey: "sk-reader" })),
    ).toBe("sk-reader");
    expect(apiKeyOf(createChatModel({ provider: "openai", model: "gpt-4o" }))).toBe("sk-chat");
  });

  it("sends a compatible endpoint the explicit key, not OPENAI_COMPATIBLE_API_KEY", () => {
    process.env.OPENAI_COMPATIBLE_API_KEY = "chat-endpoint-key";
    const llm = createChatModel({
      provider: OPENAI_COMPATIBLE_PROVIDER,
      model: "llava",
      baseUrl: "http://localhost:11434/v1",
      apiKey: "reader-endpoint-key",
    });
    expect(apiKeyOf(llm)).toBe("reader-endpoint-key");
  });

  describe(OPENAI_COMPATIBLE_PROVIDER, () => {
    it("requires a base URL", () => {
      expect(() =>
        createChatModel({ provider: OPENAI_COMPATIBLE_PROVIDER, model: "qwen3" }),
      ).toThrow(/requires a base URL/);
    });

    it("requires a model name", () => {
      expect(() =>
        createChatModel({
          provider: OPENAI_COMPATIBLE_PROVIDER,
          model: "",
          baseUrl: "http://localhost:11434/v1",
        }),
      ).toThrow(/requires a model name/);
    });

    it("uses the base URL and model it is given", () => {
      const llm = createChatModel({
        provider: OPENAI_COMPATIBLE_PROVIDER,
        model: "qwen3:32b",
        baseUrl: "http://localhost:11434/v1",
      });
      expect(modelNameOf(llm)).toBe("qwen3:32b");
    });

    it("never sends OPENAI_API_KEY to a third-party endpoint", () => {
      process.env.OPENAI_API_KEY = "sk-real-openai-key";
      const llm = createChatModel({
        provider: OPENAI_COMPATIBLE_PROVIDER,
        model: "some-model",
        baseUrl: "https://api.example.com/v1",
      });
      expect(apiKeyOf(llm)).not.toBe("sk-real-openai-key");
    });

    it("uses OPENAI_COMPATIBLE_API_KEY when set", () => {
      process.env.OPENAI_COMPATIBLE_API_KEY = "gsk-compatible";
      const llm = createChatModel({
        provider: OPENAI_COMPATIBLE_PROVIDER,
        model: "some-model",
        baseUrl: "https://api.example.com/v1",
      });
      expect(apiKeyOf(llm)).toBe("gsk-compatible");
    });
  });
});

describe("needsSchemaSanitizing", () => {
  it("always sanitizes for Google and never for the other built-ins", () => {
    expect(needsSchemaSanitizing("google")).toBe(true);
    expect(needsSchemaSanitizing("openai")).toBe(false);
    expect(needsSchemaSanitizing("anthropic")).toBe(false);
  });

  it("is opt-in for the compatible provider", () => {
    expect(needsSchemaSanitizing(OPENAI_COMPATIBLE_PROVIDER)).toBe(false);
    process.env.OPENAI_COMPATIBLE_SANITIZE_SCHEMA = "true";
    expect(needsSchemaSanitizing(OPENAI_COMPATIBLE_PROVIDER)).toBe(true);
  });
});

/**
 * Source-level, like approvalGate.test.ts: a dropped `baseUrl` still typechecks (it is optional)
 * and only shows up at runtime as "requires a base URL" from a caller that did supply one.
 */
describe("buildAgent forwards the compatible endpoint", () => {
  it("reads baseUrl from an explicit config rather than defaulting it to null", async () => {
    const { readFile } = await import("node:fs/promises");
    const src = await readFile(new URL("./index.ts", import.meta.url), "utf-8");
    const explicitBranch = src.slice(
      src.indexOf("if (cfg?.provider && cfg?.model)"),
      src.indexOf("} else {"),
    );
    expect(explicitBranch).toContain("cfg.baseUrl");
  });

  it("passes it on to createChatModel", async () => {
    const { readFile } = await import("node:fs/promises");
    const src = await readFile(new URL("./index.ts", import.meta.url), "utf-8");
    expect(src).toContain(
      "createChatModel({ provider, model: modelName, temperature: 1, baseUrl }",
    );
  });
});
