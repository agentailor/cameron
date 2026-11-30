# @agentailor/agent-channels

Channels for an agent: a contract each provider adapter fills in, a check of who sent each
inbound message, sending that can only reach the owner, and an inbox poller that handles each
message once, plus one adapter: Resend Inboxes. It knows nothing about the agent, the database or the approval gate. The caller
supplies a `ChannelStore` (persistence) and a handler (what an inbound message means).

Internal workspace package; ships TypeScript source. No dependencies.

```ts
import { createChannel, createInboxPoller } from "@agentailor/agent-channels";

// One address or several, read on every use. Any of them can send mail in; the first is
// where new messages go.
const owner = () => settings.ownerEmails();

// Outbound: there is no recipient parameter. Everything goes to the owner.
const channel = createChannel({ adapter, owner });
await channel.send({ subject: "A run needs you", text: "…" });

// Inbound
const poller = createInboxPoller({
  adapter,
  store, // your ChannelStore over your database
  owner,
  handle: async (message, { signal }) => {
    // message.verdict is "owner" or "unverified"; a stranger's message never gets here.
  },
  onRejected: ({ messageId, reason }) => log(messageId, reason), // id + reason only
  onInterrupted: (claim) => markRunFailed(claim.messageId),
});
poller.start();
```

## Capabilities

An adapter declares what its channel can do. The package enforces `send` and `receive`; the app
decides what the rest allow.

| Capability            | Meaning                                                         |
| --------------------- | --------------------------------------------------------------- |
| `send`                | Can write to the owner                                          |
| `receive`             | Has an inbox to poll                                            |
| `buttons`             | Can carry interactive replies (email: no)                       |
| `authenticatesSender` | The provider's receiver proves who sent a message (DMARC, DKIM) |

## Sender verdicts

Every inbound message gets one, from the parsed From address and the provider's authentication
results (never the message's own headers):

| Verdict      | When                                                            | What happens                    |
| ------------ | --------------------------------------------------------------- | ------------------------------- |
| `owner`      | One of the owner's addresses, and DMARC passed                  | Handed to the app               |
| `unverified` | One of the owner's addresses, not proven (or no authentication) | Handed to the app, flagged      |
| `stranger`   | Any other address, several addresses, or an unreadable From     | Rejected; only its id comes out |

DMARC is the only check that ties the authenticated domain to the From address, so SPF and DKIM
alone never count. A domain with no DMARC record comes out `unverified`. A message whose
provider malware scan failed is rejected too, whoever sent it.

## How the poller works

```mermaid
flowchart TD
  tick["tick()"] --> gate{"stopped? busy?<br/>owner address set?"}
  gate -->|no| skip[skip]
  gate -->|yes| flush["record outcomes whose write failed<br/>(still failing → skip)"]
  flush --> recover["settle claims 'processing' past<br/>the handler timeout → failed"]
  recover --> list["adapter.listRecent()"]
  list --> known["drop ids the store has seen"]
  known --> fetch["fetch each new message<br/>(a failed fetch stays unclaimed: retried next poll)"]
  fetch --> sort["oldest first"]
  sort --> claim{"store.claim(id)<br/>atomic"}
  claim -->|taken| next[next message]
  claim -->|claimed, but stopping| release["released: never ran"]
  claim -->|claimed| verdict{"verdict"}
  verdict -->|stranger / malware| rejected["rejected → onRejected(id, reason)"]
  verdict -->|owner / unverified| handle["handle(message)"]
  handle -->|resolves| handled[handled]
  handle -->|throws / times out| failed["failed (never retried)"]
```

- **Once per message.** The store's claim is unique per `(channel, messageId)`; correctness never
  depends on the order or paging of the provider's list.
- **Fetched before claimed.** A provider outage leaves nothing claimed, so the next poll tries
  again. Once the handler has started, a message is never retried: it may already have written.
- **Serial.** One message at a time, oldest first, so a thread's messages are handled in order. A
  handler that times out (or is still running after `stop()`) is aborted; until it really ends,
  every pass returns `skipped: "busy"` and nothing new is claimed.
- **Outcomes are recorded or retried.** If writing an outcome fails, it is kept in memory and
  retried before anything else; the pass claims nothing more while the store is failing.
- **Interrupted is failed.** A claim still `processing` past the handler timeout plus a minute
  can't still be running anywhere, so it is settled `failed` with `INTERRUPTED_ERROR` and
  reported to `onInterrupted`, not run again. A younger claim may belong to another instance (a
  deploy overlap) and is left alone. A message claimed while `stop()` lands is released instead:
  nothing ran, so the next start picks it up.

## The Resend adapter

`@agentailor/agent-channels/resend` reads and writes one Resend inbox over Resend's REST API
with `fetch` (no SDK).

```ts
import { createResendAdapter } from "@agentailor/agent-channels/resend";

const adapter = createResendAdapter({ apiKey: process.env.RESEND_API_KEY!, inbox: "<inbox id>" });
```

- **Listing:** threads in the inbox, archive and spam folders, most recently active first, paged
  until the first one idle since `since` (up to 1,000 per poll), so a burst of mail isn't lost.
  A thread is read from its last-read email on, so only new emails are fetched; a very long
  thread continues on the next poll. Emails from before `since` are left out, and threads that
  left the listing are forgotten.
- **Fetching:** `GET /emails/receiving/{id}`, the only endpoint that carries Resend's
  `authentication` verdicts (`gray` maps to `neutral`, `processing_failed` to `unknown`).
  The thread comes from the listing, since that endpoint doesn't say.
- **Malware:** SES's `x-ses-virus-verdict` header, matched in any case. Advisory: anything but `PASS` is a fail, so a
  sender can't add a header that clears a real failure, but a missing header is `unknown`.
- **Attachments:** downloaded on demand from Resend's signed URL, which gets no API key.
- **Sending:** `POST /emails` from the inbox's address and display name, with `Idempotency-Key`
  when the message has an `idempotencyKey`.
- **Replying:** Resend's thread reply goes to the original's Reply-To, else its sender. The
  adapter uses it only when that is one owner address alone; otherwise it sends a new email to the owner's first address,
  so a forged Reply-To can't redirect a reply.
- **The inbox's own agent must be off.** Resend Inboxes has a built-in agent that can archive,
  forward or delete mail. `listRecent` refuses (`inbox_agent_enabled`) while any of its actions
  is on, and re-checks every 10 minutes.
- Errors are `ResendError` with Resend's `name` as `code`, the HTTP status and `retryAfter`
  on a 429. A failed list or fetch is retried by the poller's next pass.

## Testing

`@agentailor/agent-channels/testing` has `FakeAdapter` (an in-memory mailbox; `deliver()` adds
mail, `sent` records outbound), `MemoryChannelStore` and `FakeClock`.
