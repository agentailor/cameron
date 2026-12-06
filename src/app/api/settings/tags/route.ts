import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/auth/requireOwner";
import { readSettingsTags } from "@/lib/settings/tags";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  return NextResponse.json({ tags: await readSettingsTags() });
}
