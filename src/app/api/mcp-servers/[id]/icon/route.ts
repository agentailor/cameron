import { NextResponse } from "next/server";
import * as identityRepo from "@/lib/repositories/mcpServerIdentityRepository";
import { requireOwner } from "@/lib/auth/requireOwner";
import { STORED_FILE_CSP } from "@/lib/security/headers";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Serves the icon Cameron found for this server (docs/MCP_IDENTITY.md), so the browser never
 * fetches a server's own URL. Its bytes were checked to be an image of the stored type; an SVG
 * is still the server's content, so it is sandboxed and never sniffed, like an upload.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  const { id } = await params;
  const icon = await identityRepo.getIcon(id);
  if (!icon) {
    return NextResponse.json({ error: "not_found", message: "No icon" }, { status: 404 });
  }
  return new Response(Buffer.from(icon.bytes), {
    headers: {
      "Content-Type": icon.type,
      "Content-Length": String(icon.bytes.byteLength),
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": STORED_FILE_CSP,
      // The page asks for it with ?v=<when it changed>, so a new icon is a new URL.
      "Cache-Control": "private, max-age=604800",
    },
  });
}
