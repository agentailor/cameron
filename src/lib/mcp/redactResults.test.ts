import { describe, expect, it } from "vitest";
import { ToolMessage } from "@langchain/core/messages";
import { tool } from "@langchain/core/tools";
import { z } from "zod";
import { REDACT_ALL } from "@/lib/privacy/redact";
import { redactingTool } from "./redactResults";

const EMAIL =
  "From: Billing <billing@shop.example>\nYour invoice: https://shop.example/inv/1?sig=abc\nTotal 42.19";

const readEmail = tool(async () => EMAIL, {
  name: "mail_read_message",
  description: "Read one message.",
  schema: z.object({ id: z.string() }),
});

/** As the agent's tool node calls it: with a tool call, so a ToolMessage comes back. */
const call = (t: typeof readEmail) =>
  t.invoke({
    name: t.name,
    args: { id: "18c2f" },
    id: "call-1",
    type: "tool_call",
  } as never) as Promise<ToolMessage>;

describe("redactingTool", () => {
  it("redacts the result the model reads, keeping the call's identity", async () => {
    const message = await call(redactingTool(readEmail, REDACT_ALL) as typeof readEmail);
    expect(ToolMessage.isInstance(message)).toBe(true);
    expect(message.tool_call_id).toBe("call-1");
    expect(message.content).toBe(
      "From: Billing <[email address]>\nYour invoice: [link]\nTotal 42.19",
    );
  });

  it("applies only the switches the owner turned on", async () => {
    const links = redactingTool(readEmail, { links: true, emails: false }) as typeof readEmail;
    expect((await call(links)).content).toContain("billing@shop.example");
    expect((await call(links)).content).toContain("[link]");
  });

  it("returns the same tool when nothing is redacted", () => {
    expect(redactingTool(readEmail, { links: false, emails: false })).toBe(readEmail);
  });

  it("keeps the tool's name and schema, which the agent's tool node reads", () => {
    const wrapped = redactingTool(readEmail, REDACT_ALL);
    expect(wrapped.name).toBe("mail_read_message");
    expect(wrapped.schema).toBe(readEmail.schema);
  });

  it("redacts an artifact too (an MCP resource can carry text)", async () => {
    const withArtifact = tool(
      async () => ["See https://a.example/x", { resource: { text: "me@example.com" } }],
      {
        name: "drive_read",
        description: "Read a file.",
        schema: z.object({}),
        responseFormat: "content_and_artifact",
      },
    );
    const message = (await redactingTool(withArtifact, REDACT_ALL).invoke({
      name: "drive_read",
      args: {},
      id: "call-2",
      type: "tool_call",
    } as never)) as ToolMessage;
    expect(message.content).toBe("See [link]");
    expect(message.artifact).toEqual({ resource: { text: "[email address]" } });
  });
});
