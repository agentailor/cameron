# Adding an email provider

Written for a coding agent asked to make Cameron's email channel work with a provider other than
Resend. Read [CHANNELS.md](CHANNELS.md) and the package
[README](../packages/agent-channels/README.md) first: they say what the channel guarantees. This
page says what a new adapter must do to keep those guarantees, which tests prove it, and where
Cameron constructs the adapter today.

The Resend adapter (`packages/agent-channels/src/resend/`) is the reference. Copy its shape, not
its provider details.

## What you are building

An adapter: one object implementing `ChannelAdapter` (`packages/agent-channels/src/types.ts`),
exported from its own subpath of `@agentailor/agent-channels` (as `./resend` is), plus a check
function the `/settings/email` page runs before email is turned on.

The package rules apply to it: **no dependencies** (use `fetch`), **no app code**, no database
client, no LangChain. Everything about the agent, the gate and storage stays in Cameron.

## The contract

| Member                                   | What it must do                                                                                                                                                                                                                 |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`                                   | `"email"`. Cameron keys the message store, the grants and the settings by channel name; another name is another channel, with none of them.                                                                                     |
| `capabilities`                           | `send`, `receive`, `buttons: false`, and `authenticatesSender` (below).                                                                                                                                                         |
| `listRecent(signal, { since })`          | Ids of recent inbound messages, any order. Repeats are fine (the store dedupes). Skipping mail older than `since` is an optimization the poller doesn't rely on. Never lose a message in a burst: page until you reach `since`. |
| `fetch(id, signal)`                      | One `FetchedMessage`. Throw on failure: the message stays unclaimed and the next poll tries again.                                                                                                                              |
| `send({ to, message })`                  | A new message to `to`. Honor `message.idempotencyKey` with the provider's idempotency mechanism if it has one.                                                                                                                  |
| `reply({ to, owners, target, message })` | Answer `target` in its thread **only** if the provider's reply would reach exactly one address and it is in `owners`. Otherwise send a new message to `to`.                                                                     |

### `FetchedMessage`, field by field

- **`id`**: unique per inbox and stable across polls. It is the dedupe key: a new id for the same
  mail is the same mail handled twice.
- **`threadId`**: the provider's conversation id. Replies go back into it, and Cameron maps it
  to one Cameron thread.
- **`from`**: the raw From value. The package parses it; don't.
- **`auth`**: the provider's **receiver's** verdicts (SPF, DKIM, **DMARC**), from its API, never
  from the message's own headers: a sender can write an `Authentication-Results` header. Map
  values to `pass | fail | neutral | unknown`; anything the provider can't vouch for is
  `unknown`.
- **`authenticatesSender`** (a capability): `true` only if `auth` really comes from the provider's
  receiver. If the provider gives no such verdicts, set it `false`: every message from the owner's
  address then comes out `unverified`, and Cameron never reads unverified mail. A provider
  without receiver authentication can send alerts, but can't be an inbox for Cameron.
- **`subject`, `text`, `html`**: as received. Cameron redacts and frames them; the adapter
  doesn't.
- **`attachments`**: lazy. `download(signal)` fetches the bytes when the app asks. Don't send the
  API key to a host other than the provider's API (Resend's attachment URLs are pre-signed and
  get no key).
- **`malware`**: the provider's scan of the message, if it has one: `pass`, `fail`, or
  `unknown`. A value a sender could set (a header) may only ever make it worse, never clear a
  failure. Cameron reads attachments only from a message scanned `pass`.

### Replies: the one rule that protects the owner

Most providers' "reply" goes to the original's Reply-To, else its sender. A forged message can
set Reply-To to anyone, so the adapter checks where the provider's reply would actually go
before using it (`repliesOnlyToOwner` in the Resend adapter): exactly one recipient, and that
recipient one of `owners`. Two owner addresses at once is refused too. Anything else is a new
message to `to`, the owner's first address.

### Anything that can change mail before Cameron sees it

Resend Inboxes has a built-in agent that can archive, forward or delete mail, so the Resend
adapter refuses to poll while any of its actions is on, and re-checks every 10 minutes. If your
provider has rules, filters or automations like that, refuse the same way, with a typed error the
check function can explain.

## The check

`/settings/email`'s **Check** and turning email on call a function like `checkResendInbox`
(`resend/check.ts`): the key works, it can **read** the inbox (a send-only key can't), the inbox
exists, and nothing can change mail first. It returns `{ ok: true, inbox }` or a typed problem
with a message written for the owner. Cameron maps the problem in
`src/lib/channels/emailSettings.ts`.

## Tests it must pass

Offline, free, beside the code (`<provider>/adapter.test.ts`, `<provider>/check.test.ts`),
against fixtures shaped like the provider's real responses, with no real data in them. Model
them on `resend/adapter.test.ts`. At least:

- **Listing**: paging through a burst until `since`, nothing lost; repeats tolerated; old mail
  left out.
- **Fetching**: every field mapped; the receiver's auth verdicts mapped, and a header in the
  message that claims a pass ignored.
- **Malware**: a failure is kept, whatever a header says; a missing scan is `unknown`.
- **Attachments**: downloaded on demand; the API key never sent to the download host.
- **Send**: the idempotency key reaches the provider.
- **Reply**: a thread reply when it reaches one owner address; a new message to `to` when
  Reply-To names someone else, when it names two owner addresses, and when the sender isn't an
  owner.
- **The check**: a send-only key, a missing inbox, automations on, an unreachable API, each with
  its own problem.

The package's own suite (`pnpm test`) must stay green: the poller and verdict tests run against
`FakeAdapter`, and nothing there should need to change for a new provider. If it does, the
contract changed; say why in the PR.

## Wiring it into Cameron

Today three places construct the Resend adapter or its check:

| File                                | What it builds                                               |
| ----------------------------------- | ------------------------------------------------------------ |
| `src/lib/channels/email.ts`         | The channel the outbox and replies send through              |
| `src/lib/channels/inbox.ts`         | The adapter the inbox poller reads with                      |
| `src/lib/channels/emailSettings.ts` | The check `/settings/email` runs, and the key's env var name |

A second provider needs a choice between them, made once in that layer, for example a setting on
`/settings/email` beside the addresses and its own key variable in `.env.example`. Keep it out of the
agent's config catalog (`src/lib/config/catalog.ts`): the agent must not be able to change where
mail goes. Then update [CHANNELS.md](CHANNELS.md) and the email section of AGENTS.md.

## SMTP and IMAP

Not in v9. An IMAP inbox can satisfy `listRecent` and `fetch`, and SMTP can send, but the hard
part is `auth`: IMAP gives you the message, not a verdict. The only trustworthy source is an
`Authentication-Results` header added by **your own** receiving server, identified by its
authserv-id, with every other copy of that header ignored. Without that, `authenticatesSender`
is `false`, and Cameron reads nothing from it.
