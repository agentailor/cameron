import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_MAX_CONCURRENT_RUNS,
  DEFAULT_TASK_POLICY,
  TASK_GONE_ERROR,
  noRetriesLeftError,
  createScheduler,
  formatDuration,
  type SchedulerOptions,
} from "./scheduler";
import { FakeClock, MemoryTaskStore, makeTask } from "./testing";
import type { ExecutionContext, ExecutionOutcome, TaskExecutor } from "./types";

const ENABLED_AT = new Date("2026-11-01T00:00:00Z");
const NOW = "2026-11-25T12:00:00Z";

function setup(overrides: Partial<SchedulerOptions> = {}) {
  const store = new MemoryTaskStore();
  const clock = new FakeClock(new Date(NOW));
  const execute = vi.fn<TaskExecutor>(async () => ({ status: "done" }));
  const scheduler = createScheduler({
    tasks: [makeTask()],
    store,
    execute,
    clock,
    sleep: async () => {},
    ...overrides,
  });
  return { store, clock, execute, scheduler };
}

/** An executor that waits until released, and records the context it was given. */
function gate() {
  const contexts: ExecutionContext[] = [];
  const releases: ((o: ExecutionOutcome) => void)[] = [];
  const execute: TaskExecutor = (_task, _run, ctx) => {
    contexts.push(ctx);
    return new Promise((resolve) => releases.push(resolve));
  };
  const releaseAll = () => releases.splice(0).forEach((r) => r({ status: "done" }));
  return { execute, contexts, releaseAll };
}

describe("tick", () => {
  it("runs nothing for a task that isn't enabled", async () => {
    const { scheduler, execute } = setup();
    expect(await scheduler.tick()).toEqual([]);
    expect(execute).not.toHaveBeenCalled();
  });

  it("runs the latest due slot of an enabled task, and records the outcome", async () => {
    const { scheduler, store, execute } = setup();
    store.enable("weekly-digest", ENABLED_AT);

    const started = await scheduler.tick();
    await scheduler.idle();

    expect(started).toHaveLength(1);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(store.runs[0]).toMatchObject({
      taskName: "weekly-digest",
      slot: new Date("2026-11-23T08:00:00Z"),
      trigger: "schedule",
      status: "done",
      attempts: 1,
    });
    expect(store.runs[0].finishedAt).toBeDefined();
  });

  it("never runs the same slot twice", async () => {
    const { scheduler, store, execute } = setup();
    store.enable("weekly-digest", ENABLED_AT);
    await scheduler.tick();
    await scheduler.idle();
    await scheduler.tick();
    await scheduler.idle();
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("two schedulers over one store run a slot once", async () => {
    const a = setup();
    a.store.enable("weekly-digest", ENABLED_AT);
    const b = createScheduler({
      tasks: [makeTask()],
      store: a.store,
      execute: a.execute,
      clock: a.clock,
    });
    await Promise.all([a.scheduler.tick(), b.tick()]);
    await Promise.all([a.scheduler.idle(), b.idle()]);
    expect(a.execute).toHaveBeenCalledTimes(1);
  });

  it("runs the next slot once it comes due", async () => {
    const { scheduler, store, clock, execute } = setup();
    store.enable("weekly-digest", ENABLED_AT);
    await scheduler.tick();
    await scheduler.idle();
    clock.set("2026-11-30T08:00:30Z");
    await scheduler.tick();
    await scheduler.idle();
    expect(execute).toHaveBeenCalledTimes(2);
  });

  it("does not run a slot from before the task was enabled", async () => {
    const { scheduler, store, execute } = setup();
    store.enable("weekly-digest", new Date("2026-11-24T00:00:00Z"));
    await scheduler.tick();
    expect(execute).not.toHaveBeenCalled();
  });

  it("ignores an enabled task that is gone", async () => {
    const { scheduler, store, execute } = setup();
    store.enable("removed-task", ENABLED_AT);
    await scheduler.tick();
    expect(execute).not.toHaveBeenCalled();
  });

  it("uses the default zone for a task that names none", async () => {
    const { scheduler, store } = setup({ defaultTimezone: "Europe/Paris" });
    store.enable("weekly-digest", ENABLED_AT);
    await scheduler.tick();
    await scheduler.idle();
    expect(store.runs[0].slot.toISOString()).toBe("2026-11-23T07:00:00.000Z");
  });

  it("reads the default zone on each tick, so a change applies without a restart", async () => {
    const zone = vi.fn(async () => "Europe/Paris");
    const { scheduler, store } = setup({ defaultTimezone: zone });
    store.enable("weekly-digest", ENABLED_AT);
    await scheduler.tick();
    await scheduler.idle();
    expect(zone).toHaveBeenCalled();
    expect(store.runs[0].slot.toISOString()).toBe("2026-11-23T07:00:00.000Z");
  });
});

describe("overlap", () => {
  it("skips a due slot while the task has a run paused", async () => {
    const { scheduler, store, execute } = setup();
    store.enable("weekly-digest", ENABLED_AT);
    store.seed({
      taskName: "weekly-digest",
      startedAt: new Date("2026-11-16T08:00:00Z"),
      status: "paused",
    });
    expect(await scheduler.tick()).toEqual([]);
    expect(execute).not.toHaveBeenCalled();
  });

  it("runs it anyway when the task's policy allows overlap", async () => {
    const { scheduler, store, execute } = setup({ policy: () => ({ overlap: "allow" }) });
    store.enable("weekly-digest", ENABLED_AT);
    store.seed({
      taskName: "weekly-digest",
      startedAt: new Date("2026-11-16T08:00:00Z"),
      status: "paused",
    });
    await scheduler.tick();
    await scheduler.idle();
    expect(execute).toHaveBeenCalledTimes(1);
  });
});

describe("concurrency", () => {
  const twoTasks = [makeTask(), makeTask({ name: "monthly-review" })];

  it("starts no more than the limit; the rest start on a later tick", async () => {
    const g = gate();
    const { scheduler, store } = setup({
      tasks: twoTasks,
      execute: g.execute,
      maxConcurrentRuns: 1,
    });
    store.enable("weekly-digest", ENABLED_AT);
    store.enable("monthly-review", ENABLED_AT);

    expect(await scheduler.tick()).toHaveLength(1);
    expect(await scheduler.tick()).toEqual([]);
    g.releaseAll();
    await scheduler.idle();
    expect(await scheduler.tick()).toHaveLength(1);
    g.releaseAll();
    await scheduler.idle();
    expect(store.runs.map((r) => r.status)).toEqual(["done", "done"]);
  });

  it("reads the limit on every tick", async () => {
    let limit = 1;
    const g = gate();
    const { scheduler, store } = setup({
      tasks: twoTasks,
      execute: g.execute,
      maxConcurrentRuns: () => limit,
    });
    store.enable("weekly-digest", ENABLED_AT);
    store.enable("monthly-review", ENABLED_AT);
    await scheduler.tick();
    limit = 2;
    expect(await scheduler.tick()).toHaveLength(1);
    g.releaseAll();
    await scheduler.idle();
  });

  it("a limit function returning undefined uses the default", async () => {
    const g = gate();
    const tasks = Array.from({ length: DEFAULT_MAX_CONCURRENT_RUNS + 1 }, (_, i) =>
      makeTask({ name: `task-${i}` }),
    );
    const { scheduler } = setup({ tasks, execute: g.execute, maxConcurrentRuns: () => undefined });
    for (let i = 0; i < DEFAULT_MAX_CONCURRENT_RUNS; i++) await scheduler.runNow(`task-${i}`);
    expect((await scheduler.runNow(`task-${DEFAULT_MAX_CONCURRENT_RUNS}`)).ok).toBe(false);
    g.releaseAll();
    await scheduler.idle();
  });

  it("runNow is busy at the limit", async () => {
    const g = gate();
    const { scheduler } = setup({ execute: g.execute, maxConcurrentRuns: 1 });
    expect((await scheduler.runNow("weekly-digest")).ok).toBe(true);
    expect(await scheduler.runNow("weekly-digest")).toEqual({ ok: false, error: "busy" });
    g.releaseAll();
    await scheduler.idle();
  });
});

describe("timeout", () => {
  it("aborts the attempt and fails the run", async () => {
    const g = gate();
    const { scheduler, store } = setup({ execute: g.execute, policy: () => ({ timeoutMs: 20 }) });
    await scheduler.runNow("weekly-digest");
    await scheduler.idle();
    expect(g.contexts[0].signal.aborted).toBe(true);
    expect(store.runs[0]).toMatchObject({ status: "failed", error: "Timed out after 20 ms." });
  });

  it("drops what an executor that ignored the signal returns later", async () => {
    const g = gate();
    const { scheduler, store } = setup({ execute: g.execute, policy: () => ({ timeoutMs: 20 }) });
    await scheduler.runNow("weekly-digest");
    await scheduler.idle();
    g.releaseAll();
    await new Promise((r) => setTimeout(r, 5));
    expect(store.runs[0].status).toBe("failed");
  });

  it("is never retried", async () => {
    const g = gate();
    const { scheduler, store } = setup({
      execute: g.execute,
      policy: () => ({ timeoutMs: 20, maxRetries: 3 }),
    });
    await scheduler.runNow("weekly-digest");
    await scheduler.idle();
    expect(g.contexts).toHaveLength(1);
    expect(store.runs[0].attempts).toBe(1);
  });
});

describe("retries", () => {
  it("retries a thrown error, passing the earlier attempt's ref", async () => {
    const contexts: ExecutionContext[] = [];
    const { scheduler, store } = setup({
      execute: async (_task, _run, ctx) => {
        contexts.push(ctx);
        if (ctx.attempt === 1) {
          await ctx.attachRef("thread-1");
          throw new Error("429 rate limited");
        }
        return { status: "done" };
      },
    });
    await scheduler.runNow("weekly-digest");
    await scheduler.idle();
    expect(contexts.map((c) => [c.attempt, c.previousRef])).toEqual([
      [1, undefined],
      [2, "thread-1"],
    ]);
    expect(store.runs[0]).toMatchObject({ status: "done", attempts: 2, ref: "thread-1" });
  });

  it("waits longer before each retry", async () => {
    const sleep = vi.fn(async (_ms: number, _signal: AbortSignal) => {});
    const { scheduler } = setup({
      sleep,
      retryDelayMs: 1000,
      policy: () => ({ maxRetries: 2 }),
      execute: async () => {
        throw new Error("flaky");
      },
    });
    await scheduler.runNow("weekly-digest");
    await scheduler.idle();
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([1000, 2000]);
  });

  it("fails once the retries are used up", async () => {
    const execute = vi.fn<TaskExecutor>(async () => {
      throw new Error("still down");
    });
    const { scheduler, store } = setup({ execute });
    await scheduler.runNow("weekly-digest");
    await scheduler.idle();
    expect(execute).toHaveBeenCalledTimes(1 + DEFAULT_TASK_POLICY.maxRetries);
    expect(store.runs[0]).toMatchObject({ status: "failed", error: "still down", attempts: 2 });
  });

  it("does not retry an error the app says isn't retryable", async () => {
    const execute = vi.fn<TaskExecutor>(async () => {
      throw new Error("ran out of steps");
    });
    const { scheduler, store } = setup({ execute, isRetryable: () => false });
    await scheduler.runNow("weekly-digest");
    await scheduler.idle();
    expect(execute).toHaveBeenCalledTimes(1);
    expect(store.runs[0].status).toBe("failed");
  });

  it("does not retry with maxRetries 0", async () => {
    const execute = vi.fn<TaskExecutor>(async () => {
      throw new Error("boom");
    });
    const { scheduler } = setup({ execute, policy: () => ({ maxRetries: 0 }) });
    await scheduler.runNow("weekly-digest");
    await scheduler.idle();
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("an undefined override keeps the default", async () => {
    const execute = vi.fn<TaskExecutor>(async () => {
      throw new Error("boom");
    });
    const { scheduler } = setup({ execute, policy: () => ({ maxRetries: undefined }) });
    await scheduler.runNow("weekly-digest");
    await scheduler.idle();
    expect(execute).toHaveBeenCalledTimes(1 + DEFAULT_TASK_POLICY.maxRetries);
  });
});

describe("recovery after a restart", () => {
  it("continues a run a previous process left running, from its ref", async () => {
    const contexts: ExecutionContext[] = [];
    const { scheduler, store } = setup({
      execute: async (_task, _run, ctx) => {
        contexts.push(ctx);
        return { status: "done" };
      },
    });
    store.seed({
      taskName: "weekly-digest",
      startedAt: new Date("2026-11-25T11:58:00Z"),
      ref: "thread-9",
    });

    const started = await scheduler.tick();
    await scheduler.idle();

    expect(started).toHaveLength(1);
    expect(contexts[0]).toMatchObject({ attempt: 2, previousRef: "thread-9" });
    expect(store.runs[0]).toMatchObject({ status: "done", attempts: 2 });
  });

  it("reports a run it takes over, and only that", async () => {
    const onRecovered = vi.fn();
    const { scheduler, store } = setup({ onRecovered });
    const lastStartedAt = new Date("2026-11-25T11:58:00Z");
    store.enable("weekly-digest", ENABLED_AT);
    store.seed({ taskName: "weekly-digest", startedAt: lastStartedAt });
    store.seed({ taskName: "removed-task", startedAt: lastStartedAt });

    await scheduler.tick();
    await scheduler.idle();
    await scheduler.tick(); // starts the due slot: a new run, not a recovery
    await scheduler.idle();

    expect(onRecovered).toHaveBeenCalledTimes(1);
    expect(onRecovered).toHaveBeenCalledWith(
      expect.objectContaining({ taskName: "weekly-digest", attempts: 2, startedAt: new Date(NOW) }),
      { lastStartedAt },
    );
  });

  it("fails a left-over run whose task is gone", async () => {
    const { scheduler, store, execute } = setup();
    store.seed({ taskName: "removed-task", startedAt: new Date("2026-11-25T11:58:00Z") });
    await scheduler.tick();
    expect(execute).not.toHaveBeenCalled();
    expect(store.runs[0]).toMatchObject({ status: "failed", error: TASK_GONE_ERROR });
  });

  it("recovers within the concurrency limit", async () => {
    const g = gate();
    const { scheduler, store } = setup({ execute: g.execute, maxConcurrentRuns: 1 });
    store.seed({ taskName: "weekly-digest", startedAt: new Date("2026-11-25T11:58:00Z") });
    store.seed({ taskName: "weekly-digest", startedAt: new Date("2026-11-25T11:59:00Z") });
    expect(await scheduler.tick()).toHaveLength(1);
    g.releaseAll();
    await scheduler.idle();
    expect(await scheduler.tick()).toHaveLength(1);
    g.releaseAll();
    await scheduler.idle();
    expect(store.runs.every((r) => r.status === "done")).toBe(true);
  });

  it("two schedulers can't both take over the same run", async () => {
    const a = setup();
    a.store.seed({ taskName: "weekly-digest", startedAt: new Date("2026-11-25T11:58:00Z") });
    const b = createScheduler({
      tasks: [makeTask()],
      store: a.store,
      execute: a.execute,
      clock: a.clock,
    });
    await Promise.all([a.scheduler.tick(), b.tick()]);
    await Promise.all([a.scheduler.idle(), b.idle()]);
    expect(a.execute).toHaveBeenCalledTimes(1);
  });
});

describe("stop", () => {
  it("lets a run that finishes within the grace period finish", async () => {
    const { scheduler, store } = setup();
    await scheduler.runNow("weekly-digest");
    await scheduler.stop(1000);
    expect(store.runs[0].status).toBe("done");
  });

  it("aborts what is still going after the grace period, and leaves it running", async () => {
    const g = gate();
    const { scheduler, store } = setup({ execute: g.execute });
    await scheduler.runNow("weekly-digest");
    await scheduler.stop(10);
    expect(g.contexts[0].signal.aborted).toBe(true);
    expect(store.runs[0].status).toBe("running");
  });
});

describe("execution", () => {
  it("records a pause with its reason", async () => {
    const { scheduler, store } = setup({
      execute: async () => ({ status: "paused", reason: "approval" }),
    });
    await scheduler.runNow("weekly-digest");
    await scheduler.idle();
    expect(store.runs[0]).toMatchObject({ status: "paused", pauseReason: "approval" });
  });

  it("refuses an unknown task", async () => {
    const { scheduler } = setup();
    expect(await scheduler.runNow("nope")).toEqual({ ok: false, error: "unknown_task" });
  });
});

describe("update", () => {
  it("resumes a paused run and settles it", async () => {
    const { scheduler, store } = setup({
      execute: async () => ({ status: "paused", reason: "approval" }),
    });
    await scheduler.runNow("weekly-digest");
    await scheduler.idle();
    expect(await scheduler.update("run-1", { status: "running" })).toBe(true);
    expect(await scheduler.update("run-1", { status: "done" })).toBe(true);
    expect(store.runs[0].status).toBe("done");
  });

  it("refuses to move a finished run", async () => {
    const { scheduler } = setup();
    await scheduler.runNow("weekly-digest");
    await scheduler.idle();
    expect(await scheduler.update("run-1", { status: "running" })).toBe(false);
  });
});

describe("formatDuration", () => {
  it("uses the largest whole unit", () => {
    expect(formatDuration(600_000)).toBe("10 min");
    expect(formatDuration(30_000)).toBe("30 s");
    expect(formatDuration(20)).toBe("20 ms");
  });
});

describe("review fixes", () => {
  const LEFT_AT = new Date("2026-11-25T11:58:00Z");

  it("fails a left-over run that has no retries left instead of restarting it", async () => {
    const { scheduler, store, execute } = setup();
    store.seed({ taskName: "weekly-digest", startedAt: LEFT_AT, attempts: 2 });
    await scheduler.tick();
    expect(execute).not.toHaveBeenCalled();
    expect(store.runs[0]).toMatchObject({ status: "failed", error: noRetriesLeftError(2) });
  });

  it("a run that keeps killing the process is restarted once, then failed", async () => {
    const g = gate();
    const store = new MemoryTaskStore();
    const clock = new FakeClock(new Date(NOW));
    store.seed({ taskName: "weekly-digest", startedAt: LEFT_AT });
    const first = createScheduler({ tasks: [makeTask()], store, execute: g.execute, clock });
    expect(await first.tick()).toHaveLength(1); // attempt 2, which then "dies" with the process

    clock.set("2026-11-25T12:05:00Z");
    const second = createScheduler({ tasks: [makeTask()], store, execute: g.execute, clock });
    expect(await second.tick()).toEqual([]);
    expect(store.runs[0]).toMatchObject({ status: "failed", error: noRetriesLeftError(2) });
  });

  it("an attempt a graceful stop interrupted isn't counted", async () => {
    const g = gate();
    const store = new MemoryTaskStore();
    const clock = new FakeClock(new Date(NOW));
    const opts = { tasks: [makeTask()], store, clock, policy: () => ({ maxRetries: 0 }) };
    const first = createScheduler({ ...opts, execute: g.execute });
    await first.runNow("weekly-digest");
    await first.stop(10);
    expect(store.runs[0]).toMatchObject({ status: "running", attempts: 0 });

    clock.set("2026-11-25T12:05:00Z");
    const execute = vi.fn<TaskExecutor>(async () => ({ status: "done" }));
    const second = createScheduler({ ...opts, execute });
    expect(await second.tick()).toHaveLength(1);
    await second.idle();
    expect(execute.mock.calls[0][2].attempt).toBe(1);
    expect(store.runs[0]).toMatchObject({ status: "done", attempts: 1 });
  });

  it("stop then start on the same scheduler recovers the run stop() aborted", async () => {
    let calls = 0;
    const g = gate();
    const execute: TaskExecutor = (task, run, ctx) =>
      ++calls === 1 ? g.execute(task, run, ctx) : Promise.resolve({ status: "done" });
    const { scheduler, store } = setup({ execute, intervalMs: 60_000 });
    await scheduler.runNow("weekly-digest");
    await scheduler.stop(10);
    expect(store.runs[0].status).toBe("running");

    scheduler.start();
    await scheduler.tick();
    await scheduler.stop();
    expect(calls).toBe(2);
    expect(store.runs[0].status).toBe("done");
  });

  it("a non-numeric concurrency limit falls back to the default", async () => {
    const g = gate();
    const tasks = Array.from({ length: DEFAULT_MAX_CONCURRENT_RUNS + 1 }, (_, i) =>
      makeTask({ name: `task-${i}` }),
    );
    const { scheduler } = setup({ tasks, execute: g.execute, maxConcurrentRuns: NaN });
    for (let i = 0; i < DEFAULT_MAX_CONCURRENT_RUNS; i++) {
      expect((await scheduler.runNow(`task-${i}`)).ok).toBe(true);
    }
    expect(await scheduler.runNow(`task-${DEFAULT_MAX_CONCURRENT_RUNS}`)).toEqual({
      ok: false,
      error: "busy",
    });
    g.releaseAll();
    await scheduler.idle();
  });

  it.each([Infinity, 2 ** 40, NaN, -5])(
    "a timeout of %s doesn't fail the attempt at once",
    async (timeoutMs) => {
      const { scheduler, store } = setup({
        policy: () => ({ timeoutMs }),
        execute: () => new Promise((r) => setTimeout(() => r({ status: "done" }), 15)),
      });
      await scheduler.runNow("weekly-digest");
      await scheduler.idle();
      expect(store.runs[0].status).toBe("done");
    },
  );
});
