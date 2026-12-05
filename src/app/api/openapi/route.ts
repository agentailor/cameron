import { NextResponse } from "next/server";
import { buildOpenApiDocument } from "@/lib/api/openapi/document";
import { requireOwner } from "@/lib/auth/requireOwner";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Serves the generated OpenAPI 3.1 spec as JSON. Consumed by the /api-docs viewer
// and by any external tooling (Postman, codegen, etc.).
export async function GET() {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  return NextResponse.json(buildOpenApiDocument(), { status: 200 });
}
