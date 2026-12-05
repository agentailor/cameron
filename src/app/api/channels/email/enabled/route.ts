import { NextResponse } from "next/server";
import { setEmailEnabled } from "@/lib/channels/emailSettings";
import { EmailEnabledRequest } from "../schema";
import { toEmailSettingsView } from "../view";
import { requireOwner } from "@/lib/auth/requireOwner";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function PUT(request: Request) {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  const body = EmailEnabledRequest.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  try {
    const result = await setEmailEnabled(body.data.enabled);
    if (!result.ok) return NextResponse.json(result.check, { status: 409 });
    return NextResponse.json(toEmailSettingsView(result.setting));
  } catch (error) {
    console.error("Error turning email on or off:", error);
    return NextResponse.json({ error: "Failed to update email" }, { status: 500 });
  }
}
