import { NextResponse } from "next/server";
import { databaseAnswers } from "@/lib/repositories/healthRepository";
import { CAMERON_RELEASE } from "@/lib/version";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const DB_TIMEOUT_MS = 2_000;

/** Liveness for compose and monitors, and which release runs: says nothing about the data or config. */
export async function GET() {
  const ok = await databaseAnswers(DB_TIMEOUT_MS);
  return NextResponse.json({ ok, version: CAMERON_RELEASE }, { status: ok ? 200 : 503 });
}
