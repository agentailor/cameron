import { describe, expect, it } from "vitest";
import { claimThread, isThreadRunning } from "./runClaims";

describe("claimThread", () => {
  it("gives a thread to one run at a time", () => {
    const release = claimThread("t1");
    expect(release).not.toBeNull();
    expect(claimThread("t1")).toBeNull();
    expect(isThreadRunning("t1")).toBe(true);
    release!();
    expect(isThreadRunning("t1")).toBe(false);
  });

  it("keeps threads independent", () => {
    const a = claimThread("a")!;
    const b = claimThread("b");
    expect(b).not.toBeNull();
    a();
    expect(isThreadRunning("b")).toBe(true);
    b!();
  });

  it("never frees the next run's claim when released twice", () => {
    const first = claimThread("t2")!;
    first();
    const second = claimThread("t2")!;
    first();
    expect(isThreadRunning("t2")).toBe(true);
    second();
  });
});
