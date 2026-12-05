import { readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { PUBLIC_PATHS } from "@/proxy";

/**
 * Pins the second layer of sign-in: every route handler calls `requireOwner` and every server page
 * `requireOwnerPage`, unless listed here with its reason. A new route fails until it does one or
 * the other. docs/SIGN_IN.md ("What stays open").
 */

const APP = join(import.meta.dirname, "..", "..", "app");

/** Route files (relative to src/app) reachable without a session, and why. */
const OPEN_ROUTES: Record<string, string> = {
  "api/health/route.ts": "liveness for compose and monitors; says nothing about the data",
  "api/mcp/oauth/callback/route.ts":
    "an MCP server's OAuth redirect; bound to the single-use state Cameron stored for that server",
  "api/auth/sign-in/route.ts": "starts the owner's sign-in",
  "api/auth/callback/route.ts":
    "the provider's redirect back; checks state, nonce and the owner list",
};

/** Pages and layouts that don't check, and why. */
const OPEN_PAGES: Record<string, string> = {
  "layout.tsx": "the root layout: wraps /sign-in too",
  "sign-in/page.tsx": "the sign-in page itself",
};

const HANDLER =
  /^export\s+(?:async\s+)?(?:function\s+|const\s+)(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/gm;

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? walk(path) : [path];
  });
}

const files = walk(APP).map((path) => ({
  path,
  rel: relative(APP, path).split(sep).join("/"),
  source: readFileSync(path, "utf8"),
}));

/** Each exported handler's source, from its export to the next top-level export. */
function handlers(source: string): { method: string; body: string }[] {
  const starts = [...source.matchAll(HANDLER)];
  return starts.map((match, i) => {
    const end = source.slice(match.index! + 1).search(/^export\s/m);
    const stop = end === -1 ? source.length : match.index! + 1 + end;
    const next = starts[i + 1]?.index ?? source.length;
    return { method: match[1], body: source.slice(match.index!, Math.min(stop, next)) };
  });
}

const routes = files.filter((f) => f.rel.endsWith("route.ts"));

describe("route protection", () => {
  it("finds the routes", () => {
    expect(routes.length).toBeGreaterThan(20);
  });

  for (const route of routes) {
    if (OPEN_ROUTES[route.rel]) continue;
    it(`${route.rel} checks the owner in every handler`, () => {
      const found = handlers(route.source);
      expect(found.length, "no exported handler found").toBeGreaterThan(0);
      for (const { method, body } of found) {
        expect(body, `${method} must call requireOwner()`).toMatch(/await requireOwner\(\)/);
      }
    });
  }

  it("every open route exists and is open in the proxy too", () => {
    for (const rel of Object.keys(OPEN_ROUTES)) {
      expect(routes.map((r) => r.rel)).toContain(rel);
      const path = `/${rel.replace(/\/route\.ts$/, "")}`;
      expect(PUBLIC_PATHS as readonly string[]).toContain(path);
    }
  });

  it("the proxy opens nothing the handlers don't", () => {
    const open = new Set([
      ...Object.keys(OPEN_ROUTES).map((r) => `/${r.replace(/\/route\.ts$/, "")}`),
      ...Object.keys(OPEN_PAGES)
        .filter((p) => p.endsWith("page.tsx"))
        .map((p) => `/${p.replace(/\/?page\.tsx$/, "")}`),
    ]);
    expect([...PUBLIC_PATHS].sort()).toEqual([...open].sort());
  });
});

describe("page protection", () => {
  const pages = files.filter((f) => /(^|\/)(page|layout)\.tsx$/.test(f.rel));

  for (const page of pages) {
    if (OPEN_PAGES[page.rel]) continue;
    const isClient = /^\s*["']use client["']/.test(page.source);
    it(`${page.rel} is behind the owner check`, () => {
      if (isClient) {
        // A client page can't check; the (app) layout above it does.
        expect(page.rel.startsWith("(app)/"), "a client page must live under (app)").toBe(true);
      } else {
        expect(page.source).toMatch(/await requireOwnerPage\(\)/);
      }
    });
  }

  it("every open page exists", () => {
    for (const rel of Object.keys(OPEN_PAGES)) expect(pages.map((p) => p.rel)).toContain(rel);
  });
});
