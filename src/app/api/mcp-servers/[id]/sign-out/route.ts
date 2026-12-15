import { NextResponse } from "next/server";
import * as mcpServerRepo from "@/lib/repositories/mcpServerRepository";
import * as identityRepo from "@/lib/repositories/mcpServerIdentityRepository";
import { mcpPool } from "@/lib/mcp/pool";
import { toPublicServer } from "@/lib/mcp/publicServer";
import { requireOwner } from "@/lib/auth/requireOwner";
import { MCPServerType } from "@/types/mcp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Signs Cameron out of one server: its tokens and any sign-in in progress are deleted, and the
 * pooled connection holding them is closed. The OAuth client (registered or the owner's own) is
 * kept, so signing in again needs no setup. Tokens are not revoked at the provider.
 */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  const { id } = await params;

  const server = await mcpServerRepo.getById(id);
  if (!server) return NextResponse.json({ error: "Server not found" }, { status: 404 });
  if (server.type !== MCPServerType.http) {
    return NextResponse.json({ error: "Only a remote server has a sign-in" }, { status: 400 });
  }

  await mcpServerRepo.clearOAuthCredentials(id, "signin");
  mcpPool.invalidate(id);

  const updated = (await mcpServerRepo.getById(id)) ?? server;
  return NextResponse.json(toPublicServer(updated, await identityRepo.get(id)));
}
