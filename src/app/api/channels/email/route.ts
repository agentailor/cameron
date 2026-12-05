import { NextResponse } from "next/server";
import {
  EmailSettingsError,
  parseEmailSettings,
  readEmailSettings,
  saveEmailSettings,
} from "@/lib/channels/emailSettings";
import { EmailSettingsRequest } from "./schema";
import { toEmailSettingsView } from "./view";
import { requireOwner } from "@/lib/auth/requireOwner";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  try {
    return NextResponse.json(toEmailSettingsView(await readEmailSettings()));
  } catch (error) {
    console.error("Error reading email settings:", error);
    return NextResponse.json({ error: "Failed to read email settings" }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  const body = EmailSettingsRequest.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  try {
    const saved = await saveEmailSettings(parseEmailSettings(body.data));
    if (!saved.ok) return NextResponse.json(saved.check, { status: 409 });
    return NextResponse.json(toEmailSettingsView(saved.setting));
  } catch (error) {
    if (error instanceof EmailSettingsError) {
      return NextResponse.json({ error: error.message, field: error.field }, { status: 400 });
    }
    console.error("Error saving email settings:", error);
    return NextResponse.json({ error: "Failed to save email settings" }, { status: 500 });
  }
}
