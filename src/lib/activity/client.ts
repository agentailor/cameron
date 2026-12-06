/** Browser-side access to `/api/activity`. */
import type { ActivityResponse, ActivitySource } from "@/types/activity";

export const ACTIVITY_QUERY_KEY = ["activity"] as const;

export interface ActivityFilterState {
  source: ActivitySource;
  changesOnly: boolean;
}

export async function fetchActivity(
  filter: ActivityFilterState,
  cursor: string | null,
): Promise<ActivityResponse> {
  const params = new URLSearchParams({ source: filter.source });
  if (filter.changesOnly) params.set("changes", "true");
  if (cursor) params.set("cursor", cursor);
  const res = await fetch(`/api/activity?${params}`);
  if (!res.ok) throw new Error("Failed to load activity");
  return res.json();
}
