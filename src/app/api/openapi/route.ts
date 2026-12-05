import { NextResponse } from "next/server";
import { buildOpenApiDocument } from "@/lib/api/openapi/document";
import { requireOwner } from "@/lib/auth/requireOwner";
import { apiDocsEnabled } from "@/lib/config/hostedFeatures";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Serves the generated OpenAPI 3.1 spec as JSON. Consumed by the /api-docs viewer
// and by any external tooling (Postman, codegen, etc.). Off in production unless
// CAMERON_API_DOCS=true (docs/API.md).
export async function GET() {
  if (!apiDocsEnabled(process.env)) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  const access = await requireOwner();
  if (!access.ok) return access.response;
  return NextResponse.json(buildOpenApiDocument(), { status: 200 });
}
