import { describe, expect, it } from "vitest";
import {
  BACKOFF_BASE_MS,
  BACKOFF_MAX_MS,
  FAILURE_MEMORY_MS,
  FREE_FAILURES,
  MAX_STARTS_PER_WINDOW,
  SignInLimiter,
  START_WINDOW_MS,
} from "./rateLimit";

const T = 1_000_000;

describe("SignInLimiter", () => {
  it("lets the first failures through, then backs off, doubling", () => {
    const l = new SignInLimiter();
    for (let i = 0; i < FREE_FAILURES; i++) l.fail("k", T);
    expect(l.check("k", T)).toEqual({ ok: true });
    l.fail("k", T);
    expect(l.check("k", T + BACKOFF_BASE_MS - 1)).toMatchObject({ ok: false });
    expect(l.check("k", T + BACKOFF_BASE_MS)).toEqual({ ok: true });
    l.fail("k", T);
    expect(l.check("k", T + 2 * BACKOFF_BASE_MS - 1)).toMatchObject({ ok: false });
  });

  it("caps the wait", () => {
    const l = new SignInLimiter();
    for (let i = 0; i < 30; i++) l.fail("k", T);
    expect(l.check("k", T + BACKOFF_MAX_MS - 1)).toMatchObject({ ok: false });
    expect(l.check("k", T + BACKOFF_MAX_MS)).toEqual({ ok: true });
  });

  it("refuses starts while backing off", () => {
    const l = new SignInLimiter();
    for (let i = 0; i <= FREE_FAILURES; i++) l.fail("k", T);
    expect(l.start("k", T + 1)).toMatchObject({ ok: false });
  });

  it("limits starts per window", () => {
    const l = new SignInLimiter();
    for (let i = 0; i < MAX_STARTS_PER_WINDOW; i++) expect(l.start("k", T).ok).toBe(true);
    const refused = l.start("k", T + 10);
    expect(refused).toEqual({ ok: false, retryAfterMs: START_WINDOW_MS - 10, firstRefusal: true });
    expect(l.start("k", T + START_WINDOW_MS).ok).toBe(true);
  });

  it("flags only the first refusal of a block, so the log isn't flooded", () => {
    const l = new SignInLimiter();
    for (let i = 0; i <= FREE_FAILURES; i++) l.fail("k", T);
    expect(l.check("k", T)).toMatchObject({ firstRefusal: true });
    expect(l.check("k", T)).toMatchObject({ firstRefusal: false });
    l.fail("k", T + BACKOFF_BASE_MS);
    expect(l.check("k", T + BACKOFF_BASE_MS)).toMatchObject({ firstRefusal: true });
  });

  it("keeps keys apart", () => {
    const l = new SignInLimiter();
    for (let i = 0; i <= FREE_FAILURES; i++) l.fail("a", T);
    expect(l.check("a", T).ok).toBe(false);
    expect(l.check("b", T).ok).toBe(true);
  });

  it("forgets failures after a sign-in or a quiet hour", () => {
    const l = new SignInLimiter();
    for (let i = 0; i < FREE_FAILURES; i++) l.fail("k", T);
    l.succeed("k");
    l.fail("k", T);
    expect(l.check("k", T).ok).toBe(true);

    const m = new SignInLimiter();
    for (let i = 0; i < FREE_FAILURES; i++) m.fail("k", T);
    m.fail("k", T + FAILURE_MEMORY_MS);
    expect(m.check("k", T + FAILURE_MEMORY_MS).ok).toBe(true);
  });
});
