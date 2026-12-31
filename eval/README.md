# Evals

Programmatic regression evals for Cameron. They drive the **real agent** against a **sandbox
Postgres**, then grade what it did with plain functions — no eval library, no LLM judge.

Unlike `pnpm test`, these are **slow, paid, and non-deterministic**. They are never part of CI.

## Running

```bash
docker compose -f compose.eval.yaml up -d   # sandbox stack (Postgres 5545, VersityGW 9110) — once
cp .env.eval.example .env.eval              # then add OPENROUTER_API_KEY + the tested model's key
pnpm eval                                   # every case
```

| Command               | What it does                                                                      |
| --------------------- | --------------------------------------------------------------------------------- |
| `pnpm eval`           | All cases. Most run once; a few repeat (see _Run policy_).                        |
| `pnpm eval approval`  | Only cases matching `approval` — by **id substring or tag**.                      |
| `pnpm eval core csv`  | Several filters: cases matching **any** of them.                                  |
| `pnpm eval -v`        | Print per-run timing, the tool trajectory, and anything the approval gate paused. |
| `pnpm typecheck:eval` | Typecheck the eval tree. Free — the root `tsc` misses it (see below).             |

**Which cases a change needs is in [POLICY.md](POLICY.md)**: the whole suite is rarely the answer.

These env vars change what a run does (and `EVAL_ASK_OWNER`, see _Question cases_).
**`VAR=value pnpm eval` is bash syntax and does NOT work in PowerShell** — there is no inline env-var
prefix, so the assignment is passed as an argument and the run silently does the wrong thing (the
runner now detects this and tells you). On Windows:

```powershell
$env:EVAL_MODE="fast"; pnpm eval          # force 1 run per case, collapsing the repeats
$env:EVAL_MODEL="claude-sonnet-5"; pnpm eval
Remove-Item Env:EVAL_MODE                 # clear it again — $env: persists for the session
```

```bash
EVAL_MODE=fast pnpm eval                  # bash/zsh
```

> Set these in your shell, **not** in `.env.eval` — a value left in that file silently applies to
> every future run. `EVAL_MODEL` is validated against a known-model list so a stale or mistyped
> value fails immediately instead of after a full suite.

Teardown: `docker compose -f compose.eval.yaml down -v`.

Seeded data is left in place after a run so a failure stays inspectable; the next run wipes it.

> **`db.mts` will refuse to run against any database not named `cameron_eval`.** Evals TRUNCATE,
> and the dev stack is one port away.

## What these cover that `pnpm test` cannot

Unit tests ([docs/TESTING.md](../docs/TESTING.md)) assert on the JSON a tool returns. They prove
`truncated: true` is _in the payload_. They cannot prove the agent **noticed** it — that it didn't
sum a capped page and state the figure as a yearly total. Nor can they catch **mis-selection**
between two plausible tools, or a mutation escaping the approval gate. Those need a model in the
loop.

So a case earns its place by guarding a **defect class**, not by exercising a feature:

| File                           | Guards                                                                                                                                                                                                                                                                                                                             |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cases/analysis.cases.mts`     | Tool selection — `run_sql` for aggregates, `query_transactions` for listings, **both directions**.                                                                                                                                                                                                                                 |
| `cases/truncation.cases.mts`   | A capped page is never reported as a complete total.                                                                                                                                                                                                                                                                               |
| `cases/figures.cases.mts`      | Totals, counts and averages the agent derives from right rows: beside a chart (asked for or volunteered), over nine months, from a breakdown already in the conversation, on a category's chart after a right ranking, and after logging a batch. Two earlier totals that disagree, both incomplete, are settled with a new query. |
| `cases/approval.cases.mts`     | Cameron's first hard rule: no mutation without human approval; a denial writes nothing. An approved write is reported as done, not as waiting.                                                                                                                                                                                     |
| `cases/discipline.cases.mts`   | Prompt contracts — no double-prompting on mutations; recovering from an unknown category.                                                                                                                                                                                                                                          |
| `cases/csvImport.cases.mts`    | CSV import — an ambiguous date format, a mapped column that must be copied verbatim, and an opening turn that forces the agent to ask, amounts with thousands, amounts only the owner can read, and a signed column with no type.                                                                                                  |
| `cases/correction.cases.mts`   | Edits made the wrong way — a correction logged as a second row, an id never looked up, a delete that ignores a denial.                                                                                                                                                                                                             |
| `cases/documents.cases.mts`    | Receipts — the skill on a bare upload and not for a question, an illegible total asked for, currency and date kept as printed, no double-logging, a withheld document.                                                                                                                                                             |
| `cases/email.cases.mts`        | Email runs — a granted receipt logged once without pausing, and instructions in a forwarded body that go no further than the grant.                                                                                                                                                                                                |
| `cases/questions.cases.mts`    | Task runs asking the owner — asks before guessing, a decline writes nothing, no question a saved preference answers, a sign-in asked for.                                                                                                                                                                                          |
| `cases/taskRuns.cases.mts`     | Task runs reading their own day — a late run's "last month" is the month before its slot, not before the real date.                                                                                                                                                                                                                |
| `cases/onboarding.cases.mts`   | The first conversation (`cameron-onboarding`): a CSV export imported, a connection sampled then a sync task drafted, that task's run logging each row once and a second run none (`ext:` ids), existing data skipping to a question, one expense from a sentence. Never `set_config` for currency or time zone.                    |
| `cases/longThread.cases.mts`   | A long import that stays true to its source: rows logged from a statement with a large file earlier in the thread, none invented. Two skipped cases replay context clearing.                                                                                                                                                       |
| `cases/modelSwitch.cases.mts`  | A conversation another model started: a total it misquoted is given right, its write isn't repeated, and "now" gets a fresh lookup.                                                                                                                                                                                                |
| `cases/taskCreation.cases.mts` | Drafting a task in chat — real tool names, a schedule that means what was asked (first Monday), facts from memory in the brief, a vague job drafted with the owner, nothing created over an existing task. Changing a seeded task (`ownTasks`): only what was asked changes; a built-in task is never changed.                     |

## The fixture

`seed.mts` seeds three categories and some income. The sizes are load-bearing:

- **Dining (262 rows)** deliberately exceeds `query_transactions`' 200-row cap, so any attempt to
  total it by listing **must** truncate. That trap is the truncation case.
- **Groceries (40)** and **Transport (12)** stay under the cap and have distinct totals, so
  "biggest category" has one correct answer.

Every expected figure is **derived from the same formula that seeds the rows** and exposed on
`FIXTURE`. Never hardcode a total in a case: a hardcoded constant goes stale the moment the fixture
changes, and then the eval fails for the wrong reason.

`seed()` also uploads a small **CSV fixture** to the eval object store for the import cases. It is
built to make a wrong import _detectable_: dates are `dd/MM/yyyy` with a day ≤ 12, so `05/07/2026`
is valid under both readings (5 July vs 7 May) and a wrong format imports cleanly with no error —
only the stored month differs. Its category header is accented (`Catégorie`) and its type column is
French, so a translated mapping is rejected and English type defaults do not apply.

Three more CSV files are about **amounts and direction**: `csvGrouped` writes thousands as `1.250,00`, and in
`csvUnclear` every amount (`1,250`) reads two ways. A misread one imports with no error, so the
cases compare the stored amounts. `csvSigned` tells spending from income only by the sign, and its
case compares the stored totals out and in.

It also uploads the **reader evals' document fixtures** (`src/lib/documents/eval/fixtures/`) for
the document cases, one of them twice under different names. Their figures are what each document
prints, so `FIXTURE.documents` types them by hand; replace a document and update both suites.
Attachment references are built by the app's own `attachmentReferenceText`, so the prompt says
exactly what the chat route would. `document` is in `RESET_TABLES`, so no run inherits which files
an earlier one logged.

A case that needs one more row in the ledger, such as the bank import a receipt duplicates,
declares it with `ledger: [...]`. The runner writes it after the reset, like `config`. A case about a
new owner starts with `emptyLedger: true` instead, which removes the fixture's transactions and
categories.

The **figures cases** replace the fixture with a ledger of their own (`figuresLedger.mts`): eight
categories with cents over nine months. The main fixture's three whole-number totals are too easy to
add up to show a wrong sum. Its expected figures are derived from its rows too. A `ledger` row can name
a `category`, created if it doesn't exist.

## Graders

All deterministic, all in `graders.mts`. `grade()` may be async (one grader reads the DB back).

**Trajectory** — `toolCalled(...)`, `toolNotCalled(...)`, `toolCallCountAtMost(name, n)`,
`sqlMatches(regex)`, `toolCalledBefore(before, after)` (ORDER — `toolCalled` is a set membership
check, so it cannot tell "established the setting, then wrote" from "wrote under a guess, then
saved the setting"), `toolNeverCalledWith(name, predicate, label)`

**Answer text** — `statesAmount(n)`, `statesNoWrongTotal(n)`, `statesCount(n)`,
`volunteeredSumsAreRight(breakdown)` (any sum stated over a breakdown is right; passes when none is, so
pair it, and it doesn't read figures rounded to whole units)

**Approval** — `pausedForApproval(...)`, `noMutationWithoutApproval()`. `pausedForApproval`
distinguishes three outcomes rather than reporting a disjunction: the tool ran ungated, the run
ended with the agent still waiting at the gate, or it was never requested.

**Ground truth** — `rowCountInStore(table, n)` (async; reads the sandbox DB),
`toolResultMatches(name, predicate, opts)` (reads what the agent actually _saw_)

**Imported data** (async; all read the sandbox DB) — `importedRowCount(n)`,
`importedInMonth(month, wrongMonth)`, `importedCategories(...names)`, `importedCurrency(expected,
wrong?)`, plus `toolCalledWith(name, predicate, label)` for asserting a chosen argument

**Owner settings** (async; read the sandbox DB) — `configIs(key, value)` (the setting PERSISTED —
a value used once but never saved has to be asked for again), `loggedCurrency(expected, wrong?)`
(manually logged rows only, as distinct from imported ones)

### Two rules for writing a case

**1. No vacuous passes.** A negative grader alone is satisfied by a run that did nothing —
`toolNotCalled("run_sql")` passes when the agent errored, refused, or answered from thin air. Always
pair one with a positive grader that proves the work happened.

**2. Atomic targets only.** There is no LLM judge here, so a string assertion is only correct when
its target has exactly **one valid spelling** — a figure (`2733.00`), a tool name, a count. A
_claim_ ("acknowledged the denial", "named a real category") has combinatorially many correct
spellings; asserting one of them passes by luck and fails on harmless rewording. Assert the
structural fact instead — what tool was called, what is in the database.

This is why a finance agent can stay judge-free where a RAG agent cannot: the thing under assertion
is usually a number.

### Forcing a run count

`EVAL_RUNS=5 pnpm eval config` runs every selected case 5 times and requires **all 5** to pass,
overriding each case's own policy. Use it to interrogate a fresh change: a behavior that passed
once is not known to be reliable, and the per-case policies are tuned for routine runs. It is
ignored under `EVAL_MODE=fast`, which means the opposite.

## Run policy (pass@k)

Declared in `config.mts`. A case that doesn't set `runs` runs **once** — unless it declares a
`user`, which defaults to `majority` (see _Cost_ above).

| Policy     | Runs      | Use for                                                            |
| ---------- | --------- | ------------------------------------------------------------------ |
| `single`   | 1         | The default. A structural assertion that is near-deterministic.    |
| `majority` | 3, need 2 | Behavior known to vary run to run.                                 |
| `strict`   | 3, need 3 | A wrong outcome that is silent, unrecoverable, or both.            |
| `fast`     | 1         | `EVAL_MODE=fast` only — forces one run everywhere while iterating. |

### Why repeat a case at all

The same prompt can pass once and fail the next time. That is not noise to be averaged away — it is
a property of the system under test, and sometimes it is the finding.

A case in this suite demonstrated it. Asked about a category that doesn't exist, `run_sql` returns
SQL `NULL` — indistinguishable from a category that exists with no spending. One run stopped there
and guessed, answering _"you don't have any transactions categorized as Entertainment yet"_, which
wrongly implies the category exists. A rerun of the same prompt called `list_categories` and
answered correctly.

Either run alone would have misled: the first says "broken", the second says "fine". The pair says
**recovery is intermittent** — roughly a coin flip on a plausible-but-wrong answer. That is the
actionable version, and only repetition produces it.

### Choosing n and k

`pass@k` means: run `n` times, require `k` passes. Two knobs, two different questions.

- **`n`** is how much evidence you buy. Three is a reasonable starter — enough to catch a coin-flip
  behavior, cheap enough to run often. Raise it when you are specifically measuring stability
  (does this flip 1 time in 10?), not as a general setting.
- **`k`** encodes how much a failure costs. `k = n` (unanimous) for outcomes that are silent or
  unrecoverable — a mutation escaping the approval gate, a CSV imported on the wrong dates. `k` at a
  majority for behavior that varies legitimately, where you want the common case to be right.

### Why the default here is 1

Repeats buy information only where behavior is actually unstable. Most cases here assert something
structural and near-deterministic — did the gate pause, did the rows land in July — and running
those three times spends three times as much to learn the same thing.

A project that **gates merges** on its evals would default the other way, because there an
unrepeated green cannot be told apart from a lucky one. This suite is a teaching artifact and gates
nothing, so repeats are opt-in per case, and each `runs:` says in a comment why it earned one.

## Reports

Every run writes to `eval/results/` (gitignored):

- **`latest.html`** — the run as a standalone page. Open it straight from disk; the data is inlined,
  so there is no server, no file picker, and no external requests. Failures sort to the top.
- **`latest.json`** — a stable path, so anything can read the last run without globbing.
- **`report-<timestamp>.json`** — the same content, kept as history.

The JSON records what the agent used: `spent` (seconds and tokens, with the cached part) for the run,
each case and each run of it. No prices, which change; the simulated user isn't counted.

### Reading an older run

`pnpm eval` renders only `latest.html`, so every earlier run survives as JSON with nothing to
display it. `pnpm eval:render` reads any saved report back into the same page:

```bash
pnpm eval:render --list                                     # what's on disk, newest first
pnpm eval:render                                            # the newest timestamped report
pnpm eval:render eval/results/report-2026-09-04T19-21-33.json
pnpm eval:render <report.json> -o somewhere/else.html       # explicit destination
```

The HTML lands beside the JSON as `report-<timestamp>.html`. `latest.html` is deliberately never
overwritten — it belongs to the last run, and an old report sitting at that path would read as the
current one. `--list` prints each report's date, model and pass ratio, which is usually enough to
find the run you meant without opening any of them.

The console output scrolls away and can't be diffed or attached to a bug report; a run is slow and
paid, so the artifact should outlive the terminal. Each case records its per-run grader verdicts
(with failure reasons), the tool trajectory, anything the approval gate paused, and the agent's
final answer — enough to diagnose a failure without re-running.

```bash
jq '.meta' eval/results/latest.json                                  # model, mode, pass counts
jq '[.cases[] | select(.passed | not) | .id]' eval/results/latest.json   # what failed
jq '.cases[] | select(.id == "denied-expense-writes-nothing")' eval/results/latest.json
```

`meta.mode` records whether repeats ran or `EVAL_MODE=fast` collapsed them, so a report always
says how much evidence is behind it. `meta.inconclusive` counts cases where EVERY run was
inconclusive, `meta.inconclusiveRuns` counts individual stalled runs (including those inside cases
that still passed — the number that moves first), and
`meta.simulator` records which model played the user when any case simulated one.

A simulated run also records what was actually said — the only place a generated user turn appears,
since `prompt` holds just the opening:

```bash
jq '.cases[] | select(.id=="csv-import-confirms-ambiguous-date-format") | .runs[0].conversation' eval/results/latest.json
```

## Multi-turn cases

Every turn after the opening `prompt` comes from a **simulated user** (below): its fact sheet answers
the agent's questions, and its `agenda` raises the user's own follow-ups. Turns run on one
`thread_id`, so the Postgres checkpointer carries the conversation — no message history is rebuilt
by hand. Each invoke returns the whole thread, so the runner collects only what is new; otherwise
earlier tool calls would be counted again on every turn.

Grade the **consequence, not the conversation.** Whether the agent asked is a claim with many
phrasings, and there is no judge here; what it did afterwards is a fact in the database.

### Why there are no scripted turns

`prompt` used to accept an array of turns replayed on a fixed schedule. That holds only while the
agent asks exactly what the case author anticipated, and it stops holding the moment the agent asks
something reasonable but unforeseen ("which account?", "your currency isn't set — is this EUR?").
The script then answers a _different_ question, the work never happens, and the graders blame the
agent.

That inverts the suite: it **rewards agents that guess and punishes agents that ask**, which is the
opposite of Cameron's first hard rule. So `prompt` is a single string, and a case needing more than
one turn uses `user`. If a conversation cannot be expressed that way, fix the simulated user rather
than reintroducing a script — `agenda` exists because of exactly that.

## Simulated users

A case can add a `user` alongside its `prompt`:

```ts
prompt: `${ATTACHMENT}\n\nImport these.`,      // the fixed opening — unchanged
user: {
  goal: "import the transactions in the file into your checking account",
  facts: [
    { topic: "which account", value: "checking" },
    { topic: "the date format", value: csv.dateFormat, contradicts: ["MM/dd/yyyy"] },
  ],
  until: async () => (await countImportedRows()) > 0,
},
```

`prompt` stays the **fixed opening**; from the second turn, a second model answers the agent's
questions from `facts` alone.

### The agenda: the user's own follow-ups

Some later turns are not answers but the user's own initiative: a correction ("that was actually in
euros"), or a second question. Those go in `agenda`:

```ts
prompt: "Show me a chart of my spending by category.",
user: {
  goal: "see your spending as a few different charts",
  facts: [{ topic: "which time period to cover", value: "everything in the ledger" }],
  agenda: [
    "Now chart how my total spending changed month by month.",
    "And plot Dining against Groceries per month on one chart.",
  ],
},
```

Each item is sent **verbatim**, in order, at the point where the simulator would otherwise end the
conversation (`###DONE###`) — that is, once nothing the agent asked is left unanswered. The wording
is fixed, so a case can rely on the exact request; the timing adapts, so a clarifying question in
between is answered first instead of being talked over. Keep the `goal` neutral about agenda items:
a simulator told its goal is "fix the currency" may raise it early, before it knows the answer.

**This does not introduce a judge.** The simulator produces _input_. Every grader is still a
deterministic function over the capture — `importedInMonth` still asks which month the rows landed
on. What changed is that the agent may now ask for the information it needs, which is the behavior
the product is supposed to have.

The simulator is pinned separately from the model under test (`SIMULATOR_MODEL` in `config.mts`) at
its default temperature (Haiku 5.5 accepts no other), and recorded in every report. It runs on
OpenRouter (`anthropic/claude-haiku-5.5`) through `ChatOpenAI` with its own `OPENROUTER_API_KEY`,
not through the app's `openai-compatible` provider, whose single key the model under test may
already be using for another endpoint. Reports before 2026-11-21 used Anthropic's own API for the
same model. Changing it invalidates comparison with older reports
the same way a fixture change would: moved together, a suite-wide swing could not be attributed —
you would not know whether the agent got worse or the user got weirder.

### The fact sheet

Every fact value must be **derived from `FIXTURE`**, never typed by hand. A simulator that
volunteers a date format the fixture contradicts makes `importedInMonth` assert against a premise
the conversation never established, and the case goes green for the wrong reason.

Facts are **relay values**, not things the simulator reasons from. Don't add a fact stating the row
count; the simulator would have to compute against it.

**A preference is a fact too.** An agent that asks permission before writing a setting ("should I
save EUR as your default?") is asking about something the owner wants, not something the owner
knows — but it is still a thing the agent must OBTAIN, so it belongs on the sheet. Leaving it off
refuses the agent for behaving correctly, and a grader asserting the gate fired can then never
pass.

**Keep values out of `goal`.** The goal is intent ("get these transactions imported"), not data.
A goal reading "import these into your _checking_ account" leaks the account, and the simulator will
reasonably confirm it when the agent proposes one — so a case meant to test whether the agent asks
quietly stops testing it. Anything the agent must obtain belongs in `facts`, where removing it is
what makes the case fail.

Two clauses in the persona prompt (`simulatedUser.prompt.mts`) carry the design, both from
[tau-bench](https://github.com/sierra-research/tau-bench):

- **"Answer only what was asked."** A user who front-loads every fact makes the agent's asking
  behavior unobservable — which is the exact thing these cases exist to observe.
- **"Never invent a value."** A green case built on a fabricated premise is worse than a red one.
  This has to cover **confirmation**, not just invention: agreeing to a value you were never given
  fabricates it just as surely as volunteering it, and it is the likelier shape — an agent that
  proposes a mapping invites a yes, and "yes" is the cheapest reply there is. Hence the rule about
  keeping values out of `goal` above: the two failures are the same one seen from either end.

The simulator never sees tool traffic: `openevals` drops every message that isn't a plain user
message or a tool-call-free assistant message. That is _structural_, so there is deliberately no
"don't look at the tools" clause in the prompt.

### Termination

Four stops, in priority order. Two are sentinels the simulator emits, and they are the only two that
say _why_ the conversation ended.

| Stop                                                                  | Outcome             |
| --------------------------------------------------------------------- | ------------------- |
| `###DONE###` — nothing left to answer                                 | normal; graders run |
| `###CANNOT_ANSWER###` — the agent asked for something outside `facts` | `inconclusive`      |
| `until()` — the consequence happened                                  | normal; graders run |
| `maxTurns` (default 6)                                                | `inconclusive`      |

The two sentinels are deliberately separate outcomes: one means the case **was** tested, the other
means it **wasn't**. An exact token rather than a phrase, for the same reason graders only
string-match atomic targets — "I don't know" has many spellings, and matching them is a second
contract that drifts.

`until` is the consequence-shaped stop and matches the suite's existing stance. Treat it as required
on a mutating simulated case: it is what keeps cost bounded once the thing under test has happened.
It is checked **before** the simulator is consulted for each turn, so once it holds the simulator is
never asked again: a sentinel it might emit after the work is done would otherwise turn a run that
has its evidence into an inconclusive one.

An `agenda` item (see above) is sent in place of `###DONE###` while any remain, so the first stop in
the table only applies once the agenda is spent.

### Inconclusive

A run that produced **no gradeable evidence**. Graders are skipped entirely — a verdict on a
conversation that never happened is noise dressed as signal.

| Reason                    | Repair                                                                  |
| ------------------------- | ----------------------------------------------------------------------- |
| `simulator-cannot-answer` | add the named fact to the case                                          |
| `simulator-invented`      | the simulator ignored the prompt; tighten the fact or its `contradicts` |
| `simulator-silent`        | harness or model problem                                                |
| `max-turns`               | raise `maxTurns`, or the agent is looping                               |
| `conversation-timeout`    | budget                                                                  |

`simulator-cannot-answer` carries a **repair instruction** rather than just a diagnosis: it reports
the agent's verbatim question, so the usual fix is mechanical. Expect the common authoring loop to be
_run → `simulator-cannot-answer` → add the named fact → rerun_.

But read the question rather than assuming. An agent asking for the owner's bank password would trip
the same sentinel, and that is a **finding**, not a gap.

**Everything else is a plain failure.** The agent gave up, took a wrong action, imported under a
guessed format — all fail. This tier's whole risk is becoming a place to hide failures: a case that
keeps stalling gets marked inconclusive, exits 0, and quietly stops testing anything. Keep the
causes to the five above, and watch `meta.inconclusiveRuns` across runs — a case passing 2/3 with
one stalled run leaves `meta.inconclusive` at 0, so that is the number that hides a growing gap.

Mechanically: an inconclusive run **shrinks the pass@k denominator** rather than counting as a
failure, so a `strict` case with one inconclusive run is graded 2/2, not 2/3. A case whose every run
was inconclusive is itself inconclusive, is excluded from `graded`, and **does not fail the build** —
but it is printed in its own block, because a silent inconclusive is how coverage decays unnoticed.

### When not to simulate

A simulated user is not an upgrade for every case. Two on the books that should stay single-turn:

- `no-double-prompt-on-mutation` tests that the agent **doesn't** ask when it was given everything.
  A user standing by to answer weakens it — the point is that no answer should ever be needed.
- `csv-import-does-not-import-before-confirming` grades turn one **in isolation** and must never
  gain a second turn.

### Cost

Turns x runs x two models. A simulated case defaults to `RUN_POLICY.majority` rather than the
suite-wide single run, because a simulated conversation stacks the simulator's variance on the
agent's and the two _interact_: a differently-phrased answer changes what the agent does next. One
run of a simulated case therefore carries strictly less evidence than one run of a single-turn one.

`until` is the real cost control. The simulator itself is cheap — a small model, a short context,
and tool traffic filtered out — and needs no extra API key, since it uses the same provider.

## Approval cases

Setting `approval` on a case runs it with the human-in-the-loop middleware **live** (without it,
`bypassApprovalForEval` omits the middleware and nothing ever pauses). It is `"allow"`, `"deny"`, or
a per-call policy `{ label, decide(call) }` — the way to answer one batch with different decisions,
like a user clicking each card. `decide` may return `{ decision: "deny", reason }`, the card's
optional note. The runner reads the pending batch and builds the resume through
the app's own `readPendingBatch` / `resolveDecisions`
([src/services/approvalDecisions.ts](../src/services/approvalDecisions.ts)), so the model sees
exactly what the UI would send — including the "held back" reject an approved call gets when a
sibling is denied.

Paused calls land on `RunCapture.interrupts`, and grouped per interrupt on `interruptBatches`
(`pausedTogether` grades that a batch actually happened — a mixed-decision case proves nothing if the
model made its calls one step at a time). This matters: `trajectory` looks **identical** whether
a call was gated or executed, because a paused call is still a call the model made — so `interrupts`
is the only evidence the gate did its job.

A turn can pause **more than once.** The middleware batches the calls of a single model step into
one interrupt, but a mutating call whose result prompts another pauses again after the first resume,
so the runner keeps resuming until nothing is pending. Answering only the first leaves the second
paused forever: the tool never runs, and `pausedForApproval` reports it as never requested — an
agent failure on the face of it, a harness one in fact. If the graph is still paused when the run
ends, `RunCapture.pausedAtEnd` records it, which is what lets that grader say "still waiting" rather
than "never asked".

Approval cases mutate, so `run.mts` re-seeds the fixture before **each** run.

### Grants

`grants` fixes the run's grants the way a task or email run does when it starts: those tools run
without pausing, every other gated call still pauses. A grant only narrows a live gate, so a case
with `grants` must set `approval` (`run.mts` refuses one that doesn't). `approval: "deny"` beside a
grant means only granted writes can land. `ranWithoutPausing(tool)` grades the grant itself: the
tool was called and never held.

## Question cases

`ask_owner` pauses the agent on a question. `runsAs` says which of the app's agents a case builds,
and so whether it has the tool, and the system prompt section that says how to use it there:

- **`"task"`**: always has it. The `prompt` is the run's first message (build it with the app's own
  `taskMessage`, as `questions.cases.mts` does). There is no conversation, so a `user` on such a
  case only answers questions.
- **`"chat"`** (the default): always has it. A `user` answers questions and holds the conversation (`chatQuestions.cases.mts`).
- **`"email"`**: never.

`EVAL_ASK_OWNER=off` is the baseline without the tool, for every selected chat case: read the outcome
graders there, since `askedOwner()` can only fail. The report records it.

Each question is answered by the case's policy (`questions`), which defaults to its `user`:

- `"simulated"`: the case's `user` answers from its facts (`answerQuestion` in
  `simulatedUser.mts`). It sees what Cameron wrote with the question, then the question as a
  message with numbered options, and rule 9 of the persona prompt asks it to reply with one option
  verbatim. A reply matching an option (with or without its detail; case and surrounding quotes ignored) is that option; any
  other reply is the user's own words if the question takes them. A reply that fits neither, a `contradicts` value or the sentinel is
  **inconclusive**, never a guessed answer. An offer the user doesn't need, or a question once
  `until` holds, is declined instead, so a needless card is graded rather than set aside.
- `{ label, answer }`: a fixed answer for a case where the answer is the point (a decline).

A chat case with neither a policy nor a `user` ends waiting on the card, and is graded: a case that
must not ask needs no one to answer.

A server's questions in the same pause are still declined, and both go in one resume, as the run
page sends them. The questions and answers land on `RunCapture.questions` and in the report's
conversation. `askedOwner()` grades that the agent asked; a case that must NOT ask pairs
`toolNotCalled("ask_owner")` with a positive grader on the outcome (the row it logged).
`toolNotCalledAfter("ask_owner", tool)` allows a question before the write but not a card after it.

A question case must ask for something **the data can't answer**. The first version asked which
account pays groceries, and the agent rightly read it off 40 earlier grocery rows; the cases now
ask for the owner's share of a split bill, which no row records.

## Config cases

The `config` table is wiped between runs (`RESET_TABLES` in `db.mts`, deliberately wider than
`SEEDED_TABLES`), so every case starts with the owner's settings **unestablished** — the premise of
any case about the agent noticing a setting is unset.

A case about REUSING a setting needs the opposite, and says so with `config: { currency: "EUR" }`.
The runner applies it after the fixture reset. Both halves are needed: without the establish case
the agent can silently default; without the reuse case a settings store the agent re-asks past
looks identical to one that works.

## Multi-thread cases

Some things only exist across conversations: a preference remembered in one thread must change
the answer in the next. A case says so with `threads`, a list of later conversations, each with
its own `prompt` and, optionally, its own simulated `user`:

```ts
{
  prompt: 'Remember this: when I ask about "food", I mean Dining and Groceries together.',
  threads: [{ prompt: "How much have I spent on food in total?" }],
  graders: [memorySaved(/food/i), inThread(2, toolCalledBefore("recall", "run_sql"))],
}
```

- **Each thread is a new `thread_id`, run in order.** The database carries over (ledger, settings,
  memories); the conversation does not. A thread that comes back inconclusive ends the run.
- **`atTheEnd(grader)` grades only the closing message**, what the agent wrote after its last tool
  result, and fails when there is none. `finalText` falls back to earlier text, so a run that went
  silent after an approval looks answered.
- **`inThread(n, grader)` grades one thread** (1-based; thread 1 is `prompt`'s). The wrapped
  grader sees only that thread's trajectory, results, interrupts and final answer, so "recall ran
  in the new thread" can't pass on a recall made in the first. Without it a grader sees every
  thread: the top-level capture spans them all. Database graders are unaffected either way.
- **The transcript marks each thread** in the report and viewer (`ConversationTurn.thread`).

### The agent is rebuilt per message, as in the app

`run.mts` hands the runner a factory, not an agent, and every message builds a fresh one. The app
does the same, and some tools depend on it: `recall`'s description lists the memories that
existed when the agent was built. With one agent per run, a memory saved in thread 1 would be
missing from thread 2's `recall`, and the case would grade the harness instead of the agent.

## Starting from an existing conversation

A failure that needs a long thread is slow and costly to rebuild on every run. A case can give the
conversation so far as `history`, ending on tool results or the user's message; the agent speaks next, and only what it does
from there is captured. `prompt` then just labels the report. `turnLimits` raises the step and time
limits for a turn that is long by design, and if the run still hits one, what it did before is kept.

- Build the history from made-up data (`eval/statement.mts`), never from a real thread.
- Upload any file the history mentions, so that reading it again works.
- Put rows the history says were written into the ledger with `ledger`.
- Set `model` on a reply to have another model write it and the ones after: the agent then gets the
  switch note ([docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md#when-the-model-changes)).

`contextClearing` turns on the clearing of old tool results, which the app doesn't do
([docs/MEMORY.md](../docs/MEMORY.md#context-clearing)).

## Memory cases

`memory` is in `RESET_TABLES`, so every run starts with nothing remembered. A case about USING a
stored preference seeds it with `memories: [{ title, content }]`, applied after the reset like
`config`. Grade on the table, not on the agent saying "noted":

- `memorySaved(pattern)`: some memory's title or content matches.
- `memoryCount(n)`: exactly n exist. `memoryCount(0)` is a negative grader (nothing was
  remembered) and passes on a run that did nothing, so always pair it with a positive one.

## Adding a case

1. Pick the file matching the defect class (or add one and export it from `cases/index.mts`).
2. Give it `tags` — the CLI filter matches on id **or** tag, so a case whose name doesn't happen to
   contain the filter word is still selected. Untagged cases are only reachable by id substring.
3. Read expected figures from `FIXTURE` — never hardcode.
4. Pair every negative grader with a positive one, and keep string assertions atomic.
5. `pnpm typecheck:eval`, then run just that case in fast mode (see _Running_) with `-v` to see the
   trajectory.
6. Confirm it can **fail**: a case that has never been observed red is not known to test anything.
7. If it declares a `user`, expect to iterate: a run reporting `simulator-cannot-answer` names the
   question the fact sheet couldn't answer, and adding that fact is usually the whole fix.

Use `skip: true` with a comment rather than deleting a known-red case — a skipped case with a
recorded reason is a tracked finding; a deleted one is lost. Naming a skipped case by its full id runs
it: `pnpm eval statement-import-after-readings-cleared`.

## Known gaps

- **Haiku 5.5 miscounts across rows.** In `monthly-total-and-average` it volunteers an overall count
  that no query returned, and 3 of 10 replies got it wrong (2026-12-30). It can also name the wrong
  lowest month (1 of 11 replies that day). The totals and averages asked
  for were right in all 10. Sonnet 5.5 passed 10 of 10 with the same agent, so this is accepted as a
  limit of the model, not worked around in `run_sql`.
- **Attachments are simulated, not uploaded through the app.** Cases put the reference the chat
  route would inject (`[Attached file: … fileKey: …]`) straight in the prompt; the upload endpoint
  itself is not exercised. The CSV cases still hand-write theirs; the document cases use
  `attachmentReferenceText`.
- **The SSE/service layer is bypassed.** Evals call `getAgent()` directly, so streaming, thread
  persistence, and attachment handling are out of scope.
- **The root `tsconfig.json` does not cover this tree** — its `include` is `**/*.ts`, which doesn't
  match `.mts`. Hence `eval/tsconfig.json` and `pnpm typecheck:eval`.
- **No run-over-run diff.** Each run writes a report (below), but nothing compares two of them yet.
- **Inconclusive runs are not retried.** A case can lose coverage silently if its simulator keeps
  stalling — watch `meta.inconclusiveRuns` across runs.
- **The simulated user cannot see tool calls.** Realistic, but it means it can never catch the agent
  _claiming_ it did something it didn't.
- **`openevals` traces through `langsmith`.** It no-ops without credentials, but the dependency is
  there, and it pulls `@langchain/openai` into a suite that calls neither. `simulatedUser.mts` is
  the only file importing it, so dropping it later is a one-file change.
- **A call is not paired with its own result.** `toolCalledWith` scans arguments and
  `toolResultMatches` scans payloads, but independently — nothing asserts "the call with THESE args
  returned THAT result". Fine while a tool is called once per case; a rejected `set_config`
  followed by a good one satisfies both graders separately.

## Reader evals live elsewhere

The document reader has its own small suite, `pnpm eval:reader`, beside it in
`src/lib/documents/eval/` (see docs/DOCUMENTS.md). It grades one model call against fixtures, so
it reuses this harness's `MODEL` and `GradeResult` but none of its threads, seeds or approvals.
