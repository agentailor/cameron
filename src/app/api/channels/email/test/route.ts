import { NextResponse } from "next/server";
import { sendTestEmail } from "@/lib/channels/notifier";
import { requireOwner } from "@/lib/auth/requireOwner";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST() {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  try {
    const result = await sendTestEmail();
    return NextResponse.json(result, { status: result.ok ? 200 : 409 });
  } catch (error) {
    console.error("Error sending a test email:", error);
    return NextResponse.json({ error: "Failed to send a test email" }, { status: 500 });
  }
}
