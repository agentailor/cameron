import { NextResponse } from "next/server";
import { checkEmail } from "@/lib/channels/emailSettings";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST() {
  try {
    return NextResponse.json(await checkEmail());
  } catch (error) {
    console.error("Error checking email:", error);
    return NextResponse.json({ ok: false, problem: "other", message: "The check failed." });
  }
}
