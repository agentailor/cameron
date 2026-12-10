# Owner sign-in

Cameron has one user: its owner. The approval gate (nothing is written without the owner's click)
only means something if whoever clicks is the owner, so every page and API route is closed to
anyone who hasn't signed in as one.

Sign-in is **OpenID Connect** against one provider you choose: any OIDC provider that publishes a
discovery document (`/.well-known/openid-configuration`), self-hosted or not. There is no sign-up,
no password stored by Cameron, and no second user: who counts as the owner is a list of email
addresses in the server's environment.

## Setting it up

1. **Create an OIDC client** at your provider, of the confidential (server-side) kind, using the
   authorization code flow. Register this redirect URI, exactly:

   ```
   <CAMERON_APP_URL>/api/auth/callback
   ```

   For example `https://cameron.example.com/api/auth/callback`. `CAMERON_APP_URL` is the address
   you open Cameron at ([APP_URL.md](APP_URL.md)); if it changes, update the client.

   The client needs the `openid` and `email` scopes, and the provider must put `email` and
   `email_verified` in the **ID token** (most do when `email` is requested). Cameron uses PKCE
   (S256), `state` and `nonce` on every sign-in; a provider that supports PKCE needs no extra
   setting. The client secret is sent in the request body (`client_secret_post`) whenever the
   provider lists that method, and with HTTP Basic otherwise. Basic, as `openid-client` builds it,
   percent-encodes every `-`, `.` and `_` in the client id and secret, as the OAuth spec allows;
   Google doesn't decode them and answers `invalid_client`, "The OAuth client was not found".

2. **Set the variables** (`.env` for compose, or the server's environment):

   | Variable                     | What it is                                                                                            |
   | ---------------------------- | ----------------------------------------------------------------------------------------------------- |
   | `CAMERON_OIDC_ISSUER`        | The provider's issuer URL, as it appears in its discovery document. https (http only on `localhost`). |
   | `CAMERON_OIDC_CLIENT_ID`     | The client's id.                                                                                      |
   | `CAMERON_OIDC_CLIENT_SECRET` | The client's secret.                                                                                  |
   | `CAMERON_OIDC_DISPLAY_NAME`  | Optional. The button reads "Sign in with {this}". Defaults to the issuer's host name.                 |
   | `CAMERON_OWNERS`             | The owner's email address. Several: separated by commas. Compared ignoring case.                      |
   | `CAMERON_TRUST_PROXY`        | Optional, `true` only when a reverse proxy in front of Cameron sets `X-Forwarded-For` (see below).    |

3. **Restart Cameron.** In production it refuses to start until the first four are valid
   ([DEPLOYING.md](DEPLOYING.md#refusing-to-start)).

## Who is the owner

A sign-in succeeds when the provider's ID token validates (signature, issuer, audience, expiry,
`nonce`) and:

- `email_verified` is `true` (the boolean, not the string), **and**
- `email` is in `CAMERON_OWNERS`.

Anything else is refused, with the same message whatever the reason: "This account isn't an owner
of this Cameron." Verification is checked before the list, so the refusal never tells anyone
whether an address is an owner's. The list lives in the environment only: neither the agent nor a
stolen session can add to it. Removing an address (and restarting) ends that owner's sessions on
their next request.

## Sessions

Signing in creates a session in the `owner_session` table and sets a cookie holding a random
token (32 bytes). Only the token's SHA-256 hash is stored, so a database dump holds no usable
session. Each row also keeps the owner's email, when it was created and last used, its expiry, when
it was revoked, and the IP address (see below) and user agent it was created from.

| Rule              | Value                                                                                |
| ----------------- | ------------------------------------------------------------------------------------ |
| Absolute lifetime | 30 days from sign-in (`SESSION_MAX_AGE_MS`)                                          |
| Idle timeout      | 7 days without a request (`SESSION_IDLE_MS`)                                         |
| Last-used writes  | at most every 5 minutes per session (`LAST_SEEN_THROTTLE_MS`)                        |
| Sign-out          | Sidebar account menu, or Settings → Security → Sign out: revoked, the cookie cleared |

The constants are in `src/lib/auth/session.ts`. The cookie is `HttpOnly`, `SameSite=Lax`,
`Path=/`, and `Secure` with a `__Host-` prefix (`__Host-cameron_session`) when `CAMERON_APP_URL`
is https; on plain http (local use) it is `cameron_session`. Lax rather than Strict, because the
provider's redirect back to Cameron is a cross-site navigation.

Between the redirect to the provider and its callback, the PKCE verifier, `state` and `nonce` sit in
a second HttpOnly cookie (`cameron_sign_in`, same prefix rule) that lasts 10 minutes and is cleared
by the callback, whatever its outcome. A callback whose `state` doesn't match it is refused.

### Managing sessions

**Settings → Security** (`/settings/security`) lists the active sessions of every address in `CAMERON_OWNERS` (a session of an address since removed from the list no longer works, so it isn't shown): not revoked, not
expired, not idle (the same `sessionState` rule the sign-in check uses). Each row shows a short
device label from the stored user agent ("Firefox on Windows", else "Unknown device"), when it
signed in, when it was last active, the session's address when more than one address has a session, and the stored IP address when there is one (it is only stored
behind a trusted proxy, see below; it helps tell two sessions of the same browser apart). Token
hashes never leave the server.

- **Sign out** on another session: `DELETE /api/auth/sessions/{id}` revokes it and records
  `session_revoked`. It refuses this session (`current_session`: use Sign out) and any id that is
  not an active session of a listed owner address (`not_found`, the same answer for unknown, ended and foreign).
- **Sign out** (this session): the same form POST as before, `/api/auth/sign-out`.
- **Sign out everywhere**: after a confirmation in the page, `POST /api/auth/sign-out-all` revokes
  every active session of every listed address in one transaction (`revokeAllActive`), records `sessions_revoked_all` with
  the count and `keptCurrent: false`, clears this browser's cookie, and the page goes to `/sign-in`.
  Scheduled tasks and email are not sessions: they keep running, and anything waiting stays waiting.
- Without sign-in configured (development, the local owner) there are no sessions: the page says
  so and hides these controls, and the routes answer 409.

## How it is enforced

Two layers:

1. **The proxy** (`src/proxy.ts`) runs before every request. It never reads the database: without a
   well-formed session cookie it sends a page to `/sign-in` and answers `/api/...` with
   `401 {"error":"unauthorized"}`.
2. **`requireOwner()`** (`src/lib/auth/requireOwner.ts`) is the real check: every route handler
   calls it, and the app layout and every server page call `requireOwnerPage()`. It finds the
   session by its hash and checks that it isn't revoked, expired or idle, and that its email is
   still listed.

`src/lib/auth/routeProtection.test.ts` walks every `src/app/**/route.ts`, page and layout and fails
unless each handler calls the check or the file is in its exemption list with a reason. A new
route is closed until someone decides otherwise there.

### What stays open

| Path                      | Why                                                                                    |
| ------------------------- | -------------------------------------------------------------------------------------- |
| `/sign-in`                | The sign-in page.                                                                      |
| `/api/auth/sign-in`       | Starts a sign-in (a form POST from `/sign-in`).                                        |
| `/api/auth/callback`      | The provider's redirect back; checks `state`, the ID token and the owner list.         |
| `/api/health`             | Liveness for compose and monitors; it says nothing about the data.                     |
| `/api/mcp/oauth/callback` | An MCP server's OAuth redirect, bound to the single-use `state` Cameron stored for it. |

Everything else needs a session, including `/api/openapi`, `/api-docs`, uploaded files, the chat
stream and a task run's resume.

The open paths are still subject to the same-origin rule for requests that change something
([REQUEST_HARDENING.md](REQUEST_HARDENING.md#same-origin-api)); none needs an exemption.

## When a session ends in an open tab

The first `/api` request answered `401` sends the tab to `/sign-in?next=<the page it was on>`,
once, instead of failing quietly (`src/lib/auth/sessionExpiry.ts`). It wraps `fetch` once, when
the app loads, so React Query, the `src/services/` wrappers and components are all covered. The
chat's `EventSource` can't read a status code: when its connection fails it asks
`GET /api/auth/session` (`204` signed in, `401` not), and that `401` redirects the same way.

## Development

`pnpm dev` binds `127.0.0.1`, so only this machine can reach it. With **none** of the
`CAMERON_OIDC_*` / `CAMERON_OWNERS` variables set, development needs no sign-in: this machine is
the owner. The server says so once at startup:

```
[sign-in] Off: development with no CAMERON_OIDC_* settings, so only this machine can use Cameron.
```

In that mode a request must also name this machine in its `Host` header (`localhost`,
`127.0.0.1`, `[::1]`), so a web page using DNS rebinding to reach your dev server is refused.

Set the variables and development requires sign-in exactly like production. Set only some of them
and nothing is served until the rest are fixed: a half-configured sign-in never falls back to
open. `NODE_ENV=production` (the Docker image, `pnpm start`) never has the open mode.

Evals and `pnpm test` call the agent in-process and never go through sign-in.

## Behind a reverse proxy: client addresses

Route handlers don't see the connection's address. With `CAMERON_TRUST_PROXY=true`, Cameron takes
the client's address from the **last** `X-Forwarded-For` entry, the one your proxy appended;
entries before it were sent by the client and prove nothing. Set it only when exactly one proxy
you run sits in front of Cameron and sets that header; otherwise anyone could choose their own
address. Without it, Cameron records no address and rate-limits everyone together.

## Rate limiting

Sign-in is the only rate-limited endpoint. Per client address (or one global bucket without
`CAMERON_TRUST_PROXY`), in memory, cleared by a restart (`src/lib/auth/rateLimit.ts`):

- at most 30 sign-in starts per 10 minutes;
- after 3 refused or failed callbacks, a wait of 15 seconds, doubling with each further failure,
  capped at 5 minutes; a successful sign-in clears it, and failures are forgotten after an hour
  without one.

On the global bucket a stranger can make the owner wait, but at most 5 minutes at a time; put
Cameron behind a proxy and set `CAMERON_TRUST_PROXY` to key it per address.

## What is logged

Every outcome goes to the security log ([SECURITY_LOG.md](SECURITY_LOG.md)), with the session id
when there is one, the IP address (only with `CAMERON_TRUST_PROXY`) and the user agent:

| Kind              | When                                                                                               |
| ----------------- | -------------------------------------------------------------------------------------------------- |
| `sign_in`         | An owner signed in.                                                                                |
| `sign_in_refused` | `not_owner`, `email_unverified`, `invalid_state`, `invalid_token`, `rate_limited` (once per wait). |
| `sign_in_failed`  | The provider returned an error, or couldn't be reached (a short code such as `access_denied`).     |
| `sign_out`        | An owner signed out.                                                                               |

Never logged: tokens, authorization codes, the PKCE verifier, cookies, or the email address of a
refused account.

## Not in scope

One provider, one kind of user. No passkeys, no second factor (use your provider's), no
re-authentication before sensitive actions, no roles.
