# Privacy: what the model reads

Everything the agent reads goes to the model provider the owner chose, and, with content capture
on, into traces ([OBSERVABILITY.md](OBSERVABILITY.md)). Some of what Cameron reads carries
things the agent never needs: a receipt's "download" link is often a signed URL that opens the
document for anyone, and mail carries the owner's address, Cameron's and the vendor's. Cameron can
remove links and email addresses before the model reads them.

## One redactor, switches per surface

`src/lib/privacy/redact.ts` (pure, no imports): `redactText(text, { links, emails })` replaces
each link with `[link]` and each address with `[email address]`, links first so an address inside
a link goes with it. `redactDeep` applies it to every string inside a value, keeping keys, ids,
numbers and shape (a string holding JSON stays valid JSON).

Each surface has its own two switches, kept with what they apply to:

| Surface                      | Where it's set                                                         | Default  | Stored                                       |
| ---------------------------- | ---------------------------------------------------------------------- | -------- | -------------------------------------------- |
| Email sent to Cameron        | `/settings/email`, "What Cameron reads of your mail"                   | both on  | `channel_setting.redact_links/redact_emails` |
| A connected server's results | its card on `/settings/connections`, "remove: links / email addresses" | both off | `mcp_server.redact_links/redact_emails`      |

- **Email**: the subject and body in the run's message (`emailRunText`). The message tells the
  agent what was removed, so it doesn't take `[link]` for the email's own text. Attachments are
  read as they are.
- **Connected servers**: off by default because many servers return links and addresses the
  agent needs (a calendar's attendees, a file's URL). Turn it on for a mail server. The tool the
  app resolves for a call is wrapped (`redactingTool`, `src/lib/mcp/redactResults.ts`), so the
  result and its artifact are redacted when the call returns; arguments are not touched. It's
  applied in the app's resolver (`createToolResolver`), not the disclosure package. A change
  applies from the next call, with no reconnect.

## Not covered yet

Documents read with `read_document` (a receipt's name, address or card digits), what traces
capture (issue #51), and the agent's own messages. Where redaction should happen for those (before
the model, at export, or both) is open; the same switches are meant to extend to them.
