import { beforeEach, describe, expect, it, vi } from "vitest";

const execute = vi.fn();
vi.mock("@/lib/database/db", () => ({ db: { execute: (...args: unknown[]) => execute(...args) } }));

const { databaseAnswers } = await import("./healthRepository");

beforeEach(() => {
  execute.mockReset();
});

describe("databaseAnswers", () => {
  it("is true when the query returns", async () => {
    execute.mockResolvedValue({ rows: [] });
    await expect(databaseAnswers(100)).resolves.toBe(true);
  });

  it("is false when the query fails, without throwing", async () => {
    execute.mockRejectedValue(new Error("ECONNREFUSED"));
    await expect(databaseAnswers(100)).resolves.toBe(false);
  });

  it("is false when the database doesn't answer in time", async () => {
    execute.mockReturnValue(new Promise(() => {}));
    await expect(databaseAnswers(20)).resolves.toBe(false);
  });
});
