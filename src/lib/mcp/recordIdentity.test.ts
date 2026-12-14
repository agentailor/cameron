import { beforeEach, describe, expect, it, vi } from "vitest";
import { MCPServerType, type MCPServer } from "@/types/mcp";

const repo = vi.hoisted(() => ({ get: vi.fn(), upsert: vi.fn() }));
const icons = vi.hoisted(() => ({ findServerIcon: vi.fn() }));
vi.mock("@/lib/repositories/mcpServerIdentityRepository", () => repo);
vi.mock("./serverIcon", () => icons);

import { ICON_RETRY_MS, needsUpdate, recordServerIdentity } from "./recordIdentity";

const server = {
  id: "s1",
  name: "example",
  type: MCPServerType.http,
  url: "https://api.example.com/mcp",
} as MCPServer;

const PNG = new Uint8Array([0x89, 0x50]);

beforeEach(() => {
  repo.get.mockReset();
  repo.upsert.mockReset();
  icons.findServerIcon.mockReset();
});

describe("recordServerIdentity", () => {
  it("saves the title and the icon found on the first connect", async () => {
    repo.get.mockResolvedValue(null);
    icons.findServerIcon.mockResolvedValue({ type: "image/png", bytes: PNG, source: "server" });
    await recordServerIdentity(server, { name: "example", title: "Example", version: "1" });
    expect(icons.findServerIcon).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Example" }),
      "https://api.example.com/mcp",
    );
    expect(repo.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        serverId: "s1",
        title: "Example",
        iconType: "image/png",
        iconData: PNG,
        iconSource: "server",
      }),
    );
  });

  it("writes nothing when nothing changed", async () => {
    repo.get.mockResolvedValue(null);
    icons.findServerIcon.mockResolvedValue({ type: "image/png", bytes: PNG, source: "server" });
    await recordServerIdentity(server, { name: "example", title: "Example", version: "1" });
    const saved = repo.upsert.mock.calls[0][0];
    repo.get.mockResolvedValue({ ...saved, iconCheckedAt: new Date() });
    repo.upsert.mockClear();
    icons.findServerIcon.mockClear();

    await recordServerIdentity(server, { name: "example", title: "Example", version: "1" });
    expect(icons.findServerIcon).not.toHaveBeenCalled();
    expect(repo.upsert).not.toHaveBeenCalled();
  });

  it("never throws, so a connection can't fail on it", async () => {
    repo.get.mockRejectedValue(new Error("database down"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(recordServerIdentity(server, undefined)).resolves.toBeUndefined();
    warn.mockRestore();
  });
});

describe("needsUpdate", () => {
  const now = Date.now();
  it("updates when what the server sent changed", () => {
    expect(needsUpdate(null, "h1", now)).toBe(true);
    expect(
      needsUpdate(
        { infoHash: "h0", iconType: "image/png", iconCheckedAt: new Date(now) },
        "h1",
        now,
      ),
    ).toBe(true);
  });

  it("looks for a missing icon again once a day, not on every connect", () => {
    const fresh = { infoHash: "h1", iconType: null, iconCheckedAt: new Date(now - 1000) };
    const stale = { ...fresh, iconCheckedAt: new Date(now - ICON_RETRY_MS) };
    expect(needsUpdate(fresh, "h1", now)).toBe(false);
    expect(needsUpdate(stale, "h1", now)).toBe(true);
  });
});
