import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { releaseFromSource, tagProblem } from "./check-release-tag.mjs";

const source = readFileSync(new URL("../src/lib/version.ts", import.meta.url), "utf8");

describe("release tag check", () => {
  it("reads the real CAMERON_RELEASE", () => {
    expect(releaseFromSource(source)).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it("accepts v + the release", () => {
    expect(tagProblem("v11.0.1", "11.0.1")).toBeNull();
  });

  it("fails when the tag and the release differ", () => {
    expect(tagProblem("v11.0.2", "11.0.1")).toMatch(/expected "v11\.0\.1"/);
    expect(tagProblem("11.0.1", "11.0.1")).not.toBeNull();
    expect(tagProblem("v11.0.1-rc1", "11.0.1")).not.toBeNull();
  });

  it("fails when the release can't be read", () => {
    expect(releaseFromSource("export const OTHER = 1;")).toBeNull();
    expect(tagProblem("v11.0.1", null)).toMatch(/no CAMERON_RELEASE/);
  });

  it("holds for the checked-in version when the tag matches it", () => {
    const release = releaseFromSource(source);
    expect(tagProblem(`v${release}`, release)).toBeNull();
    expect(tagProblem(`v${release}.1`, release)).not.toBeNull();
  });
});
