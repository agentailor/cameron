import { expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-nonce": "n0nce" }) }));
vi.mock("@/lib/auth/requireOwner", () => ({ requireOwner: async () => ({ ok: true }) }));

// The viewer's script runs on Cameron's origin, so the CDN must never choose its version.
it("loads the viewer's script at an exact version, with the nonce", async () => {
  const { GET } = await import("./route");
  const html = await (await GET()).text();
  const external = [...html.matchAll(/<script[^>]*\bsrc="([^"]+)"[^>]*>/g)];
  expect(external).toHaveLength(1);
  expect(external[0][1]).toMatch(
    /^https:\/\/cdn\.jsdelivr\.net\/npm\/@scalar\/api-reference@\d+\.\d+\.\d+\//,
  );
  expect(external[0][0]).toContain('nonce="n0nce"');
});
