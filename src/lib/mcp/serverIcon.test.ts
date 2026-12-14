import { describe, expect, it, vi } from "vitest";
import { faviconPages, findServerIcon } from "./serverIcon";
import { identityFromServerInfo, MAX_ICON_BYTES } from "./serverIdentity";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const SERVER = "https://api.example.com/mcp";

type Routes = Record<string, () => Response>;

function fakeFetch(routes: Routes) {
  return vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    const route = routes[url];
    return route ? route() : new Response("missing", { status: 404 });
  }) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
}

const image = (bytes: Uint8Array) => () => new Response(Buffer.from(bytes));
const html = (body: string) => () =>
  new Response(body, { headers: { "content-type": "text/html" } });

describe("findServerIcon", () => {
  it("uses the icon the server declares", async () => {
    const fetchImpl = fakeFetch({ "https://example.com/logo.png": image(PNG) });
    const identity = identityFromServerInfo({ icons: [{ src: "https://example.com/logo.png" }] });
    await expect(findServerIcon(identity, SERVER, fetchImpl)).resolves.toEqual({
      type: "image/png",
      bytes: PNG,
      source: "server",
    });
  });

  it("uses an inline icon without fetching, stdio included", async () => {
    const fetchImpl = fakeFetch({});
    const src = `data:image/png;base64,${Buffer.from(PNG).toString("base64")}`;
    const found = await findServerIcon(
      identityFromServerInfo({ icons: [{ src }] }),
      null,
      fetchImpl,
    );
    expect(found?.type).toBe("image/png");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("never fetches an icon off the server's site", async () => {
    const fetchImpl = fakeFetch({ "https://elsewhere.example/logo.png": image(PNG) });
    const identity = identityFromServerInfo({
      icons: [{ src: "https://elsewhere.example/logo.png" }],
    });
    await findServerIcon(identity, SERVER, fetchImpl);
    const urls = fetchImpl.mock.calls.map((call: unknown[]) => String(call[0]));
    expect(urls.some((u: string) => u.includes("elsewhere.example"))).toBe(false);
  });

  it("refuses bytes that aren't an image, and oversized ones", async () => {
    const big = new Uint8Array(MAX_ICON_BYTES + 1);
    big.set(PNG);
    const fetchImpl = fakeFetch({
      "https://example.com/a.png": () => new Response("<html>not an image</html>"),
      "https://example.com/b.png": image(big),
    });
    const identity = identityFromServerInfo({
      icons: [{ src: "https://example.com/a.png" }, { src: "https://example.com/b.png" }],
    });
    // Falls through to the favicon search, which finds nothing here.
    await expect(findServerIcon(identity, SERVER, fetchImpl)).resolves.toBeNull();
  });

  it("falls back to the site's icon link, then /favicon.ico", async () => {
    const fetchImpl = fakeFetch({
      "https://example.com": html('<link rel="icon" href="/brand.png">'),
      "https://example.com/brand.png": image(PNG),
    });
    const found = await findServerIcon(identityFromServerInfo({}), SERVER, fetchImpl);
    expect(found).toEqual({ type: "image/png", bytes: PNG, source: "favicon" });

    const icoOnly = fakeFetch({
      "https://example.com/favicon.ico": image(new Uint8Array([0, 0, 1, 0, 1, 0, 16, 16])),
    });
    const ico = await findServerIcon(identityFromServerInfo({}), SERVER, icoOnly);
    expect(ico?.type).toBe("image/x-icon");
  });

  it("follows a redirect only while it stays on the site", async () => {
    const fetchImpl = fakeFetch({
      "https://example.com/logo.png": () =>
        new Response(null, { status: 302, headers: { location: "https://www.example.com/l.png" } }),
      "https://www.example.com/l.png": image(PNG),
      "https://example.com/away.png": () =>
        new Response(null, { status: 302, headers: { location: "https://10.0.0.1/l.png" } }),
    });
    const ok = identityFromServerInfo({ icons: [{ src: "https://example.com/logo.png" }] });
    expect((await findServerIcon(ok, SERVER, fetchImpl))?.source).toBe("server");

    const away = identityFromServerInfo({ icons: [{ src: "https://example.com/away.png" }] });
    const result = await findServerIcon(away, SERVER, fetchImpl);
    expect(result?.source).not.toBe("server");
    const urls = fetchImpl.mock.calls.map((call: unknown[]) => String(call[0]));
    expect(urls).not.toContain("https://10.0.0.1/l.png");
  });
});

describe("faviconPages", () => {
  it("tries the website, the site, then the server's host", () => {
    expect(faviconPages(SERVER, "https://example.com/about")).toEqual([
      "https://example.com",
      "https://api.example.com",
    ]);
    expect(faviconPages(SERVER, "https://other.example")).toEqual([
      "https://example.com",
      "https://api.example.com",
    ]);
  });
});
