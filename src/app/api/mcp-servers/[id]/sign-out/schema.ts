import { z } from "@/lib/api/openapi/zod";
import { registry } from "@/lib/api/openapi/registry";
import { ErrorResponse } from "@/lib/api/openapi/common";
import { MCPServerResponse } from "../../schema";

const json = <T extends z.ZodType>(schema: T) => ({ content: { "application/json": { schema } } });

registry.registerPath({
  method: "post",
  path: "/api/mcp-servers/{id}/sign-out",
  operationId: "signOutMcpServer",
  summary: "Sign Cameron out of one MCP server",
  description:
    "Deletes the server's OAuth tokens and any sign-in in progress, and closes its pooled " +
    "connection. The OAuth client is kept, so signing in again needs no setup. Tokens are not " +
    "revoked at the provider.",
  tags: ["MCP Servers"],
  request: { params: z.object({ id: z.string().openapi({ description: "MCP server id" }) }) },
  responses: {
    200: { description: "The server, now needing sign-in", ...json(MCPServerResponse) },
    400: { description: "Not a remote (http) server", ...json(ErrorResponse) },
    404: { description: "Server not found", ...json(ErrorResponse) },
  },
});
