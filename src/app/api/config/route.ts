import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/auth/requireOwner";
import { readOwnerSettings, writeOwnerSetting } from "@/lib/config/ownerConfig";
import { SetConfigRequest } from "./schema";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  try {
    return NextResponse.json({ settings: await readOwnerSettings() });
  } catch (error) {
    console.error("Error reading settings:", error);
    return NextResponse.json({ error: "Failed to read settings" }, { status: 500 });
  }
}

/** Save one setting from the General section. Same catalog and validation as `set_config`. */
export async function PUT(request: Request) {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  const parsed = SetConfigRequest.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid_request", message: "Send a key and a value." },
      { status: 400 },
    );
  }
  try {
    const result = await writeOwnerSetting(parsed.data.key, parsed.data.value);
    if (!result.ok) return NextResponse.json(result, { status: 400 });
    return NextResponse.json(result);
  } catch (error) {
    console.error("Error saving setting:", error);
    return NextResponse.json({ error: "Failed to save setting" }, { status: 500 });
  }
}
