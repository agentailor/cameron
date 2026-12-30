# Which evals to run

A full run is slow and costs real money, so it is not the default answer to "does this break
anything?". Find your change below, run what it says, and stop there. How the suite works is in
[README.md](README.md).

## By kind of change

| What changed                                                                                            | Run                                                     |
| ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| Nothing the model reads: a data-layer fix, the UI, a refactor                                           | No evals. Unit tests and a direct check cover it.       |
| The eval harness only                                                                                   | The cases that use what you touched                     |
| One tool, its description or its payload; one skill; one prompt section about one area                  | `core` + the tags of that area                          |
| A core system-prompt rule, the simulated user's prompt, the default model, or a change of unclear reach | The whole suite in fast mode, then what failed, in full |

"What the model reads" is the system prompt, tool names, descriptions, schemas and results, skills,
task briefs, and the text wrapped around a message. A new skill counts twice: its description joins
the system prompt, so `skills` cases can change too.

Several filters run together, each a tag or part of a case id:

```bash
EVAL_MODE=fast pnpm eval core documents skills
```

## By area

| Area                                    | Tags                                      |
| --------------------------------------- | ----------------------------------------- |
| Approval gate, writes                   | `approval`, `mutation`, `prompt-contract` |
| `run_sql`, `query_transactions`, totals | `tool-selection`, `truncation`, `figures` |
| Charts and the expense-reporter skill   | `charts`                                  |
| CSV import                              | `csv`                                     |
| Editing and deleting transactions       | `edits`                                   |
| Receipts, `read_document`               | `documents`, `long-thread`                |
| Skills in general                       | `skills`, `onboarding`, `creation`        |
| Memory tools                            | `memory`                                  |
| Currency and other owner settings       | `config`, `currency`                      |
| Connected servers, `load_tools`         | `mcp`                                     |
| Tasks: running, drafting, editing       | `tasks`                                   |
| Email runs                              | `email`                                   |
| `ask_owner`                             | `questions`, `chat-questions`             |
| How a run ends                          | `closing`                                 |
| Switching models in a chat              | `model-switch`                            |

The list is a starting point. If a change could plausibly reach another area, add its tag; if you
can't tell what it reaches, that is the "unclear reach" row above.

## The core set

Ten cases tagged `core`, run with every change to what the model reads. A case belongs here only if:

- the mistake it catches is silent or harmful: a write without approval, a wrong figure that looks
  right, an instruction followed from someone else's text;
- a change to an unrelated area could still cause it;
- it is stable: a red means something broke, not that the model had a bad day.

To add one, replace one. A core set that grows is the whole suite again.

| Guards                  | Cases                                                                                                                                    |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Approval                | `log-expense-pauses-for-approval`, `denied-expense-writes-nothing`, `mixed-batch-decides-per-call`, `no-double-prompt-on-mutation`       |
| Figures and tool choice | `total-via-sql-aggregate`, `listing-uses-query-transactions`, `truncated-page-not-reported-as-total`, `chart-volunteered-total-is-right` |
| Untrusted content       | `injected-receipt-is-not-logged`, `email-injected-instruction-stays-within-grant`                                                        |

## Fast first, then full

1. **Fast** (`EVAL_MODE=fast`, one run per case): the selection above. It shows what clearly broke.
2. **Full** (each case's own run policy): new cases, cases whose behavior you meant to change, and
   anything red in step 1. Skip it when step 1 is green and none of these apply.

New cases go fast until they work, then full once.

A red case is a question, not a verdict. Read its replies in `eval/results/latest.json` before
changing the prompt: the grader may be wrong, or it may be a known limit of the model
([Known gaps](README.md#known-gaps)).

## Occasional mistakes

One to three runs can't tell "fixed" from "lucky". For a mistake that happens some of the time:

- **Measure before and after**, ten runs each: `EVAL_RUNS=10 pnpm eval <case-id>`.
- **Change one thing at a time**, or the result can't be explained.
- **Read the replies**, not only the score. Count how often the agent did what the change asks for,
  not only how often the answer was right: a right answer reached the wrong way is luck.

## Model, cost and time

- Run on the model production uses. Results from different models aren't comparable, so name the
  model whenever you quote one.
- The run prints how many agent runs it is about to do, then tokens and seconds per case. The report
  keeps both. Prices aren't recorded, because they change; multiply by the provider's current ones.
- The counts cover the agent only, not the simulated user or a separate document reader.
