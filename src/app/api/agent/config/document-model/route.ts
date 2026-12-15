import { NextRequest, NextResponse } from "next/server";
import {
  ModelSettingsError,
  clearDocumentModelSettings,
  writeDocumentModelSettings,
} from "@/lib/agent/modelSettings";
import { requireOwner } from "@/lib/auth/requireOwner";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Pick the model that reads documents. It wins over the CAMERON_DOCUMENT_MODEL_* variables. */
export async function PUT(req: NextRequest) {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  let body: { provider?: string; model?: string; baseUrl?: string | null };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  try {
    const saved = await writeDocumentModelSettings({
      provider: body.provider ?? "",
      model: body.model ?? "",
      baseUrl: body.baseUrl ?? null,
    });
    return NextResponse.json({ saved });
  } catch (error) {
    if (error instanceof ModelSettingsError) {
      return NextResponse.json({ error: error.message, field: error.field }, { status: 400 });
    }
    throw error;
  }
}

/** Back to the default: the CAMERON_DOCUMENT_MODEL_* variables, else the chat model. */
export async function DELETE() {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  await clearDocumentModelSettings();
  return NextResponse.json({ saved: null });
}
