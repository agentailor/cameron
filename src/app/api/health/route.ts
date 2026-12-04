import { NextResponse } from "next/server";
import { databaseAnswers } from "@/lib/repositories/healthRepository";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const DB_TIMEOUT_MS = 2_000;

/** Liveness for compose and monitors: says nothing about the data, versions or config. */
export async function GET() {
  const ok = await databaseAnswers(DB_TIMEOUT_MS);
  return NextResponse.json({ ok }, { status: ok ? 200 : 503 });
}
