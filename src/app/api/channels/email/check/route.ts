import { NextResponse } from "next/server";
import { checkEmail } from "@/lib/channels/emailSettings";
import { requireOwner } from "@/lib/auth/requireOwner";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST() {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  try {
    return NextResponse.json(await checkEmail());
  } catch (error) {
    console.error("Error checking email:", error);
    return NextResponse.json({ ok: false, problem: "other", message: "The check failed." });
  }
}
