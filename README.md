# Cameron

**Cameron is a finance-first agent you own and run yourself, built in public.**

![Cameron's Automated tasks page: runs waiting for approval and the owner's scheduled tasks](docs/images/automated-tasks.png)

[![Release](https://img.shields.io/github/v/release/agentailor/cameron?label=release&color=f59e0b&logo=github)](https://github.com/agentailor/cameron/releases/latest)
[![CI](https://img.shields.io/github/actions/workflow/status/agentailor/cameron/ci.yml?label=ci&logo=github)](https://github.com/agentailor/cameron/actions)
[![TypeScript](https://img.shields.io/badge/TypeScript-6.0-blue?logo=typescript)](https://www.typescriptlang.org/)
[![Next.js](https://img.shields.io/badge/Next.js-16.4-black?logo=next.js)](https://nextjs.org/)
[![LangGraph](https://img.shields.io/badge/LangGraph.js-1.4-green?logo=langchain)](https://langchain-ai.github.io/langgraphjs/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16+-blue?logo=postgresql)](https://www.postgresql.org/)

- **Money:** imports bank exports, reads receipts and invoices, and answers questions about your spending.
- **Connections:** MCP servers, with their credentials encrypted.
- **Channels:** email it a receipt or a question, and it replies when it's done.
- **Tasks:** a weekly digest, or tasks of your own, run on a schedule.
- **Memory:** remembers your preferences across conversations.
- **Skills:** instructions loaded on demand from [`skills/`](skills/), so know-how costs nothing until it's used ([docs/SKILLS.md](docs/SKILLS.md)).

## Three rules it never relaxes

1. It never moves money or changes financial records without your explicit approval.
2. Every capability passes the same approval gate. Reads run freely; a write runs without asking only where you granted it ahead of time, for one task, for email, or for chat.
3. All financial data stays on infrastructure you control.

Rule 3 has one condition: the model provider sees what Cameron sends it (your messages, query
results, the documents and emails it reads). It holds fully only with a local model through the
`openai-compatible` provider. The threat model: [docs/SECURITY.md](docs/SECURITY.md).

## Quick start

**You need:** [Git](https://git-scm.com/downloads) and [Docker](https://docs.docker.com/get-docker/)
with Compose; a model (an Anthropic, OpenAI or Google API key, or any OpenAI-compatible endpoint
such as Ollama, vLLM, Groq or OpenRouter, where a local one needs no key); and, only to run on the
host, [Node 20+](https://nodejs.org/) and [pnpm](https://pnpm.io/installation).

### Run it (Docker only)

```bash
git clone --branch v11.0.1 https://github.com/agentailor/cameron
cd cameron
cp .env.example .env
docker compose --profile full up      # http://localhost:3200
```

Before the first start, set these in `.env` (production refuses to start without them and lists
every problem at once):

| Variable                                                                       | What                                                                                                                                        |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `CAMERON_SECRET_KEY`                                                           | Encrypts connection credentials. `openssl rand -base64 32`; lose it and you re-enter them.                                                  |
| `PROD_CAMERON_APP_URL`                                                         | Where you reach Cameron. Defaults to `http://localhost:3200`; set it to your https origin when hosted ([docs/APP_URL.md](docs/APP_URL.md)). |
| `POSTGRES_PROD_PASSWORD`, `S3_PROD_ACCESS_KEY_ID`, `S3_PROD_SECRET_ACCESS_KEY` | Credentials for the production database and file store. No defaults.                                                                        |
| `CAMERON_OIDC_*`, `CAMERON_OWNERS`                                             | Owner sign-in: an OpenID Connect client plus your email ([docs/SIGN_IN.md](docs/SIGN_IN.md)). Redirect URI: `<app URL>/api/auth/callback`.  |
| Your provider's API key                                                        | Only if it needs one. The provider and model are chosen in the app, never in `.env`.                                                        |

On first visit you pick the model, confirm currency and time zone, and **Get started with
Cameron** walks you through your first records.

This is the stack that holds your real records: its own Postgres (`127.0.0.1:5546`) and object
store (`127.0.0.1:9102`), on separate volumes from the dev stack. Stop it with
`docker compose --profile full down`. **Never add `-v`: it deletes your financial data.** Back up
with `pnpm backup`. Upgrading, backups, restore and hardening: [docs/DEPLOYING.md](docs/DEPLOYING.md).
Upgrading from MinIO? [docs/MOVING_TO_VERSITYGW.md](docs/MOVING_TO_VERSITYGW.md).

> Clone a tag, not `main`. Each tag passed CI and matches a published article; `main` is the
> working trunk and may carry half-finished work.

### Work on it (app on the host)

```bash
pnpm install
cp .env.example .env       # add your model key and a CAMERON_SECRET_KEY
docker compose up -d       # disposable dev deps: Postgres :5544, S3 :9100
pnpm db:migrate
pnpm db:seed               # optional: sample categories and ~6 weeks of transactions
pnpm dev                   # http://localhost:3100, open to this machine only
```

Without sign-in variables, dev is open to localhost only. `pnpm test` is free and offline: no
model, network or database. Then ask it something, like _"what did I spend on dining last
month?"_, or drop in a CSV export.

## Documentation

| Start here                                                                                        | For                                                            |
| ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| [DEPLOYING.md](docs/DEPLOYING.md)                                                                 | Production stack, backups, restore, upgrading, hardening       |
| [SIGN_IN.md](docs/SIGN_IN.md)                                                                     | Owner sign-in and sessions                                     |
| [SECURITY.md](docs/SECURITY.md)                                                                   | Threat model and what is enforced where                        |
| [ARCHITECTURE.md](docs/ARCHITECTURE.md)                                                           | System overview, data flow, schema, project structure, scripts |
| [TASKS.md](docs/TASKS.md) · [GRANTS.md](docs/GRANTS.md)                                           | Scheduled tasks, and what may run without asking               |
| [CHANNELS.md](docs/CHANNELS.md)                                                                   | Email in and out                                               |
| [SKILLS.md](docs/SKILLS.md) · [MEMORY.md](docs/MEMORY.md)                                         | Skills and remembered preferences                              |
| [OAUTH.md](docs/OAUTH.md) · [MCP_DISCLOSURE.md](docs/MCP_DISCLOSURE.md)                           | MCP connections                                                |
| [OBSERVABILITY.md](docs/OBSERVABILITY.md) · [API.md](docs/API.md) · [TESTING.md](docs/TESTING.md) | Tracing, OpenAPI, tests and evals                              |

Everything else is in [`docs/`](docs/). [AGENTS.md](AGENTS.md) holds the conventions for coding
agents working in this repo.

## Built in public

One tagged release per article, from [`v1`](https://github.com/agentailor/cameron/releases/tag/v1)
on: **[follow the series](https://blog.agentailor.com/cameron)**. Cameron grew from the
[`fullstack-langgraph-nextjs-agent`](https://github.com/agentailor/fullstack-langgraph-nextjs-agent)
starter and is part of **[Agentailor](https://agentailor.com)**.

## Contributing

Issues and pull requests are welcome. Before opening one, run `pnpm test`, `npx tsc --noEmit` and
`pnpm format`. New tools ship with their test in the same commit ([TESTING.md](docs/TESTING.md)).

Need help taking an agent like this to production?
[DM me on LinkedIn](https://www.linkedin.com/in/ali-ibrahim-junior/).

## License

MIT, see [LICENSE](LICENSE). Thanks to [LangChain](https://github.com/langchain-ai) for LangGraph.js,
the [Model Context Protocol](https://modelcontextprotocol.io/) and [Next.js](https://nextjs.org/).
