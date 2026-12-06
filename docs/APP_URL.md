# The app URL

`CAMERON_APP_URL` is the address you open Cameron at, such as `https://cameron.example.com`.
Cameron builds from it:

- the OAuth redirect URI for MCP servers, `{CAMERON_APP_URL}/api/mcp/oauth/callback`
  ([OAUTH.md](OAUTH.md#the-callback-url)), shown on `/settings/connections`;
- the links to run pages in Cameron's emails ([CHANNELS.md](CHANNELS.md)).

```env
CAMERON_APP_URL=https://cameron.example.com
```

With the production compose stack, set `PROD_CAMERON_APP_URL` instead (it defaults to
`http://localhost:$PROD_PORT`, port 3200), so a development value in `.env` never reaches production.

## Read when the server runs, not when it is built

The server reads the variable on each use (`getAppUrl()` in `src/lib/config/app-url.ts`), so one
built image works at any address: set it where the container runs, not where the image is built.
No client component reads it; the Connections page gets the callback URL from the server.

The old name had a `NEXT_PUBLIC_` prefix, which tells Next.js to inline the value into the bundle
at build time: a prebuilt image could carry the address it was built with, or none.

## What it accepts

An absolute `http://` or `https://` URL with nothing after the host: no path, query, fragment,
user or password. A trailing slash is dropped. Anything else is refused with an error naming the
variable: the callback URL is shown as that error, OAuth sign-in fails, and alerts are skipped.

In production, plain `http://` to a host other than `localhost`, `*.localhost`, `127.x.x.x` or
`[::1]` logs a warning once (it is allowed, for a private network behind a TLS proxy you trust).

## When it is unset

- **Development** (`pnpm dev`): `http://localhost:${PORT || 3100}`.
- **Production**: no guess. The callback URL isn't shown and OAuth sign-in fails; email alerts
  aren't sent (a link that goes nowhere is worse than none) and are not sent later; replies to
  the owner's own emails still go, without the link.

## Upgrading from `NEXT_PUBLIC_APP_URL`

Rename the variable: `NEXT_PUBLIC_APP_URL` → `CAMERON_APP_URL`, and for the compose stack
`PROD_NEXT_PUBLIC_APP_URL` → `PROD_CAMERON_APP_URL`. The value stays the same.

The old names still work for now. When `CAMERON_APP_URL` is unset and `NEXT_PUBLIC_APP_URL` is
set, the server uses it and logs a deprecation warning once. The compose stack reads
`PROD_NEXT_PUBLIC_APP_URL` when `PROD_CAMERON_APP_URL` is unset, without a warning. Both
fallbacks will be removed in a later release.
