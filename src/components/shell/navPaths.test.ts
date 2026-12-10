import { describe, expect, it } from "vitest";
import {
  isActivityPath,
  isConnectionsPath,
  isEmailPath,
  isHomePath,
  isTasksPath,
} from "./navPaths";

describe("navPaths", () => {
  it("treats a chat thread as Home", () => {
    expect(isHomePath("/")).toBe(true);
    expect(isHomePath("/thread/abc")).toBe(true);
    expect(isHomePath("/tasks")).toBe(false);
  });

  it("matches a page and its children, not a lookalike", () => {
    expect(isActivityPath("/activity")).toBe(true);
    expect(isActivityPath("/activityx")).toBe(false);
    expect(isTasksPath("/tasks/runs/1")).toBe(true);
    expect(isTasksPath("/tasksx")).toBe(false);
  });

  it("marks Connections only on its own settings section", () => {
    expect(isConnectionsPath("/settings/connections")).toBe(true);
    expect(isConnectionsPath("/settings/model")).toBe(false);
    expect(isEmailPath("/settings/email")).toBe(true);
    expect(isEmailPath("/settings/emailx")).toBe(false);
  });
});
