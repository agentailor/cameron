import { NextRequest, NextResponse } from "next/server";
import { PROVIDERS } from "@/lib/config/modelSettings";
import {
  ModelSettingsError,
  readDocumentModelSettings,
  readModelSettings,
  writeModelSettings,
} from "@/lib/agent/modelSettings";
import { documentModelFromEnv } from "@/lib/config/documentModel";
import { requireOwner } from "@/lib/auth/requireOwner";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Public response: never expose API keys or their values, only which variable each provider reads.
export async function GET() {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  const [settings, documentSaved] = await Promise.all([
    readModelSettings(),
    readDocumentModelSettings(),
  ]);
  const documentEnv = documentModelFromEnv(process.env);
  return NextResponse.json({
    configured: settings !== null,
    provider: settings?.provider ?? null,
    model: settings?.model ?? null,
    baseUrl: settings?.baseUrl ?? null,
    providers: PROVIDERS,
    // Which model reads documents: saved here, else the CAMERON_DOCUMENT_MODEL_* variables,
    // else the chat model. Never a key.
    documentModel: {
      saved: documentSaved,
      env: documentEnv.ok ? documentEnv.value : null,
      envError: documentEnv.ok ? null : documentEnv.error,
    },
  });
}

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
    const saved = await writeModelSettings({
      provider: body.provider ?? "",
      model: body.model ?? "",
      baseUrl: body.baseUrl ?? null,
    });
    return NextResponse.json({ configured: true, ...saved });
  } catch (error) {
    if (error instanceof ModelSettingsError) {
      return NextResponse.json({ error: error.message, field: error.field }, { status: 400 });
    }
    throw error;
  }
}
