import { describe, expect, it } from "vitest";
import {
  GET_STARTED_MESSAGE,
  NEW_TASK_HREF,
  STARTERS,
  starterFromSearch,
  withoutStarter,
} from "./starter";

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

  it("keeps the sent message out of the fill-only starters", () => {
    expect(Object.values(STARTERS)).not.toContain(GET_STARTED_MESSAGE);
    expect(GET_STARTED_MESSAGE).toBe("Help me get started with Cameron.");
  });
});
