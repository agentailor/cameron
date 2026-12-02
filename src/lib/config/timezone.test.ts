import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/repositories/configRepository", () => ({ get: vi.fn() }));

const configRepo = await import("@/lib/repositories/configRepository");
const { ownerTimezone } = await import("./timezone");
const { serverTimezone } = await import("./catalog");

const entry = (value: string) => ({ key: "timezone", value, updatedAt: new Date() });

describe("ownerTimezone", () => {
  it("is the owner's setting when set", async () => {
    vi.mocked(configRepo.get).mockResolvedValue(entry("Europe/Paris"));
    expect(await ownerTimezone()).toEqual({ timezone: "Europe/Paris", isSet: true });
  });

  it("falls back to the server's zone when unset, or when a stored value isn't a zone", async () => {
    vi.mocked(configRepo.get).mockResolvedValue(null);
    expect(await ownerTimezone()).toEqual({ timezone: serverTimezone(), isSet: false });
    vi.mocked(configRepo.get).mockResolvedValue(entry("CET"));
    expect(await ownerTimezone()).toEqual({ timezone: serverTimezone(), isSet: false });
  });
});
