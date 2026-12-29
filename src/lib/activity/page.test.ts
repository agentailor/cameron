import { describe, expect, it } from "vitest";
import { activityPage, type ActivityDeps } from "./page";
import { parseCursor } from "./cursor";
import { compareDesc, mergePage } from "./merge";
import { isConnectedTool } from "@/lib/agent/gatedTools";
import type { Bound } from "./cursor";
import type { ActivityFilter } from "./view";
import type { ActivityWriteRow } from "@/types/activity";
import type { RunWithSummary } from "@/lib/repositories/taskRepository";
import type { WriteRecord } from "@/types/writeRecord";

const writeRow = (
  id: string,
  at: string,
  origin: "chat" | "task" | "email" = "chat",
): ActivityWriteRow => ({
  record: {
    id,
    origin,
    runId: null,
    threadId: null,
    toolCallId: id,
    tool: "log_expense",
    allowance: "approved",
    args: {},
    result: { ok: true, amount: 1, currency: "EUR", type: "expense", note: id },
    targets: null,
    before: null,
    model: null,
    createdAt: new Date(at),
    undoneAt: null,
  } satisfies WriteRecord,
  thread: null,
  run: null,
});

const runRow = (
  id: string,
  at: string,
  sourceKind: "task" | "channel" = "task",
): RunWithSummary => ({
  run: {
    id,
    taskName: "digest",
    sourceKind,
    sourceRef: null,
    slot: new Date(at),
    trigger: "schedule",
    status: "done",
    startedAt: new Date(at),
    attempts: 1,
  },
  summary: null,
});

/** In-memory sources that apply the bound as the repositories' SQL does. */
function sources(writes: ActivityWriteRow[], runs: RunWithSummary[]): ActivityDeps {
  const keep = (at: string, id: string, bound: Bound | null) => {
    if (!bound) return true;
    if (bound.mode === "lt") return at < bound.at;
    if (bound.mode === "lte") return at <= bound.at;
    return at < bound.at || (at === bound.at && id < bound.id);
  };
  const newest = <T>(rows: T[], at: (r: T) => string, id: (r: T) => string) =>
    [...rows].sort((a, b) => (at(a) === at(b) ? (id(a) < id(b) ? 1 : -1) : at(a) < at(b) ? 1 : -1));
  return {
    listWrites: async ({ origins, ownOnly, bound, limit }) =>
      newest(
        writes,
        (r) => r.record.createdAt.toISOString(),
        (r) => r.record.id,
      )
        .filter((r) => origins.includes(r.record.origin))
        .filter((r) => !ownOnly || !isConnectedTool(r.record.tool))
        .filter((r) => keep(r.record.createdAt.toISOString(), r.record.id, bound))
        .slice(0, limit),
    listRuns: async ({ sourceKinds, bound, limit }) =>
      newest(
        runs,
        (r) => r.run.startedAt.toISOString(),
        (r) => r.run.id,
      )
        .filter((r) => sourceKinds.includes(r.run.sourceKind))
        .filter((r) => keep(r.run.startedAt.toISOString(), r.run.id, bound))
        .slice(0, limit),
  };
}

const all: ActivityFilter = { source: "all", changesOnly: false };

async function walk(deps: ActivityDeps, filter = all, limit = 2) {
  const seen: string[] = [];
  let cursor = null as ReturnType<typeof parseCursor>;
  for (let i = 0; i < 20; i++) {
    const page = await activityPage(deps, filter, cursor, limit);
    seen.push(...page.items.map((x) => `${x.kind}:${x.id}`));
    if (!page.nextCursor) return seen;
    cursor = parseCursor(page.nextCursor);
  }
  throw new Error("did not end");
}

describe("mergePage", () => {
  it("orders by time, then kind, then id, all newest first", () => {
    const a = { kind: "write" as const, id: "a", at: "2026-12-01T10:00:00.000Z" };
    const b = { kind: "run" as const, id: "z", at: "2026-12-01T10:00:00.000Z" };
    const c = { kind: "write" as const, id: "b", at: "2026-12-01T10:00:00.000Z" };
    const d = { kind: "run" as const, id: "a", at: "2026-12-01T11:00:00.000Z" };
    expect([a, b, c, d].sort(compareDesc)).toEqual([d, c, a, b]);
  });

  it("has no next cursor when everything fit", () => {
    expect(
      mergePage([[{ kind: "run", id: "r", at: "2026-12-01T10:00:00.000Z" }]], 2).nextCursor,
    ).toBeNull();
  });
});

describe("activityPage", () => {
  const writes = [
    writeRow("w1", "2026-12-03T10:00:00.000Z"),
    writeRow("w2", "2026-12-03T09:00:00.000Z", "task"),
    writeRow("w3", "2026-12-02T09:00:00.000Z"),
    writeRow("w4", "2026-12-02T09:00:00.000Z"), // ties w3 on time
  ];
  const runs = [
    runRow("r1", "2026-12-03T09:00:00.000Z"), // ties w2 on time: a write sorts above a run
    runRow("r2", "2026-12-02T09:00:00.000Z", "channel"), // ties w3 and w4
    runRow("r3", "2026-12-01T09:00:00.000Z"),
  ];

  it("merges writes and runs newest first", async () => {
    const page = await activityPage(sources(writes, runs), all, null, 20);
    expect(page.items.map((i) => `${i.kind}:${i.id}`)).toEqual([
      "write:w1",
      "write:w2",
      "run:r1",
      "write:w4",
      "write:w3",
      "run:r2",
      "run:r3",
    ]);
    expect(page.nextCursor).toBeNull();
  });

  it.each([1, 2, 3, 4])(
    "pages of %i skip nothing and repeat nothing, across ties",
    async (limit) => {
      const walked = await walk(sources(writes, runs), all, limit);
      const whole = await activityPage(sources(writes, runs), all, null, 20);
      expect(walked).toEqual(whole.items.map((i) => `${i.kind}:${i.id}`));
    },
  );

  it("can end a page between a write and a run at the same time", async () => {
    const first = await activityPage(sources(writes, runs), all, null, 2);
    expect(first.items.map((i) => i.id)).toEqual(["w1", "w2"]);
    const second = await activityPage(sources(writes, runs), all, parseCursor(first.nextCursor), 1);
    expect(second.items.map((i) => i.id)).toEqual(["r1"]);
    const third = await activityPage(sources(writes, runs), all, parseCursor(second.nextCursor), 1);
    expect(third.items.map((i) => i.id)).toEqual(["w4"]);
  });

  it("asks for no runs when only changes are wanted", async () => {
    const walked = await walk(sources(writes, runs), { source: "all", changesOnly: true }, 3);
    expect(walked).toEqual(["write:w1", "write:w2", "write:w4", "write:w3"]);
  });

  it("leaves connected tools out when only changes are wanted, and still fills the page", async () => {
    const own = writeRow("own", "2026-12-01T08:00:00.000Z");
    const read = writeRow("read", "2026-12-01T09:00:00.000Z");
    read.record.tool = "mail_search";
    const deps = sources([own, read], []);
    expect(await walk(deps, { source: "all", changesOnly: false })).toEqual([
      "write:read",
      "write:own",
    ]);
    const changes = await activityPage(deps, { source: "all", changesOnly: true }, null, 1);
    expect(changes.items.map((i) => i.id)).toEqual(["own"]);
    expect(changes.nextCursor).toBeNull();
  });

  it("filters by where it started: runs follow their source kind", async () => {
    expect(await walk(sources(writes, runs), { source: "email", changesOnly: false })).toEqual([
      "run:r2",
    ]);
    expect(await walk(sources(writes, runs), { source: "task", changesOnly: false })).toEqual([
      "write:w2",
      "run:r1",
      "run:r3",
    ]);
    // A chat has no runs.
    expect(await walk(sources(writes, runs), { source: "chat", changesOnly: false })).toEqual([
      "write:w1",
      "write:w4",
      "write:w3",
    ]);
  });
});
