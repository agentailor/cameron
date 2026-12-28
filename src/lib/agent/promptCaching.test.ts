import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAgent, createMiddleware, tool } from "langchain";
import { z } from "zod";
import { createChatModel, type CreateChatModelOptions } from "./models";
import { promptCacheRoute, promptCaching } from "./promptCaching";

const OPENROUTER = "https://openrouter.ai/api/v1";
const EPHEMERAL = { type: "ephemeral" };

/** Runs the real clients against a stubbed `fetch`, so the assertions are on what is sent. */
let bodies: Record<string, unknown>[] = [];

beforeEach(() => {
  bodies = [];
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
  vi.stubEnv("OPENAI_COMPATIBLE_API_KEY", "test-key");
  vi.stubGlobal("fetch", async (url: unknown, init: { body: string }) => {
    bodies.push(JSON.parse(init.body));
    const target = String(url instanceof Request ? url.url : url);
    return Response.json(
      target.includes("anthropic.com")
        ? {
            id: "msg_1",
            type: "message",
            role: "assistant",
            model: "claude",
            content: [{ type: "text", text: "ok" }],
            stop_reason: "end_turn",
            usage: { input_tokens: 1, output_tokens: 1 },
          }
        : {
            id: "gen-1",
            object: "chat.completion",
            model: "m",
            choices: [
              { index: 0, finish_reason: "stop", message: { role: "assistant", content: "ok" } },
            ],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          },
    );
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const noop = tool(async () => "ok", {
  name: "noop",
  description: "Does nothing.",
  schema: z.object({}),
});

/** Stands in for disclosure, which appends its catalog to the system prompt. */
const appendsToSystem = createMiddleware({
  name: "AppendsToSystem",
  wrapModelCall: (request, handler) =>
    handler({ ...request, systemMessage: request.systemMessage.concat("\n\nCATALOG") }),
});

async function bodySentFor(options: CreateChatModelOptions, threadId = "thread-1") {
  const agent = createAgent({
    model: createChatModel(options),
    tools: [noop],
    systemPrompt: "SYSTEM",
    middleware: [appendsToSystem, ...promptCaching(options)],
  });
  await agent.invoke(
    { messages: [{ role: "user", content: "hi" }] },
    { configurable: { thread_id: threadId } },
  );
  expect(bodies).toHaveLength(1);
  return bodies[0];
}

describe("promptCacheRoute", () => {
  it.each([
    ["anthropic", "claude-sonnet-5-5", null, "anthropic"],
    ["openai-compatible", "anthropic/claude-sonnet-5.5", OPENROUTER, "openrouter"],
    ["openai-compatible", "~anthropic/claude-sonnet-latest", OPENROUTER, "openrouter"],
    ["openai-compatible", "meta/muse-spark-1.3", OPENROUTER, null],
    ["openai-compatible", "anthropic/claude-sonnet-5.5", "http://localhost:4000/v1", null],
    ["openai-compatible", "anthropic/claude-sonnet-5.5", "https://notopenrouter.ai/v1", null],
    ["openai-compatible", "anthropic/claude-sonnet-5.5", "not a url", null],
    ["openai", "gpt-4o", null, null],
    ["google", "gemini-3-flash-preview", null, null],
  ])("%s %s at %s → %s", (provider, model, baseUrl, expected) => {
    expect(promptCacheRoute({ provider, model, baseUrl })).toBe(expected);
  });
});

describe("what is sent", () => {
  it("asks Anthropic to cache the conversation and the whole system prompt", async () => {
    const body = await bodySentFor({ provider: "anthropic", model: "claude-sonnet-5-5" });
    expect(body.cache_control).toEqual(EPHEMERAL);
    const system = body.system as { text: string; cache_control?: unknown }[];
    expect(system.map((b) => b.text).join("")).toBe("SYSTEM\n\nCATALOG");
    expect(system.at(-1)?.cache_control).toEqual(EPHEMERAL);
    expect(system.filter((b) => b.cache_control)).toHaveLength(1);
    expect(body.tools).toHaveLength(1);
  });

  it("asks OpenRouter the same for a Claude model, pinned to the thread", async () => {
    const body = await bodySentFor({
      provider: "openai-compatible",
      model: "anthropic/claude-sonnet-5.5",
      baseUrl: OPENROUTER,
    });
    expect(body.cache_control).toEqual(EPHEMERAL);
    expect(body.session_id).toBe("thread-1");
    const [system] = body.messages as { role: string; content: Record<string, unknown>[] }[];
    expect(system.role).toBe("system");
    expect(system.content.map((b) => b.text).join("")).toBe("SYSTEM\n\nCATALOG");
    expect(system.content.at(-1)?.cache_control).toEqual(EPHEMERAL);
    expect(body.tools).toHaveLength(1);
  });

  it("caps the session id at OpenRouter's limit", async () => {
    const body = await bodySentFor(
      { provider: "openai-compatible", model: "anthropic/claude-opus-5.6", baseUrl: OPENROUTER },
      "x".repeat(300),
    );
    expect(body.session_id).toHaveLength(256);
  });

  it("changes nothing for any other model", async () => {
    const body = await bodySentFor({
      provider: "openai-compatible",
      model: "meta/muse-spark-1.3",
      baseUrl: OPENROUTER,
    });
    expect(JSON.stringify(body)).not.toContain("cache_control");
    expect(body).not.toHaveProperty("session_id");
  });
});
