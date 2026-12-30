# Request hardening

Sign-in ([SIGN_IN.md](SIGN_IN.md)) decides _who_ may use Cameron. This page covers what else stands
between a request and your data: where a request that changes something may come from, the
headers every response carries, and two features that are off on a hosted install.

Most of it runs in the proxy (`src/proxy.ts`), before any route handler.

## Same-origin `/api`

A request that changes something is refused with `403 {"error":"cross_origin"}` unless it comes
from Cameron's own pages:

- **Which requests**: every `/api` request whose method isn't `GET` or `HEAD`, and the chat
  stream's `GET /api/agent/stream` when it carries `decisions=`, `answers=` or `questions=`,
  because that GET resumes a paused chat (`needsSameOrigin` in `src/lib/security/sameOrigin.ts`).
- **The rule** (`checkSameOrigin`): the browser's `Sec-Fetch-Site` header must be
  `same-origin`. A browser that doesn't send it must send an `Origin` equal to
  `CAMERON_APP_URL`'s. A request with neither is refused: it can't show where it came from.
  `same-site` is refused too: another app on a sibling subdomain is not Cameron.

Why it matters even with `SameSite=Lax` cookies: in development without sign-in there is no
cookie at all, so a page on any site could otherwise post to `http://localhost:3100/api/...` or
load an `<img src=".../api/agent/stream?decisions=...">` and approve a write. With sign-in, it is a
second, independent layer.

**Why in the proxy, not in `requireOwner()`**: the proxy sees the request's method, headers and
query before any handler parses a body, and it covers every `/api` path, the open ones included
(the sign-in form's POST). `requireOwner()` takes no request (it reads `next/headers`), so it
would need the method passed in by every handler, and a forgotten one would be silently open. The
session check stays in every handler; this check needs no database, so the proxy is enough.

### What is exempt

Nothing. The list exists, `CROSS_ORIGIN_PATHS` in `src/proxy.ts` next to `PUBLIC_PATHS`, so an
exemption has one place to go, with its reason here:

| Path                      | Needs an exemption? | Why                                                                        |
| ------------------------- | ------------------- | -------------------------------------------------------------------------- |
| `/api/health`             | no                  | `GET` only.                                                                |
| `/api/auth/callback`      | no                  | The provider redirects back with a `GET` (Cameron never asks `form_post`). |
| `/api/mcp/oauth/callback` | no                  | An MCP server's OAuth redirect: a `GET`.                                   |
| `/api/auth/sign-in`       | no                  | A form `POST` from `/sign-in`, Cameron's own page: `same-origin`.          |

### Development

`pnpm dev` works on `localhost:3100` and `127.0.0.1:3100` alike: browsers send `Sec-Fetch-Site:
same-origin` either way, so the `Origin` fallback (which compares with `CAMERON_APP_URL`,
`http://localhost:3100` by default) is never reached. A script without these headers (curl) gets
`403` on unsafe methods; add `-H "Sec-Fetch-Site: same-origin"` when testing by hand.

## Security headers

The proxy sets them on every response it handles, its own `401`/`403`/redirects included.
`next.config.ts` sets the fixed ones on everything else (build assets). Values live in
`src/lib/security/headers.ts`.

| Header                      | Value                                                          | Why                                                                                                                                                                                                         |
| --------------------------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Content-Security-Policy`   | below                                                          | Limits what a page can load and run.                                                                                                                                                                        |
| `X-Frame-Options`           | `DENY`                                                         | No framing (older browsers; CSP's `frame-ancestors 'none'` is the modern one). An approval button in a hidden frame is clickjacking.                                                                        |
| `X-Content-Type-Options`    | `nosniff`                                                      | An uploaded file is served as its declared type, never sniffed into HTML or script.                                                                                                                         |
| `Referrer-Policy`           | `same-origin`                                                  | Stricter than `strict-origin-when-cross-origin`: no Cameron URL (they hold thread and run ids), not even its origin, goes to another site. Same-origin requests keep `Origin`, which the check above reads. |
| `Permissions-Policy`        | `camera=(), microphone=(), geolocation=(), payment=(), usb=()` | Cameron uses none of them.                                                                                                                                                                                  |
| `Strict-Transport-Security` | `max-age=63072000`, only when `CAMERON_APP_URL` is https       | Two years. No `includeSubDomains`: it would bind every other site on your domain, which Cameron can't vouch for. No `preload`.                                                                              |

### The Content Security Policy

```
default-src 'self';
script-src 'self' 'nonce-<per request>' 'strict-dynamic' 'wasm-unsafe-eval';
style-src 'self' 'unsafe-inline';
img-src 'self' data: blob:;
font-src 'self' data:;
connect-src 'self';
object-src 'none';
base-uri 'none';
form-action 'self' <the OIDC issuer's origin>;
frame-ancestors 'none';
upgrade-insecure-requests            (only when CAMERON_APP_URL is https)
```

- **A stored file gets its own policy**: `default-src 'none'; style-src 'unsafe-inline'; sandbox`
  for an upload (`/api/files/<key>`) and a server's icon (`/api/mcp-servers/<id>/icon`)
  (`servesStoredFile`, `STORED_FILE_CSP`). Their bytes come from someone else (a receipt, an MCP
  server's SVG); opened in a tab, nothing in them runs or loads. The routes set it too, but the
  proxy's header is the one that reaches the browser, so the proxy picks it by path.
- **Scripts run by nonce.** The proxy makes a fresh nonce per request and puts the policy on the
  request too; Next.js reads it there and stamps the nonce on its own scripts. A nonce only
  works on a page rendered per request, so the root layout calls `connection()`: every page,
  `/_not-found` included, is dynamic. `'strict-dynamic'` lets those scripts load their chunks.
  No `'unsafe-inline'` for scripts, so an injected `<script>` or `onclick` doesn't run.
- **`'wasm-unsafe-eval'`**: the SQL highlighter (Shiki) compiles a WebAssembly regex engine. It
  allows WebAssembly only, not `eval`. `next dev` adds `'unsafe-eval'`, which React needs for its
  error overlay; production never has it.
- **Styles allow `'unsafe-inline'`**: charts, KaTeX and the markdown editor set `style=`
  attributes, which a nonce can't cover. Styles can't run code.
- **`connect-src 'self'`**: the browser talks to Cameron only (`fetch`, the chat's
  `EventSource`). Models, MCP servers and storage are reached by the server.
- **`form-action`** includes the sign-in provider: the sign-in form posts to Cameron, which
  redirects to the provider, and browsers check form redirects against this list. It is the
  issuer's origin; a provider whose authorization endpoint is on another origin than its issuer
  would be refused (none of the common ones are).
- **`/api-docs`** (the Scalar viewer, development or `CAMERON_API_DOCS=true`) loads its bundle from
  `cdn.jsdelivr.net`, at an exact version ([API.md](API.md)), with the page's nonce, and its styles and
  fonts from there too; only that page gets those two additions.

Checked in a browser, in `next dev` and in a production build, with no violation reported on:
Home, a chat with a chart and SQL tool cards, `/tasks`, a run page, `/settings/connections`, `/settings`,
`/settings/email`, `/settings/memory`, `/settings/capabilities`, `/sign-in`, `/api-docs` and a 404.

## Off on a hosted install

A hosted install is `NODE_ENV=production` (the Docker image, `pnpm start`). Both switches are read
at request time (`src/lib/config/hostedFeatures.ts`) and are on in development.

### API docs: `CAMERON_API_DOCS`

`/api-docs` and `/api/openapi` answer `404` in production unless `CAMERON_API_DOCS=true`. They
describe every route; a running install has no use for them, and less surface is less to probe.
See [API.md](API.md).

### Stdio MCP servers: `CAMERON_ALLOW_STDIO`

A stdio MCP server is a **program Cameron starts**, as a child process with Cameron's own
privileges: it can read the environment (`CAMERON_SECRET_KEY`, the database URL, every API key),
the files the app can read, and the network the app can reach. On your laptop that's a program you
chose to run; on a server it is arbitrary code running next to your financial data, added from a
web page. So in production, unless `CAMERON_ALLOW_STDIO=true`:

- creating a stdio server, switching a server to stdio, and switching a stdio server on are
  refused (`403`, `code: "stdio_disabled"`, with the reason) — `/settings/connections` shows the message
  and a note at the top of the page;
- stdio servers already saved **stay stored** but are never started: the agent isn't offered them
  (`loadDisclosureServers` leaves them out), and the connector refuses to spawn one
  (`openSession`), so the tools probe and catalog refresh get `stdio_disabled` too.

Prefer an HTTP MCP server. Set `CAMERON_ALLOW_STDIO=true` only if you trust every stdio server you
will add as much as Cameron itself.
