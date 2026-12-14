# What a server says about itself (titles and icons)

The Connections page shows each MCP server with its own picture and name. Cameron saves them
when it connects; the page never reaches a server itself.

## Where they come from

When Cameron connects (the agent's call, the tools list on the page, the catalog refresh after a
save or a sign-in), the server's initialize result carries `serverInfo`: a `title`, a
`description`, a `websiteUrl` and `icons` (MCP's `Implementation`). The connector hands it to
`recordServerIdentity` (`src/lib/mcp/recordIdentity.ts`), detached, so it never delays or fails a
connection.

The icon, in this order (`findServerIcon`, `src/lib/mcp/serverIcon.ts`):

1. **The icons the server declares**, light-theme first, then the largest.
2. **Its site's own icon**: the `<link rel="apple-touch-icon">` / `<link rel="icon">` of its
   website, of its site's home page (`api.example.com` → `example.com`) and of its own host,
   then `/favicon.ico` there.
3. **Nothing**: the page draws a letter tile in a colour fixed by the name (`ServerIcon`).

A stdio server has no site: only an inline (`data:image/…`) icon is used for it.

## Untrusted, so

- **Text** (title, description) is trimmed, stripped of control characters and bidi overrides,
  and capped (80 and 300 characters). The page always shows the name the owner gave the server
  beside the title, so a server calling itself something else can't pass as it.
- **Fetching** is https only, on the server's own site (`mayFetchFor`: same registrable domain,
  approximated without the public suffix list), each redirect checked again, at most 3, no
  credentials, 5 s per request, 64 KB per icon and 256 KB per page. A server can't make Cameron
  fetch another site or a private address it names.
- **Bytes** must really be an image (`sniffIcon`: PNG, JPEG, GIF, WebP, ICO or SVG); the type
  stored and served is the sniffed one, never the server's claim.
- **Serving** is Cameron's own `GET /api/mcp-servers/{id}/icon` (owner only), with `nosniff` and
  the stored-file CSP (`default-src 'none'; sandbox`, see
  [REQUEST_HARDENING.md](REQUEST_HARDENING.md#the-content-security-policy)), so an SVG opened in a
  tab runs nothing. `img-src` stays `'self' data: blob:`.

## Storage

`mcp_server_identity` (migration `0029`), one row per server, deleted with it; the only seam is
`mcpServerIdentityRepository`. Not granted to `cameron_analytics`. `info_hash` fingerprints what
the server sent plus its URL or command: an unchanged server writes nothing, and a server without
an icon is looked at again once a day (`ICON_RETRY_MS`), not on every connect.

The API adds `serverTitle`, `serverDescription`, `websiteUrl` and `iconUrl` to each server
(`toPublicServer`); `iconUrl` carries `?v=<when it changed>`, so the browser can cache it for a
week and still see a new icon at once.
