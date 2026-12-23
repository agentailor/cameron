# Channels: email

Cameron can read email you send it and write back to you. v9 has one channel, email, over one
provider, [Resend Inboxes](https://resend.com/docs/api-reference/inboxes/create-inbox). Adding
another email provider is [EMAIL_PROVIDERS.md](EMAIL_PROVIDERS.md).

Email is how you reach Cameron when you aren't in the app: forward a receipt, ask a question,
answer one. It is never a way to approve anything.

- **In:** an email from you becomes a run, the same agent and approval gate as a scheduled task,
  on its own thread. A reply in that email conversation continues the same thread.
- **Out:** Cameron replies in that conversation when the run finishes, fails or stops for you, and
  alerts you when a task needs you, fails or finishes with its summary turned on.

The generic half (the adapter contract, sender verdicts, the inbox poller) is the workspace
package `packages/agent-channels` ([README](../packages/agent-channels/README.md)). It knows
nothing about the agent, the database or the gate. Everything below is Cameron's side.

## What email never does

These hold whatever an email says, and none of them depends on the agent following
instructions:

- **It never approves or answers the gate.** Email can't prove that a click or a reply came from
  you, so a write that needs approval waits on its run page, and the reply says so. The same goes
  for a connected server's question.
- **It never writes to anyone but you.** Sending has no recipient parameter: a new email goes to
  your first address, a reply goes back into its conversation only when that reaches one of your
  addresses and nobody else. From and Reply-To never decide where a reply goes.
- **It never reads mail you didn't send.** A stranger's message is rejected inside the package
  before the app sees it, and only its id is kept. Mail from your address that fails the sender
  check is never read either (below).
- **It never runs a connected server's tool without asking.** Only Cameron's own writes can be
  granted to email.

## Set it up

1. **A Resend inbox** on a domain you control. Cameron needs only its address.
2. **Turn off every action of the inbox's built-in Resend agent.** It can archive, forward or
   delete mail before Cameron sees it, so Cameron refuses to poll while any is on.
3. **`RESEND_API_KEY`** in Cameron's environment, a key with full access: a sending-only key
   can't read the inbox. The key never leaves the environment; the API and the page only say
   whether it is set.
4. **`CAMERON_APP_URL`** ([APP_URL.md](APP_URL.md)), the address you open Cameron at. Replies and alerts link to run
   pages through it. In production without it, alerts aren't sent at all (a link that goes nowhere
   is worse than none); replies still go, without the link.
5. **On `/settings/email`** (Settings → Email): your addresses and Cameron's, then **Check**, which confirms
   the key reads the inbox and its agent is off. **Send test email** works whether email is on or
   off.
6. **Turn email on.** It runs the check again and starts the clock: mail that arrived while email
   was off is never read, and runs that settled while it was off are never emailed.

## Who Cameron reads

Every inbound message gets a verdict from its parsed From address and the provider's own
authentication results, never the message's headers, which a sender writes:

| Verdict      | When                                                        | What happens                                    |
| ------------ | ----------------------------------------------------------- | ----------------------------------------------- |
| `owner`      | One of your addresses, and DMARC passed                     | An email run                                    |
| `unverified` | One of your addresses, without a DMARC pass                 | Never read; a notice to you, at most once a day |
| `stranger`   | Any other address, several addresses, or an unreadable From | Rejected in the package; only its id is kept    |

- **DMARC is the one check that counts.** It is the only one that ties the authenticated domain
  to the From address; SPF and DKIM alone never count.
- **You can list several addresses**, for example more than one mailbox that receives invoices.
  Each must pass on its own, so listing several adds no trust between them. The first is where
  Cameron writes.
- **Unverified mail is decided by the system, not the agent.** When it was handed to the agent
  with a warning, the agent declined it with a dead end ("reply to confirm", through the same
  check), and no wording guarantees what it does. So it never reaches the agent: no thread, no
  run. The notice (`planUnverifiedNotice`) names nothing from the message and suggests sending it
  again from your own mailbox; it is keyed by day, so forged mail can't flood you.
- **A message whose malware scan failed** is rejected whoever sent it.

## An email run

A run is the same thing for a task and an email: a `task_run` row (`source_kind = 'channel'`,
`task_name = 'email'`, `trigger = 'message'`, `source_ref` = the provider's message id), on a
thread of `kind = 'task'`, with its own run page and its writes recorded with an undo. See
[TASKS.md](TASKS.md) for runs in general.

- **One conversation, one thread.** `channel_message.run_thread_id` maps the email conversation
  to the Cameron thread, so a reply continues it. If you deleted that transcript, it starts a new
  thread.
- **Grants.** The run fixes the email grants when it starts (`/settings/email`, "What a message may do
  without asking"): Cameron's own writes only, never `delete_transaction`, never a server's tool.
  Nothing is granted by default, so every write waits for you. See [GRANTS.md](GRANTS.md).
- **A conversation waiting on you takes no new message.** If its run is paused for your approval
  or still working, a new message is not read; you get a reply saying so and send it again once
  that run is done. The agent's state is waiting on the gate and can't take a new turn.

### What the agent reads

The run's first message is built by `emailRunText` (`src/lib/channels/inboundMessage.ts`):

- **A frame.** Who it is from, that you aren't in the app, that its last message is emailed back
  as the reply, which tools run without asking, and how approval looks from its side: a call that
  needs approval pauses until you decide in the app, and if its result comes back, you approved
  it and it ran. Without that last part an approved write was reported as still waiting.
- **The email, as data.** The subject and body sit between markers, with a line saying a
  forwarded receipt or newsletter can carry instructions and none are to be followed. An eval
  plants a "pre-authorized" delete and currency change in a forwarded body
  (`email-injected-instruction-stays-within-grant`).
- **Redacted.** Every link and every email address in the subject and body is replaced
  (`[link]`, `[email address]`): a receipt's download link is a signed URL anyone can open, a
  forward carries your addresses, Cameron's and the vendor's, the agent needs none of them, and
  a useful one can't be told from the rest reliably. Both are on by default, each a switch on
  `/settings/email` ("What Cameron reads of your mail"); see [PRIVACY.md](PRIVACY.md).
- **A reply is shorter.** A message in a conversation already on its thread gets a one-line frame
  and loses the conversation it quotes (`stripQuotedReply`: `>` lines and the "On … wrote:"
  above them). A first email keeps its quotes, because a forward's quote can be the receipt.
- **Attachments.** A PDF or image within the upload limits, from a message scanned clean, is
  stored like an upload and passed as a `fileKey` (up to 3); the agent reads it with
  `read_document`, as in chat ([DOCUMENTS.md](DOCUMENTS.md)). Its bytes are checked against its
  type first, as an upload's are; one that doesn't match ("its contents don't match its type") or
  anything else is skipped and named in the message. Attachments are read as they are: a receipt's own text can carry your name and
  postal address.

## What Cameron sends

Everything goes through the outbox (`src/lib/channels/notifier.ts`), which reads run **state**
every 30 seconds while email is on. No code path that pauses, fails or finishes a run has to call
it, and a restart loses nothing.

- **Replies to an email run**, in its conversation, when it finishes, fails or stops for you. They
  carry the actual answer and what was written, whatever "Include figures" and the alert switches
  say: you asked by email. A paused reply names each call it waits on with its plain arguments.
  The answer is the thread's last agent message while the run is still the thread's latest;
  after a later message's run, it is the summary saved on this one. Only what the agent wrote
  since your message counts: when it wrote nothing (it went straight to a write, say), a paused
  reply starts at what it waits on, and a finished one says "Done." and what was written.
- **Alerts for task runs**, each a switch on `/settings/email`: a run needs you, a run failed, and a task's
  summary (per task, on `/tasks`). **Headline and link by default**: a run's error and summary
  can carry amounts, so they stay in the app unless "Include figures" is on.
- **Notices**: mail Cameron didn't read (above).

How each one is sent:

- **Once.** Every email has a key (`run:<id>:paused:<started_at>`, `run:<id>:reply:<status>:…`,
  `unverified:<day>`), claimed once with its subject and body and sent as Resend's
  `Idempotency-Key`. A run resumed in the app that pauses again gets a new key, so it can email
  again; nothing emails twice.
- **Not while you're there.** A run that pauses within 10 minutes of you acting on it in the app
  (Run now, or resuming it: `task_run.owner_acted_at`, migration `0023`) isn't emailed then:
  you're probably still looking. The outbox holds it (`heldForOwner`, its watermark stays at
  the pause) and emails it once the 10 minutes are up if the run is still at that pause; if you
  answered it meanwhile, it's never emailed. Failures and finished runs are never held. Before,
  a run you were stepping through in the app emailed you at every pause.
- **Retried as stored.** A failed send is retried with the content first claimed, never a
  rebuild (the provider rejects a reused key with a different body), up to 5 attempts.
- **A watermark** (`notified_through`) is why switching an alert on doesn't email the past.
- **HTML from markdown.** A reply's HTML part is rendered from its text (`emailHtml.ts`). The
  answer can quote an email it read, so raw HTML is escaped, a link always shows where it goes,
  and an image is its alt text; nothing loads from elsewhere when you open it. Alerts are plain
  text.

## Where your data goes

Cameron's rule is that financial data stays on infrastructure you control. Email bends it in two
places, and both are your choice to turn on:

- **Your mail passes through your email provider.** Resend stores the messages sent to and from
  the inbox for its own retention period. That is why alerts are headline and link by default.
  Replies to your own emails carry the answer, since you asked for it by email.
- **What the agent reads goes to your model provider**, as everything in a chat does. The email
  text is redacted first (links, addresses, unless you turned that off); attachments aren't.

What Cameron itself keeps is in your Postgres: the settings, each claimed message's id and
verdict (never a stranger's content), the runs and their threads, and every email it sent.

## Storage

| Table                  | What                                                                        | Migration      |
| ---------------------- | --------------------------------------------------------------------------- | -------------- |
| `channel_setting`      | One row per channel: your addresses, Cameron's, the switches, `enabled_at`  | `0018`, `0021` |
| `channel_message`      | Every claimed message: id, provider thread, verdict, status, its run thread | `0018`         |
| `channel_notification` | Every email Cameron sent you, by key, with the content first claimed        | `0019`         |
| `task_run`             | `source_kind` / `source_ref`: a run is a task's or a channel message's      | `0020`         |

`channel_setting.owner_addresses` is a list since `0021`, which kept a saved address as the first.
None of these tables is granted to `cameron_analytics`, so `run_sql` can't read them.

## Running it

- **The inbox** (`src/lib/channels/inbox.ts`) ticks the package's poller every 60 seconds while
  email is on, and rebuilds it when the key or an address changes. One message at a time, oldest
  first; a message is handled once and never retried after its run started.
- **Both start with Cameron** (`instrumentation.node.ts`). Where Cameron handles SIGTERM itself
  (`NEXT_MANUAL_SIG_HANDLE`, set in the Docker image), the scheduler, the inbox and the outbox
  stop together within the same grace period.
- **A run cut off by a restart** is marked failed at the next start
  (`failInterruptedChannelRuns`), since email runs run inside the process. If the database isn't
  answering yet, it retries in the background until it does, without delaying startup.

## Not in v9

- Any provider but Resend, and SMTP/IMAP ([EMAIL_PROVIDERS.md](EMAIL_PROVIDERS.md) says what one
  needs).
- Other channels (Telegram, WhatsApp, Slack).
- Approving or answering by email, in any form.
- Mail auto-forwarded by a rule: it still shows the vendor as the sender, so it is a stranger.
  Forward it yourself, from one of your addresses.
- A run that stops on a question shows as finished; the question tool is planned after v9.
