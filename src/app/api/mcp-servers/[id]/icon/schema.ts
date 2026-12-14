import { z } from "@/lib/api/openapi/zod";
import { registry } from "@/lib/api/openapi/registry";

const IconError = z
  .object({ error: z.literal("not_found"), message: z.string() })
  .openapi("MCPServerIconError");

registry.registerPath({
  method: "get",
  path: "/api/mcp-servers/{id}/icon",
  operationId: "getMcpServerIcon",
  summary: "Get one MCP server's icon",
  description:
    "The icon the server declared, or its site's favicon, saved when Cameron last connected. " +
    "Never fetched on request: a server without a saved icon is a 404.",
  tags: ["MCP Servers"],
  request: {
    params: z.object({ id: z.string().openapi({ description: "MCP server id" }) }),
    query: z.object({
      v: z.string().optional().openapi({ description: "Cache key from the server's iconUrl" }),
    }),
  },
  responses: {
    200: {
      description: "The icon",
      content: {
        "image/png": { schema: z.string().openapi({ format: "binary" }) },
        "image/svg+xml": { schema: z.string().openapi({ format: "binary" }) },
      },
    },
    404: {
      description: "No icon saved for this server",
      content: { "application/json": { schema: IconError } },
    },
  },
});
