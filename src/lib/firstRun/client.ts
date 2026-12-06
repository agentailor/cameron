import type { FirstRunState } from "./steps";

export async function fetchFirstRun(): Promise<FirstRunState> {
  const res = await fetch("/api/first-run");
  if (!res.ok) throw new Error("Failed to load first run");
  return res.json();
}
