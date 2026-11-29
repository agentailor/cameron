import { describe, expect, it } from "vitest";
import { createAgent, tool } from "langchain";
import { AIMessage, type BaseMessage } from "@langchain/core/messages";
import { BaseChatModel } from "@langchain/core/language_models/chat_models";
import type { ChatResult } from "@langchain/core/outputs";
import { MemorySaver } from "@langchain/langgraph";
import { z } from "zod";
import {
  mcpServerDisclosureMiddleware,
  type DisclosureServer,
  type ResolveMcpTool,
} from "@agentailor/mcp-disclosure";
import { outcomeOf, continuationOf, missingAccessOf } from "@/lib/tasks/outcome";
import { pauseOnMissingAccess } from "./missingAccessPause";
import { toolFailureMiddleware } from "./toolFailures";

type Step = { tools?: [string, Record<string, unknown>][]; text?: string };

/** Plays a script of tool calls; counts the model calls it answered. */
class ScriptedModel extends BaseChatModel {
  calls = 0;
  constructor(private script: Step[]) {
    super({});
  }
  _llmType() {
    return "scripted";
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  bindTools(): any {
    return this;
  }
  async _generate(_messages: BaseMessage[]): Promise<ChatResult> {
    const step = this.script.shift() ?? { text: "done" };
    const id = `m${++this.calls}`;
    const message = new AIMessage({
      id,
      content: step.text ?? "",
      tool_calls: (step.tools ?? []).map(([name, args], i) => ({
        id: `${id}-c${i}`,
        name,
        args,
        type: "tool_call" as const,
      })),
    });
    return { generations: [{ message, text: step.text ?? "" }] };
  }
}

const makeServer = (name: string, opts: { toolNames?: string[]; authRequired?: boolean } = {}) =>
  ({
    id: `id-${name}`,
    name,
    authRequired: opts.authRequired ?? false,
    catalog: {
      serverId: `id-${name}`,
      toolsHash: "hash",
      tools: (opts.toolNames ?? []).map((t) => ({ name: t, inputSchema: { type: "object" } })),
      toolCount: opts.toolNames?.length ?? 0,
      schemaTokens: 10,
      summary: `${name} tools`,
      summarySource: "heuristic",
      refreshedAt: new Date(0),
    },
  }) satisfies DisclosureServer;

const config = { configurable: { thread_id: "t1" } };
const input = { messages: [{ role: "user", content: "read my mail" }] };

function setup(servers: DisclosureServer[], script: Step[]) {
  const ran: string[] = [];
  let signedIn = false;
  const resolveTool: ResolveMcpTool = async (id, name) =>
    signedIn || id !== "id-mail"
      ? {
          ok: true,
          tool: tool(async () => (ran.push(name), "3 invoices"), {
            name,
            description: "x",
            schema: z.object({}),
          }),
        }
      : { ok: false, error: "auth_required", message: "Connect this server with OAuth first." };
  const model = new ScriptedModel(script);
  const agent = createAgent({
    model,
    tools: [],
    checkpointer: new MemorySaver(),
    middleware: [
      toolFailureMiddleware(),
      mcpServerDisclosureMiddleware({
        servers,
        resolveTool,
        log: () => {},
        onMissingAccess: pauseOnMissingAccess,
      }),
    ],
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const snapshot = () => (agent as any).graph.getState(config);
  return { agent, model, ran, snapshot, signIn: () => (signedIn = true) };
}

describe("pauseOnMissingAccess", () => {
  it("pauses a call whose token expired, and the call runs again on resume", async () => {
    const mail = makeServer("mail", { toolNames: ["search"] });
    const { agent, model, ran, snapshot, signIn } = setup(
      [mail],
      [{ tools: [["mail_search", {}]] }, { text: "found 3" }],
    );

    await agent.invoke(input, config);
    const paused = await snapshot();
    expect(outcomeOf(paused)).toEqual({ status: "paused", reason: "missing_access" });
    expect(missingAccessOf(paused)).toEqual([
      { server: "mail", serverId: "id-mail", problem: "sign_in" },
    ]);
    // The model never saw the error, and the call has no result yet.
    expect(model.calls).toBe(1);
    expect(paused.values.messages.filter((m: BaseMessage) => m.getType() === "tool")).toEqual([]);
    expect(continuationOf(paused)).toBe("resume");

    // Still signed out: the resume tries again and pauses again.
    await agent.invoke(null, config);
    expect(outcomeOf(await snapshot())).toEqual({ status: "paused", reason: "missing_access" });
    expect(model.calls).toBe(1);

    signIn();
    await agent.invoke(null, config);
    const done = await snapshot();
    expect(ran).toEqual(["mail_search"]);
    expect(outcomeOf(done)).toEqual({ status: "done" });
    expect(done.values.messages.at(-1).content).toBe("found 3");
  });

  it("keeps a sibling call's result: only the paused call runs again", async () => {
    const servers = [
      makeServer("mail", { toolNames: ["search"] }),
      makeServer("notes", { toolNames: ["add"] }),
    ];
    const { agent, ran, snapshot, signIn } = setup(servers, [
      {
        tools: [
          ["notes_add", {}],
          ["mail_search", {}],
        ],
      },
    ]);
    await agent.invoke(input, config);
    expect(outcomeOf(await snapshot())).toMatchObject({ reason: "missing_access" });
    expect(ran).toEqual(["notes_add"]);
    signIn();
    await agent.invoke(null, config);
    expect(ran).toEqual(["notes_add", "mail_search"]);
  });

  it("pauses load_tools on a server needing sign-in that has no catalog yet", async () => {
    const mail: DisclosureServer = {
      ...makeServer("mail", { authRequired: true }),
      catalog: null,
    };
    const { agent, model, snapshot } = setup(
      [mail],
      [{ tools: [["load_tools", { query: "invoices", server: "mail" }]] }],
    );
    await agent.invoke(input, config);
    const paused = await snapshot();
    expect(outcomeOf(paused)).toEqual({ status: "paused", reason: "missing_access" });
    expect(missingAccessOf(paused)[0]).toMatchObject({ server: "mail", problem: "sign_in" });
    expect(model.calls).toBe(1);
  });
});
