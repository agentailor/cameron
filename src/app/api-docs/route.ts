import { headers } from "next/headers";
import { ApiReference } from "@scalar/nextjs-api-reference";
import { requireOwner } from "@/lib/auth/requireOwner";
import { apiDocsEnabled } from "@/lib/config/hostedFeatures";
import { API_DOCS_SCRIPT_URL } from "@/lib/security/headers";

export const dynamic = "force-dynamic";

// Interactive API explorer at /api-docs, rendering the spec served by /api/openapi.
// Off in production unless CAMERON_API_DOCS=true (docs/API.md).
export async function GET() {
  if (!apiDocsEnabled(process.env)) return new Response("Not found", { status: 404 });
  const access = await requireOwner();
  if (!access.ok) return access.response;
  // The proxy's nonce, so the viewer's scripts pass the CSP.
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return ApiReference({
    url: "/api/openapi",
    pageTitle: "Cameron AI API",
    nonce,
    cdn: API_DOCS_SCRIPT_URL,
    // Scalar's own toolbar, on localhost by default: deploy, share and a signup popup.
    showDeveloperTools: "never",
  })();
}
