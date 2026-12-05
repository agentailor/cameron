import { ApiReference } from "@scalar/nextjs-api-reference";
import { requireOwner } from "@/lib/auth/requireOwner";

export const dynamic = "force-dynamic";

// Interactive API explorer at /api-docs, rendering the spec served by /api/openapi.
const reference = ApiReference({
  url: "/api/openapi",
  pageTitle: "LangGraph Next.js Agent API",
});

export async function GET() {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  return reference();
}
