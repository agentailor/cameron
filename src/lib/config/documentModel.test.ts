import { describe, expect, it } from "vitest";
import {
  DocumentModelEnvError,
  documentModelApiKey,
  documentModelFromEnv,
  resolveDocumentModel,
} from "./documentModel";

const chat = { provider: "anthropic" as const, model: "claude-sonnet", baseUrl: null };
const saved = { provider: "google" as const, model: "gemini-flash", baseUrl: null };
const envGoogle = {
  CAMERON_DOCUMENT_MODEL_PROVIDER: "google",
  CAMERON_DOCUMENT_MODEL: "gemini-env",
};

describe("documentModelFromEnv", () => {
  it("is null when no variable is set", () => {
    expect(documentModelFromEnv({})).toEqual({ ok: true, value: null });
    expect(documentModelFromEnv({ CAMERON_DOCUMENT_MODEL: "  " })).toEqual({
      ok: true,
      value: null,
    });
  });

  it("reads a provider and a model", () => {
    expect(documentModelFromEnv(envGoogle)).toEqual({
      ok: true,
      value: { provider: "google", model: "gemini-env", baseUrl: null },
    });
  });

  it("ignores a base URL for a provider that takes none", () => {
    const parsed = documentModelFromEnv({ ...envGoogle, CAMERON_DOCUMENT_MODEL_BASE_URL: "x" });
    expect(parsed).toEqual({
      ok: true,
      value: { provider: "google", model: "gemini-env", baseUrl: null },
    });
  });

  it("needs and normalizes a base URL for openai-compatible", () => {
    const env = {
      CAMERON_DOCUMENT_MODEL_PROVIDER: "openai-compatible",
      CAMERON_DOCUMENT_MODEL: "llava",
    };
    expect(documentModelFromEnv(env)).toMatchObject({
      ok: false,
      variable: "CAMERON_DOCUMENT_MODEL_BASE_URL",
    });
    expect(
      documentModelFromEnv({
        ...env,
        CAMERON_DOCUMENT_MODEL_BASE_URL: "http://localhost:11434/v1/",
      }),
    ).toEqual({
      ok: true,
      value: {
        provider: "openai-compatible",
        model: "llava",
        baseUrl: "http://localhost:11434/v1",
      },
    });
  });

  it("refuses a half-set pair rather than falling back to the chat model", () => {
    expect(documentModelFromEnv({ CAMERON_DOCUMENT_MODEL: "gemini" })).toMatchObject({
      ok: false,
      variable: "CAMERON_DOCUMENT_MODEL_PROVIDER",
    });
    expect(documentModelFromEnv({ CAMERON_DOCUMENT_MODEL_PROVIDER: "google" })).toMatchObject({
      ok: false,
      variable: "CAMERON_DOCUMENT_MODEL",
    });
  });

  it("refuses an unknown provider", () => {
    expect(
      documentModelFromEnv({
        CAMERON_DOCUMENT_MODEL_PROVIDER: "mistral",
        CAMERON_DOCUMENT_MODEL: "m",
      }),
    ).toMatchObject({ ok: false, variable: "CAMERON_DOCUMENT_MODEL_PROVIDER" });
  });
});

describe("resolveDocumentModel", () => {
  it("uses the saved choice first, even over the variables", () => {
    expect(resolveDocumentModel({ saved, env: envGoogle, chat })).toEqual({
      ...saved,
      source: "saved",
    });
  });

  it("uses the saved choice even when the variables are invalid", () => {
    const env = { CAMERON_DOCUMENT_MODEL: "orphan" };
    expect(resolveDocumentModel({ saved, env, chat }).source).toBe("saved");
  });

  it("then the variables", () => {
    expect(resolveDocumentModel({ saved: null, env: envGoogle, chat })).toEqual({
      provider: "google",
      model: "gemini-env",
      baseUrl: null,
      source: "env",
    });
  });

  it("then the chat model", () => {
    expect(resolveDocumentModel({ saved: null, env: {}, chat })).toEqual({
      ...chat,
      source: "chat",
    });
  });

  it("throws on invalid variables instead of reading with the chat model", () => {
    expect(() =>
      resolveDocumentModel({ saved: null, env: { CAMERON_DOCUMENT_MODEL: "x" }, chat }),
    ).toThrow(DocumentModelEnvError);
  });
});

describe("documentModelApiKey", () => {
  it("is the reader's own key, or undefined", () => {
    expect(documentModelApiKey({ CAMERON_DOCUMENT_MODEL_API_KEY: " k " })).toBe("k");
    expect(documentModelApiKey({ CAMERON_DOCUMENT_MODEL_API_KEY: "" })).toBeUndefined();
    expect(documentModelApiKey({})).toBeUndefined();
  });
});
