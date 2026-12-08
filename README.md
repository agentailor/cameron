# Cameron

> **A personal finance agent you own and run yourself.** Built in public alongside the
> [Agentailor](https://blog.agentailor.com) blog — one tagged release per article.

![Cameron — approval gate](docs/images/hero-approval.png)

_Cameron asks before it writes. Every time, for every capability._

[![Release](https://img.shields.io/github/v/release/agentailor/cameron?label=release&color=f59e0b&logo=github)](https://github.com/agentailor/cameron/releases/latest)
[![CI](https://img.shields.io/github/actions/workflow/status/agentailor/cameron/ci.yml?label=ci&logo=github)](https://github.com/agentailor/cameron/actions)
[![TypeScript](https://img.shields.io/badge/TypeScript-6.0-blue?logo=typescript)](https://www.typescriptlang.org/)
[![Next.js](https://img.shields.io/badge/Next.js-16.4-black?logo=next.js)](https://nextjs.org/)
[![LangGraph](https://img.shields.io/badge/LangGraph.js-1.4-green?logo=langchain)](https://langchain-ai.github.io/langgraphjs/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16+-blue?logo=postgresql)](https://www.postgresql.org/)

---

## What Cameron is

Cameron tracks spending, imports bank exports, answers questions about where the money went, and
— over the arc of the series — learns to build its own capabilities. It runs on your machine,
against your Postgres, with your API key.

It's built for two audiences at once: the **owner**, who dogfoods it daily on real finances, and
the **reader**, a developer learning agent engineering by running Cameron against seed data.

### Three rules, never relaxed

1. **Cameron never moves money or mutates financial records without explicit human approval.**
2. **Every capability passes the same approval gate** — built-in, skill, connector, or
   self-written. No exceptions: only reads that change nothing run freely, and a write runs
   without asking only where the owner granted it ahead of time, for one task or for email.
3. **All financial data stays on infrastructure the owner controls.**

These aren't aspirations. Rule 1 is enforced by a human-in-the-loop interrupt in the graph; rule 2
by one module, `gatedTools.ts`, that the gate and the capabilities page both read: a tool pauses
unless it is a listed read; rule 3 by the fact that nothing ships to a hosted backend — the
database is yours.

Rule 3 has one condition: **the model provider sees what Cameron sends it** — your messages, the
results of the queries it runs, the documents and emails it reads. With a hosted model, that
share leaves your infrastructure. The rule holds fully only with a local model, through the
`openai-compatible` provider. What Cameron defends against, and what it leaves to you:
[docs/SECURITY.md](docs/SECURITY.md).

---

## What it looks like

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/images/approval-gate.png" alt="Approval gate" width="440" />
      <br /><strong>The approval gate</strong>
      <br />Nothing is written until you approve it.
    </td>
    <td align="center" width="50%">
      <img src="docs/images/run-sql.png" alt="SQL tool call" width="440" />
      <br /><strong>Ask anything, in SQL</strong>
      <br />Read-only queries, shown as written and as run.
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/images/capabilities.png" alt="Capabilities page" width="440" />
      <br /><strong>Every capability, listed</strong>
      <br />What Cameron can do, and what needs your approval.
    </td>
    <td align="center" width="50%">
      <img src="docs/images/csv-import.png" alt="CSV import" width="440" />
      <br /><strong>Import your bank export</strong>
      <br />Cameron proposes the mapping; you confirm it.
    </td>
  </tr>
</table>

---

## Skills: instructions loaded on demand

Cameron's know-how doesn't all live in the system prompt. A **skill** is a folder in
[`skills/`](skills/) holding a `SKILL.md` — instructions in the
[AgentSkills](https://agentskills.io/specification) format. Only each skill's name and description
sit in the prompt; the agent calls `load_skill` to pull the full body into context when it decides
the skill is relevant. That's progressive disclosure: the instructions cost you nothing until
they're being used.

![Cameron drawing a report from the expense-reporter skill](docs/images/cameron-report-exporter.png)

_Asked for an evolution chart, Cameron loads `expense-reporter`, queries the monthly totals, and
draws the chart the skill told it to pick._

Adding one is a file, not a code change — create `skills/<name>/SKILL.md` with `name` and
`description` frontmatter and restart. An invalid skill is dropped and logged; the valid ones still
load, and an empty `skills/` directory is not an error.

**Reading a skill approves nothing it tells you to do.** `load_skill` is read-only, so it
auto-approves — but the instructions it returns reach mutating tools through the same gate as
everything else. Rule 2 holds: the approval boundary does not move because the agent read
something first.

See [docs/SKILLS.md](docs/SKILLS.md) for the validation rules, the failure policy, and why
`skills/` (shipped product code) is not `.agents/skills/` (gitignored dev tooling).

---

## Quick start

### Prerequisites

Install these before you start:

- **[Git](https://git-scm.com/downloads)** and **[Docker](https://docs.docker.com/get-docker/)**
  with Compose, for either way of running Cameron.
- **A model to talk to**: an API key for Anthropic, OpenAI or Google, or any **OpenAI-compatible**
  endpoint (Ollama, vLLM, LM Studio, Groq, OpenRouter, DeepSeek). A local runtime needs no key at
  all; you point Cameron at its base URL in Settings.
- **[Node 20+](https://nodejs.org/) and [pnpm](https://pnpm.io/installation)**, only to run the app
  on the host. This is also the path that can load sample data.

### Run it (Docker only)

You pick the provider and model **in the app**, not in the environment — with nothing chosen
Cameron says it's unconfigured rather than guessing. `.env` only ever holds the keys.

```bash
git clone --branch v11 https://github.com/agentailor/cameron
cd cameron

cp .env.example .env              # add your model API key, if your provider needs one, set
                                  # CAMERON_SECRET_KEY (openssl rand -base64 32), the
                                  # production credentials (POSTGRES_PROD_PASSWORD,
                                  # S3_PROD_ACCESS_KEY_ID, S3_PROD_SECRET_ACCESS_KEY), and
                                  # owner sign-in (CAMERON_OIDC_*, CAMERON_OWNERS)
docker compose --profile full up  # http://localhost:3200
```

**Only you can use it.** Production refuses to start without sign-in: create an OpenID Connect
client at a provider you already use, with `<your Cameron URL>/api/auth/callback` as its redirect
URI, and list your email in `CAMERON_OWNERS` ([docs/SIGN_IN.md](docs/SIGN_IN.md)). On first visit
you choose the model, then confirm your currency and time zone, and **Get started with Cameron**
walks you through bringing in your first records.

`CAMERON_SECRET_KEY` encrypts the credentials you give MCP servers (env vars, headers, OAuth
tokens) before they reach the database. Without it, saving one fails rather than storing it in
plaintext. Keep it out of your backups; lose it and you re-enter those credentials.

That builds the app, waits for Postgres, applies migrations, and starts everything. Nothing else
is needed on your machine.

> **Why `--branch v11`?** Tags are the stable points — each one matches a published article and has
> passed CI before release. `main` is the working trunk and runs ahead of the latest tag between
> articles, so it may carry half-finished work. Clone the [latest
> release](https://github.com/agentailor/cameron/releases/latest) to start from something known
> good; `git checkout main` if you want what's in flight.

This is the stack that holds your real financial records — its Postgres (`:5546`) and VersityGW
object store (`:9102`) are separate containers on separate volumes from the dev stack below, so working on
Cameron can't disturb your data. They listen on `127.0.0.1` only, the stack has no default
credentials, and it refuses to start misconfigured: see [docs/DEPLOYING.md](docs/DEPLOYING.md),
which also has backups (`pnpm backup`), the steps for upgrading an existing stack, and how to
harden the machine it runs on. Stop it with `docker compose --profile full down`; adding `-v`
to that command **deletes your financial data**.

> **Upgrading a stack that still runs MinIO** (v10 or v11)? The object store is now VersityGW, and
> your uploaded files have to move across first: [docs/MOVING_TO_VERSITYGW.md](docs/MOVING_TO_VERSITYGW.md).

### Work on it (app on the host)

Use this path to change Cameron, or to try it on sample data. From your clone:

```bash
pnpm install
cp .env.example .env       # add your model API key and a CAMERON_SECRET_KEY
docker compose up -d       # dev dependencies — Postgres :5544, S3 object store :9100
pnpm db:migrate
pnpm db:seed               # optional: sample categories and about six weeks of transactions
pnpm dev                   # http://localhost:3100
```

This stack is disposable: it serves `mydb_dev` on its own volumes, and `docker compose down -v`
resets it without touching anything above.

Then ask it something — _"what did I spend on dining last month?"_ — or drop in a CSV export and
let it propose a column mapping.

The tests are free and offline: `pnpm test` runs with no model, no network and no database.

---

## Built in public, one tag per article

Cameron ships as a linear series of tagged releases — `v1`, `v2`, `v3`, … — one (or two) per
article. Reading about a topic? Check out the tag for the article that taught it:
`git checkout v1`. The release badge above points at the newest tag, and
[`release.yml`](.github/workflows/release.yml) gates every `v*` tag on the test suite and a
typecheck, so a tag is a point that built and passed.

`main` is where the next version is assembled, so it sits **ahead** of the newest tag and can carry
work that isn't finished yet. That's what a trunk is for — but it means the tag, not `main`, is the
place to start if you want Cameron to behave the way an article describes.

The series opens with **[`v1`: Cameron is born](https://github.com/agentailor/cameron/releases/tag/v1)**
— the persona and hard rules, a transaction store you own, approval-gated finance tools, and CSV
import. It's the first release where Cameron stops being a generic chat starter and becomes
itself.

📖 **[Follow the series →](https://blog.agentailor.com/cameron)**

---

## Documentation

The technical detail lives in [`docs/`](docs/) rather than here:

| Doc                                               | What's in it                                                                                                                                            |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [ARCHITECTURE.md](docs/ARCHITECTURE.md)           | System overview, agent workflow, data flow, database schema, MCP integration, approval process, streaming, **project structure**, **available scripts** |
| [SKILLS.md](docs/SKILLS.md)                       | How skills load, the validation rules, and how they're packaged for production                                                                          |
| [ONBOARDING.md](docs/ONBOARDING.md)               | First run and the getting-started conversation: what it does, and its known limits                                                                      |
| [TESTING.md](docs/TESTING.md)                     | Why the unit suite stays free and offline, and what belongs in evals instead                                                                            |
| [API.md](docs/API.md)                             | The generated OpenAPI spec, served at `/api/openapi` and browsable at `/api-docs`                                                                       |
| [OAUTH.md](docs/OAUTH.md)                         | OAuth for MCP servers that need it                                                                                                                      |
| [APP_URL.md](docs/APP_URL.md)                     | `CAMERON_APP_URL`, the address Cameron builds OAuth redirects and email links from; upgrading from `NEXT_PUBLIC_APP_URL`                                |
| [MCP_DISCLOSURE.md](docs/MCP_DISCLOSURE.md)       | Progressive disclosure: a server catalog instead of every MCP tool on every turn (POC)                                                                  |
| [TASKS.md](docs/TASKS.md)                         | Scheduled tasks: the built-in files and your own, drafting one in chat, runs, questions, resuming, what a run wrote and its undo                        |
| [GRANTS.md](docs/GRANTS.md)                       | Which tools a task or email may run without asking, what can never be granted, and "always allow" from a paused run                                     |
| [SECURITY.md](docs/SECURITY.md)                   | The threat model, what is enforced where, the prompt-injection layers, what's out of scope, and how to report a vulnerability                           |
| [SIGN_IN.md](docs/SIGN_IN.md)                     | Owner sign-in with OpenID Connect: setup, who counts as the owner, sessions, signing out everywhere                                                     |
| [REQUEST_HARDENING.md](docs/REQUEST_HARDENING.md) | Same-origin requests, the security headers, and what is off on a hosted install                                                                         |
| [SECURITY_LOG.md](docs/SECURITY_LOG.md)           | The insert-only log of sign-ins, sessions and approval decisions                                                                                        |
| [DEPLOYING.md](docs/DEPLOYING.md)                 | The production stack: required settings, backups and the restore drill, upgrading, and hardening advice                                                 |
| [DEPLOYING_GCP.md](docs/DEPLOYING_GCP.md)         | The same stack on Google Cloud: one VM, the database in Cloud SQL, images in Artifact Registry, secrets in Secret Manager                               |
| [PRIVACY.md](docs/PRIVACY.md)                     | What Cameron redacts before the model reads it: links and email addresses, per surface                                                                  |
| [CHANNELS.md](docs/CHANNELS.md)                   | Email: what Cameron reads and sends, setup, who counts as you, what email never does, where your mail goes                                              |
| [EMAIL_PROVIDERS.md](docs/EMAIL_PROVIDERS.md)     | Adding an email provider other than Resend: the adapter contract and the tests it must pass                                                             |
| [OBSERVABILITY.md](docs/OBSERVABILITY.md)         | OpenTelemetry tracing to a self-hosted backend (Phoenix by default), what a trace contains, and swapping backends                                       |
| [eval/README.md](eval/README.md)                  | The paid, non-deterministic eval suite — never in CI                                                                                                    |

[AGENTS.md](AGENTS.md) carries the conventions a coding agent needs to work in this repo.

---

## Built on a starter

The foundation Cameron builds on — the chat loop, streaming, persistence, dynamic MCP tool
loading, human-in-the-loop approvals, and multi-model support — comes from
[`fullstack-langgraph-nextjs-agent`](https://github.com/agentailor/fullstack-langgraph-nextjs-agent),
a generic LangGraph.js + Next.js agent starter.

That inherited base is referred to as **v0** throughout these docs. It is not a Cameron release
and carries no `v0` tag — Cameron's own history starts at `v1`. The starter keeps its job as the
reusable scaffold; full credit and thanks to it.

Cameron is part of **[Agentailor](https://agentailor.com)**, the hub for developers building AI
agents. It's the Path 1 flagship — _build it yourself, own every layer_.

---

## Contributing

Issues and pull requests are welcome. Before opening a PR:

```bash
pnpm test          # must pass, and must stay free/offline
npx tsc --noEmit   # must be clean
pnpm format        # Prettier
```

New tools ship with their test in the same commit — see [TESTING.md](docs/TESTING.md) for why
that rule exists.

---

## Need help taking this to production?

I help teams design and optimize LangGraph-based AI agents (RAG, memory, latency, architecture).
If you're building something serious on top of this and want hands-on help,
[DM me on LinkedIn](https://www.linkedin.com/in/ali-ibrahim-junior/) — happy to jump on a short
call.

---

## License

MIT — see [LICENSE](LICENSE).

### Acknowledgments

- [`fullstack-langgraph-nextjs-agent`](https://github.com/agentailor/fullstack-langgraph-nextjs-agent) — the starter Cameron's v0 foundation is seeded from
- [LangChain](https://github.com/langchain-ai) for LangGraph.js
- [Model Context Protocol](https://modelcontextprotocol.io/) for the tool integration standard
- [Next.js](https://nextjs.org/) for the framework

---

**Follow Cameron as it grows, one release at a time.** →
[the series](https://blog.agentailor.com/cameron)
