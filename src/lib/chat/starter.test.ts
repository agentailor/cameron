import { describe, expect, it } from "vitest";
import { NEW_TASK_HREF, starterFromSearch, withoutStarter } from "./starter";

describe("starter", () => {
  it("maps a known name to its text", () => {
    expect(starterFromSearch("?starter=new-task")).toBe("I'd like a new task: ");
    expect(starterFromSearch(NEW_TASK_HREF.slice(1))).toBe("I'd like a new task: ");
  });

  it("ignores unknown names, none, and inherited keys", () => {
    expect(starterFromSearch("?starter=anything")).toBeNull();
    expect(starterFromSearch("?starter=toString")).toBeNull();
    expect(starterFromSearch("")).toBeNull();
  });

  it("strips only the param", () => {
    expect(withoutStarter("/", "?starter=new-task")).toBe("/");
    expect(withoutStarter("/", "?a=1&starter=new-task", "#x")).toBe("/?a=1#x");
  });
});
