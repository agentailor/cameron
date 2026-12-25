import type { RunWithSummary } from "@/lib/repositories/taskRepository";
import type { ActivityItem, ActivityWriteRow } from "@/types/activity";
import { boundFor, type ActivityCursor, type Bound } from "./cursor";
import { mergePage } from "./merge";
import {
  originsOf,
  runKindsOf,
  toActivityRun,
  toActivityWrite,
  wantsRuns,
  type ActivityFilter,
} from "./view";

/** One page of the merged list. Pure over its two sources. See docs/ARCHITECTURE.md (Activity). */

export const DEFAULT_PAGE = 30;
export const MAX_PAGE = 100;

export interface ActivityDeps {
  listWrites(o: {
    origins: ("chat" | "task" | "email")[];
    /** Cameron's own writes only, no connected tools. */
    ownOnly: boolean;
    bound: Bound | null;
    limit: number;
  }): Promise<ActivityWriteRow[]>;
  listRuns(o: {
    sourceKinds: ("task" | "channel")[];
    bound: Bound | null;
    limit: number;
  }): Promise<RunWithSummary[]>;
}

export async function activityPage(
  deps: ActivityDeps,
  filter: ActivityFilter,
  cursor: ActivityCursor | null,
  limit = DEFAULT_PAGE,
): Promise<{ items: ActivityItem[]; nextCursor: string | null }> {
  // One more than the page from each source: enough to know whether anything is left.
  const take = limit + 1;
  const [writes, runs] = await Promise.all([
    deps.listWrites({
      origins: originsOf(filter.source),
      ownOnly: filter.changesOnly,
      bound: boundFor("write", cursor),
      limit: take,
    }),
    wantsRuns(filter)
      ? deps.listRuns({
          sourceKinds: runKindsOf(filter.source),
          bound: boundFor("run", cursor),
          limit: take,
        })
      : Promise.resolve([]),
  ]);
  return mergePage<ActivityItem>([writes.map(toActivityWrite), runs.map(toActivityRun)], limit);
}
