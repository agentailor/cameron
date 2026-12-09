import { beforeEach, describe, expect, it, vi } from "vitest";
import { CAMERON_RELEASE } from "@/lib/version";

const databaseAnswers = vi.fn();
vi.mock("@/lib/repositories/healthRepository", () => ({
  databaseAnswers: (ms: number) => databaseAnswers(ms),
}));

import { GET } from "./route";

describe("GET /api/health", () => {
  beforeEach(() => databaseAnswers.mockReset());

  it("returns the release running beside ok", async () => {
    databaseAnswers.mockResolvedValue(true);
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, version: CAMERON_RELEASE });
  });

  it("still names the release when the database does not answer", async () => {
    databaseAnswers.mockResolvedValue(false);
    const res = await GET();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false, version: CAMERON_RELEASE });
  });
});
