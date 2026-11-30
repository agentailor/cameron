# @agentailor/agent-channels

Channels for an agent: a contract each provider adapter fills in, a check of who sent each
inbound message, sending that can only reach the owner, and an inbox poller that handles each
message once. It knows nothing about the agent, the database or the approval gate. The caller
supplies a `ChannelStore` (persistence) and a handler (what an inbound message means).

Internal workspace package; ships TypeScript source. No dependencies.

```ts
import { createChannel, createInboxPoller } from "@agentailor/agent-channels";

const owner = () => settings.ownerEmail(); // read on every use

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

| Verdict      | When                                                                         | What happens                    |
| ------------ | ---------------------------------------------------------------------------- | ------------------------------- |
| `owner`      | The owner's address, and DMARC or aligned DKIM passed, and DMARC didn't fail | Handed to the app               |
| `unverified` | The owner's address, not proven (or the channel can't authenticate)          | Handed to the app, flagged      |
| `stranger`   | Any other address, several addresses, or an unreadable From                  | Rejected; only its id comes out |

SPF alone never counts: it checks the envelope sender, not the From address. A message whose
provider malware scan failed is rejected too, whoever sent it.

## How the poller works

```mermaid
flowchart TD
  tick["tick()"] --> owner{"owner address set?"}
  owner -->|no| skip[skip]
  owner -->|yes| recover["settle claims left 'processing'<br/>by an earlier process → failed"]
  recover --> list["adapter.listRecent()"]
  list --> known["drop ids the store has seen"]
  known --> fetch["fetch each new message<br/>(a failed fetch stays unclaimed: retried next poll)"]
  fetch --> sort["oldest first"]
  sort --> claim{"store.claim(id)<br/>atomic"}
  claim -->|taken| next[next message]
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
- **Serial.** One message at a time, oldest first, so a thread's messages are handled in order.
- **Interrupted is failed.** A claim still `processing` from before this process started (or one
  a `stop()` abandoned) is settled `failed` with `INTERRUPTED_ERROR` and reported to
  `onInterrupted`, not run again.

## Testing

`@agentailor/agent-channels/testing` has `FakeAdapter` (an in-memory mailbox; `deliver()` adds
mail, `sent` records outbound), `MemoryChannelStore` and `FakeClock`.
