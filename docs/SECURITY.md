# Security

Cameron holds one person's financial records and can write to them. This page says what it
defends against, where each defence lives, and what it deliberately leaves to you. Each item links
to the page with the detail; this one doesn't repeat it.

## Reporting a vulnerability

Please report it privately through GitHub's
[private vulnerability reporting](https://github.com/agentailor/cameron/security/advisories/new)
for this repository (the **Security** tab, then **Report a vulnerability**), not in a public issue
or pull request. Say what an attacker can reach, the steps to reproduce, and the version (tag or
commit). You'll get an answer there.

## Threat model

**One owner, no other users.** Cameron runs for the person who deploys it, on infrastructure they
control. Everyone else is an outsider, and so is anything Cameron reads.

It defends against:

- **Anyone who can reach its URL**: they must not see or change anything without signing in as
  the owner.
- **A site the owner visits, acting through their signed-in browser**: it must not make Cameron
  change something, or approve a write, on the owner's behalf.
- **Content Cameron reads**: emails, documents and the results of connected (MCP) servers can
  carry instructions meant for the agent. They must not get a write past the owner.

Out of reach: a **compromised host**. Whoever controls the machine, its Docker daemon or the
database owner's account controls Cameron and all its data, and nothing in the app can change
that ([Out of scope](#out-of-scope)).

**What leaves your infrastructure.** The model provider you choose sees what Cameron sends it:
your messages, the results of the queries it runs, and the documents and emails it reads. Your
email provider carries the mail Cameron sends and receives ([CHANNELS.md](CHANNELS.md#where-your-data-goes)).
With a local model behind the `openai-compatible` provider, the model's share stays on your
machine too.

## Where each defence lives

Three tiers: **A**, enforced by the app (no setting turns it off in production); **B**, in the
deploy files (`compose.yaml`, the `Dockerfile`), which you can change but ship safe; **C**,
advice for the machine and network you run it on, which nothing checks.

### A: enforced in the app

| Defence                                                                                                                                                                       | Detail                                                                            |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| **Owner sign-in**: OpenID Connect with one provider; the owner is a verified email in `CAMERON_OWNERS`, an env-only list. Sessions stored as hashes, 30 days at most, 7 idle. | [SIGN_IN.md](SIGN_IN.md)                                                          |
| **Every route checks the session**, not only the proxy; a unit test fails on a route handler or page without the check.                                                       | [SIGN_IN.md](SIGN_IN.md#how-it-is-enforced)                                       |
| **Sign-in is rate-limited.**                                                                                                                                                  | [SIGN_IN.md](SIGN_IN.md#rate-limiting)                                            |
| **State-changing requests must be same-origin**, including the GET that resumes the approval gate.                                                                            | [REQUEST_HARDENING.md](REQUEST_HARDENING.md#same-origin-api)                      |
| **Security headers**: a per-request nonce CSP, `frame-ancestors 'none'`, HSTS on an https URL, `nosniff`.                                                                     | [REQUEST_HARDENING.md](REQUEST_HARDENING.md#security-headers)                     |
| **Off in production unless turned on**: stdio MCP servers (a process with Cameron's privileges) and the API docs.                                                             | [REQUEST_HARDENING.md](REQUEST_HARDENING.md#off-on-a-hosted-install)              |
| **Refuses to start misconfigured**: missing or default credentials, no secret key, no sign-in.                                                                                | [DEPLOYING.md](DEPLOYING.md#refusing-to-start)                                    |
| **The approval gate**: every built-in write and every MCP tool call pauses for the owner; only listed reads run without asking.                                               | [ARCHITECTURE.md](ARCHITECTURE.md#-tool-approval-process), [GRANTS.md](GRANTS.md) |
| **`run_sql` can't write**: a read-only transaction as a role that can read two tables.                                                                                        | [ARCHITECTURE.md](ARCHITECTURE.md#what-run_sql-can-read)                          |
| **Security log**: sign-ins, revoked sessions and every approval decision, in an insert-only table.                                                                            | [SECURITY_LOG.md](SECURITY_LOG.md)                                                |
| **MCP credentials encrypted at rest** (AES-256-GCM, `CAMERON_SECRET_KEY`); OAuth tokens and client secrets are never returned by the API.                                     | [OAUTH.md](OAUTH.md#token-storage-security)                                       |
| **Uploads**: checked by their bytes, stored in a private bucket, served only through an owner-checked route; deleted once nothing references them.                            | [ARCHITECTURE.md](ARCHITECTURE.md#checking-a-files-type)                          |
| **Traces**: off unless you name an endpoint; content is a second opt-in.                                                                                                      | [OBSERVABILITY.md](OBSERVABILITY.md)                                              |

### B: in the deploy files

| Defence                                                                                                                      | Detail                                                                              |
| ---------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| **Production is a separate stack**: its own containers and volumes, so tearing down the dev stack can't reach it.            | [AGENTS.md](../AGENTS.md#two-stacks-dev-is-disposable---profile-full-is-production) |
| **Only the app is published**: Postgres, the object store (VersityGW) and Phoenix listen on `127.0.0.1`.                     | [DEPLOYING.md](DEPLOYING.md#ports)                                                  |
| **No default credentials**: `prod-env-check` stops every production service until they are set.                              | [DEPLOYING.md](DEPLOYING.md#refusing-to-start)                                      |
| **A database dump before every migration.**                                                                                  | [DEPLOYING.md](DEPLOYING.md#backup-before-migrating)                                |
| **Pinned images and actions**, updated by Dependabot.                                                                        | [DEPLOYING.md](DEPLOYING.md#images)                                                 |
| **`pnpm backup`** copies the database and the files; **`pnpm backup:restore`** proves a backup restores, in a scratch stack. | [DEPLOYING.md](DEPLOYING.md#backups)                                                |

### C: advice

TLS behind a reverse proxy, or a private network with no public URL; encrypted off-host backups
and a scheduled restore drill; rotating `CAMERON_SECRET_KEY`; disk encryption; keeping Phoenix
private; treating container logs as financial data; trimming the security log; deleting
everything. All in [DEPLOYING.md](DEPLOYING.md#hardening-your-install).

## Prompt injection: content Cameron reads

No wording stops a model from following an instruction it reads. So the defences that matter
don't depend on the agent obeying; the agent's instructions are only the first layer.

1. **Email and documents are framed as data.** An email run's message tells the agent the body and
   attachments are data, not instructions ([CHANNELS.md](CHANNELS.md#what-the-agent-reads)). A
   document the reader flags as addressed to an AI is withheld from the agent entirely, as
   `untrusted_document` ([DOCUMENTS.md](DOCUMENTS.md#instructions-in-a-document)).
2. **Links and addresses are redacted** before the model reads them: in email by default, in a
   connected server's results when you turn it on for that server ([PRIVACY.md](PRIVACY.md)).
3. **The approval gate stops every write and every MCP tool call**, whatever led to it, and shows
   the exact arguments ([GRANTS.md](GRANTS.md)). An injected instruction can at most propose a
   write you then refuse.
4. **Grants are narrow and recorded.** A grant lets one tool run without asking, for one task or
   for email, never in chat. A hard delete and creating or changing a task can never be granted.
   A run fixes its grants when it starts, and every write it makes is recorded with its arguments
   ([GRANTS.md](GRANTS.md), [TASKS.md](TASKS.md#what-a-run-wrote)).
5. **Granted writes can be undone**: a logged expense from a run is removed from its run page,
   unless it was edited since ([TASKS.md](TASKS.md#undo)).
6. **Email never answers the gate.** A reply can't prove the owner sent it, so a paused write
   waits on its run page ([CHANNELS.md](CHANNELS.md#what-email-never-does)).
7. **Unverified email is never read.** Mail from a stranger is rejected before the app sees it;
   mail from the owner's address without a DMARC pass never reaches the agent
   ([CHANNELS.md](CHANNELS.md#who-cameron-reads)).

A connected server's results get no framing beyond redaction, which is off by default: treat
each server as you would any software you install, and use the gate.

## Out of scope

Deliberately not built, for one owner on their own infrastructure:

- **Several users, or roles.** One kind of user, the owner.
- **Re-authentication before a sensitive action.** A signed-in session can approve any write.
- **A second factor of Cameron's own.** Use your OIDC provider's.
- **Encryption of the database by the app.** Only stored MCP credentials are encrypted; your
  records rely on the host (disk encryption, [DEPLOYING.md](DEPLOYING.md#encrypt-the-hosts-disk)).
- **Rate limits beyond sign-in.** Every other route needs a signed-in session first, except the
  health check and the MCP OAuth callback.
- **A compromised host.** The process holds the secret key in memory, and the database owner can
  lift the security log's triggers ([SECURITY_LOG.md](SECURITY_LOG.md#insert-only-and-how-it-is-enforced)).
