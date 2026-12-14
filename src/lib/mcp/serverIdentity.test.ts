import { describe, expect, it } from "vitest";
import {
  MAX_TITLE_CHARS,
  decodeDataIcon,
  fingerprint,
  iconLinksIn,
  identityFromServerInfo,
  mayFetchFor,
  rankIcons,
  siteOf,
  sniffIcon,
} from "./serverIdentity";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);

describe("identityFromServerInfo", () => {
  it("keeps the title, description, https website and icons", () => {
    const identity = identityFromServerInfo({
      name: "example-mcp",
      title: "Example",
      version: "1.2.0",
      description: "Your wealth.",
      websiteUrl: "https://example.com",
      icons: [{ src: "https://example.com/icon.png", sizes: ["64x64"], theme: "light" }],
    });
    expect(identity).toEqual({
      title: "Example",
      description: "Your wealth.",
      websiteUrl: "https://example.com/",
      version: "1.2.0",
      icons: [
        {
          src: "https://example.com/icon.png",
          mimeType: undefined,
          sizes: ["64x64"],
          theme: "light",
        },
      ],
    });
  });

  it("treats everything as untrusted: control characters, bidi overrides, length", () => {
    const identity = identityFromServerInfo({
      title: "Goo‮gle\nDrive\u0000" + "x".repeat(200),
      websiteUrl: "http://plain.example.com",
      icons: [{ nope: true }, "string", { src: "" }],
    });
    expect(identity.title).not.toMatch(/[\u0000-\u001f‮]/);
    expect(identity.title!.length).toBeLessThanOrEqual(MAX_TITLE_CHARS);
    expect(identity.websiteUrl).toBeNull();
    expect(identity.icons).toEqual([]);
  });

  it("is empty for a server that sends nothing", () => {
    expect(identityFromServerInfo(undefined)).toEqual({
      title: null,
      description: null,
      websiteUrl: null,
      version: null,
      icons: [],
    });
  });
});

describe("rankIcons", () => {
  it("prefers a light-page icon, then the largest", () => {
    const ranked = rankIcons([
      { src: "dark", sizes: ["512x512"], theme: "dark" },
      { src: "small", sizes: ["16x16"] },
      { src: "big", sizes: ["16x16", "128x128"] },
      { src: "svg", sizes: ["any"] },
    ]);
    expect(ranked.map((i) => i.src)).toEqual(["svg", "big", "small", "dark"]);
  });
});

describe("siteOf and mayFetchFor", () => {
  it("groups hosts by site", () => {
    expect(siteOf("api.example.com")).toBe("example.com");
    expect(siteOf("drivemcp.googleapis.com")).toBe("googleapis.com");
    expect(siteOf("mcp.shop.co.uk")).toBe("shop.co.uk");
    expect(siteOf("localhost")).toBe("localhost");
    expect(siteOf("10.0.0.5")).toBe("10.0.0.5");
  });

  it("allows only https on the server's own site", () => {
    const server = "https://api.example.com/mcp";
    expect(mayFetchFor("https://example.com/favicon.ico", server)).toBe(true);
    expect(mayFetchFor("https://cdn.example.com/i.png", server)).toBe(true);
    expect(mayFetchFor("http://example.com/favicon.ico", server)).toBe(false);
    expect(mayFetchFor("https://evil.example/i.png", server)).toBe(false);
    expect(mayFetchFor("https://169.254.169.254/latest", server)).toBe(false);
    expect(mayFetchFor("https://user:pw@example.com/i.png", server)).toBe(false);
    expect(mayFetchFor("not a url", server)).toBe(false);
  });

  it("never fetches for a stdio server", () => {
    expect(mayFetchFor("https://example.com/i.png", null)).toBe(false);
  });
});

describe("sniffIcon", () => {
  it("reads the type from the bytes", () => {
    expect(sniffIcon(PNG)).toBe("image/png");
    expect(sniffIcon(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(sniffIcon(new Uint8Array([0, 0, 1, 0, 1, 0]))).toBe("image/x-icon");
    expect(sniffIcon(new TextEncoder().encode(' <?xml version="1.0"?><svg/>'))).toBe(
      "image/svg+xml",
    );
  });

  it("refuses anything else, HTML included", () => {
    expect(sniffIcon(new TextEncoder().encode("<!doctype html><html>"))).toBeNull();
    expect(sniffIcon(new Uint8Array([]))).toBeNull();
  });
});

describe("decodeDataIcon", () => {
  it("decodes base64 and plain image data URLs", () => {
    const b64 = `data:image/png;base64,${Buffer.from(PNG).toString("base64")}`;
    expect(decodeDataIcon(b64)).toEqual(PNG);
    expect(new TextDecoder().decode(decodeDataIcon("data:image/svg+xml,%3Csvg%2F%3E")!)).toBe(
      "<svg/>",
    );
  });

  it("refuses data URLs that aren't images", () => {
    expect(decodeDataIcon("data:text/html;base64,PGgxPg==")).toBeNull();
  });
});

describe("iconLinksIn", () => {
  it("finds icon links, apple-touch-icon first, resolved against the page", () => {
    const html = `<head>
      <link rel="stylesheet" href="/s.css">
      <link rel="icon" type="image/png" href="/favicon-32.png">
      <link href="https://cdn.example.com/apple.png" rel="apple-touch-icon">
    </head>`;
    expect(iconLinksIn(html, "https://example.com")).toEqual([
      "https://cdn.example.com/apple.png",
      "https://example.com/favicon-32.png",
    ]);
  });
});

describe("fingerprint", () => {
  it("is stable and changes with its input", () => {
    expect(fingerprint({ a: 1 })).toBe(fingerprint({ a: 1 }));
    expect(fingerprint({ a: 1 })).not.toBe(fingerprint({ a: 2 }));
  });
});
