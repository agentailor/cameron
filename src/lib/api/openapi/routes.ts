// Importing each route's `schema.ts` runs its `registry.registerPath(...)` side
// effects. `buildOpenApiDocument()` imports this barrel so every path is registered
// before the document is generated. Add new routes here when documenting them.
import "@/app/api/agent/threads/schema";
import "@/app/api/agent/threads/[id]/model/schema";
import "@/app/api/agent/threads/[id]/usage/schema";
import "@/app/api/agent/stream/schema";
import "@/app/api/agent/upload/schema";
import "@/app/api/files/[key]/schema";
import "@/app/api/agent/history/[threadId]/schema";
import "@/app/api/mcp-servers/schema";
import "@/app/api/memories/schema";
import "@/app/api/config/schema";
import "@/app/api/mcp-servers/[id]/tools/schema";
import "@/app/api/mcp-servers/[id]/catalog/schema";
import "@/app/api/mcp-servers/[id]/sign-out/schema";
import "@/app/api/mcp-servers/[id]/icon/schema";
import "@/app/api/mcp/oauth/check/[serverId]/schema";
import "@/app/api/mcp/oauth/callback/schema";
import "@/app/api/home/schema";
import "@/app/api/first-run/schema";
import "@/app/api/tasks/schema";
import "@/app/api/tasks/[name]/schema";
import "@/app/api/tasks/[name]/run/schema";
import "@/app/api/tasks/[name]/grants/schema";
import "@/app/api/tasks/[name]/definition/schema";
import "@/app/api/tasks/runs/[id]/schema";
import "@/app/api/tasks/runs/[id]/resume/schema";
import "@/app/api/tasks/runs/[id]/writes/[writeId]/undo/schema";
import "@/app/api/writes/[id]/undo/schema";
import "@/app/api/writes/[id]/schema";
import "@/app/api/activity/schema";
import "@/app/api/tasks/runs/[id]/thread/schema";
import "@/app/api/channels/email/schema";
import "@/app/api/health/schema";
import "@/app/api/auth/sessions/[id]/schema";
import "@/app/api/auth/sign-out-all/schema";
import "@/app/api/security/events/schema";
