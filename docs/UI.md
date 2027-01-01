# The app shell and page style

Cameron is a compact app, not a landing page. Since v8 it has two kinds of work to show: chats
(you asked) and task runs (Cameron acted while you were away). The shell is built so both have a
place, and so new screens use one style instead of being restyled later.

## The shell

`src/app/(app)/layout.tsx` wraps every app page in `AppShell` (`src/components/shell/`). The route
group only shares the layout; URLs are unchanged.

- **The sidebar carries app-level navigation** (v11.1): the mark, a quiet **New chat** row, then
  **Home**, **Activity**, **Automated tasks** (`/tasks`), **Connections**
  (`/settings/connections`) and **Email** (`/settings/email`), a hairline, the chat list, and **Settings** pinned at the bottom with
  the release. Home is `/` and is active on chat threads too. Which row is current is
  `src/components/shell/navPaths.ts`. A task run's thread is not a chat and isn't listed
  (docs/TASKS.md).
- **A slim top strip** (`TopBar`) holds the notification bell on the right, so it stays when the
  sidebar is closed; closed, it also shows the sidebar toggle and the mark on the left. There is no
  header band, status dot or "local" label.
- **The bell** (`NotificationsBell`) is the needs-you count as a badge and a popover: every paused
  run first (an amber dot), then the latest three finished runs, each linking to its run page, and
  **View all activity**. It reads `GET /api/home` with Home's own query (`HOME_QUERY_KEY`, polled
  every 30 s), so the count and Home's Needs you never disagree. The endpoint lists paused runs
  by status with no limit. Chats left on an approval are not counted: nothing stores that per
  thread yet.
- **The account row** at the bottom of the sidebar (`SidebarAccount`) shows the owner's address and
  opens a menu: Settings, Security & sessions, **Sign out** (this session; the same form POST as on
  Security) and the release. With no sign-in configured it is a plain Settings link. The chat list
  has no refresh button: it refetches itself. The sections are listed under [Settings](#settings).
- The shell persists across navigation, so the mobile sidebar overlay closes on every route
  change instead of on remount.

## The page style

`src/components/ui/panel.tsx` and `src/components/ui/approvalCard.tsx`. Same tokens as the rest
of the app (`globals.css`). Since v11 it is borderless: **a border or fill means a separate thing
you act on**; everything else sits on the paper ground.

- **One paper ground.** Pages don't add their own tinted backgrounds.
- **`PageBar` + `PageBody`**: a 22px title and one line about it, then a single column of
  sections. Home writes its own header the same way.
- **Sections** (`Panel`): a small mono uppercase label (`monoLabel`, muted) with an optional aside,
  then the content, then an optional footnote. No box. The content bleeds 14px into the gutter, so
  a row's hover fill lines up with the label and the text inside it doesn't move.
- **Rows**: `panelRow` is a list row, a hairline above and a warm fill on hover; `panelBlock` is
  the hairline without the hover, for a form or a note inside a section.
- **Tables** only for tabular data (all runs, logs): plain grey column labels (`columnLabel`), no
  header band, hairline rows.
- **Status** (`Status`, `StatusDot`, `RUN_STATUS`): green done, red failed, ink pulsing while
  running, each a dot plus its words, never the dot alone. **Waiting** is a soft amber pill
  ("Waiting for you"). Labels are sentence case.
- **Pills** (`tagClass`): full radius, no border, sentence case, no mono caps. `tagClass("waiting")`
  ("1 waiting") is amber, so only for something that stops on the owner.
- **Containers only where they carry meaning**: decision tiles in amber (below), a danger zone in
  red (a failed run, a delete confirmation), a recommended item as a tinted fill.
- **Amber means something stops on the owner**, plus each page's primary CTA (`primaryButton`). One
  exception: the usage gauge's icon on a nearly full chat ([Usage](#usage)).
- Rejected: big type, warm section bands, soft drop shadows, white panels around every section.

### Usage

Tokens and cost of a chat ([where they come from](ARCHITECTURE.md#tokens-and-cost)), in `src/components/usage/`:

- **On the message box** (`ChatUsageGauge`): the chat's length in tokens, and its messages out of
  `CHAT_MESSAGE_LIMIT` (300, `src/lib/chat/limits.ts`). Every message counts, tool results included: one
  request can add dozens, so the owner's own say little about a chat's length. **Nothing stops at it yet.** The icon goes from light
  to dark as the chat fills: `--faint`, `--muted-foreground` from half, `--brand-dim` from 80%; the count
  says the same in numbers. A click opens the details: what was used so far, and the cost. On a phone only
  the icon shows.
- **Under each reply** (`TurnUsageLine`): one line, "76.4k tokens · $0.017", where the answer to a message
  ends. A click opens the breakdown. It is hidden while the answer is being written, and when the provider
  reported nothing.
- **On a run's page**: tokens and cost among the run's facts.

The chat's figures load once with the chat and again when a run on it ends, so opening a breakdown never waits.

### Decision cards

Everything that stops on the owner uses `approvalCard.tsx`: the chat's approval card
(`ToolActivityGroup`), a run page's approvals, a server's question (`ElicitationCard`) and
Cameron's own (`QuestionCard`, in chat and on a run page).

- **`ApprovalCard`**: a soft amber tile (`--decision`, 16px radius) with an icon chip, **lock to
  approve, ? to answer** (`kind`), a title and one line under it (who asks, the tool). The chip is
  hidden from screen readers; the title says what it is.
- **Inside**, fields sit on a lighter cream surface (`--decision-surface`, `decisionField`). The
  argument renderers switch to it inside a tile with Tailwind's `in-[.decision]:` variant, so they
  keep one API.
- **Pill buttons**: amber for the main action (`decisionButton`), cream for the others
  (`quietDecisionButton`); both show an ink focus ring.
- **Deny opens an optional reason** inside the tile (`DenyReasonForm`): a short textarea on the
  cream surface, focused when it opens, then a cream **Deny** pill and `back`. Escape backs out
  (focus returns to Deny), Ctrl/Cmd+Enter denies, blank is a plain denial. The field stops at 500
  characters and counts down over the last 100. The note goes to the agent with the denial
  ([ARCHITECTURE.md](ARCHITECTURE.md#deny-with-a-reason)). Deny stays cream: amber is for approving.
- **Once decided, a card is a plain record row** (`DecisionRecord`): a check or a cross, what was
  decided and the status ("waiting for 1 more decision", "ready to send", held back "not run"),
  with `change` while it isn't sent (which clears a reason too). A denial's reason shows under the
  row as plain text (`note`). No fill: amber only ever means "waiting on you".
- **Lists of what waits** (Home's Needs you, `/tasks`' Waiting for you): `WaitingHeading` (an
  amber dot, the words, an ink count) and one `DecisionTile` per run (14px radius, chip, pill).
  The first tile's button is amber, the rest cream, so the page has one primary action.

Contrast, measured from computed colours: `--decision-foreground` 5.5:1 on the tile and 6.0:1 on
the cream surface, `--muted-foreground` 4.9:1 and 5.3:1, ink 17:1 and 19:1, ink on an amber
button 9.2:1.

`/tasks`, `/settings/email`, Home and the run page are built this way. The chat thread and the parts of Settings
that wrap older components (Connections, Email) still use the older look.

## Settings

One page, a section per URL, `/settings/<section>` (`src/app/(app)/settings/`). The layout puts the
section list on the left and the section's page beside it; `/settings` goes to General.

| Section             | URL                      | What it holds                                                                           |
| ------------------- | ------------------------ | --------------------------------------------------------------------------------------- |
| General             | `/settings/general`      | Currency and time zone, each marked set by you or a fallback                            |
| Model               | `/settings/model`        | Provider and model, an optional model for reading documents, and what the provider sees |
| Connections         | `/settings/connections`  | MCP servers: a grid, a page per server (`/[id]`), an add page (`/new`)                  |
| Email               | `/settings/email`        | Addresses, alerts, what a message may do                                                |
| Memory              | `/settings/memory`       | What Cameron remembers                                                                  |
| Security            | `/settings/security`     | Sessions, the security log, sign out everywhere                                         |
| What Cameron can do | `/settings/capabilities` | Advanced: the built-in tools and which need approval                                    |
| Task limits         | `/settings/limits`       | Advanced: runs at once, timeout and retries for every task                              |
| Redaction           | `/settings/redaction`    | Advanced: where link and address redaction is set; it links, it sets nothing            |

- **The registry is `src/lib/settings/sections.ts`** (a zero-import leaf): ids, labels, the group,
  the one-line summary and `LEGACY_REDIRECTS`. The nav, the header, `next.config.ts` and the
  tests read it, so a section is added in one place. The Advanced group opens by itself when the
  current section is in it.
- **The old pages redirect** (`next.config.ts`, temporary): `/settings`, `/connections`, `/email`,
  `/memory` and `/capabilities` go to their section; query strings carry over and the browser
  keeps the hash. The MCP OAuth callback redirects to `/settings/connections` with its query.
- **The nav** (`SettingsNav`) marks the current section with `aria-current="page"` and shows small
  tags (the currency, the server count, email on or off, the memory count) from four cheap reads
  (`src/lib/settings/tags.ts`; a failed read drops its tag), read again on each move between
  sections through `GET /api/settings/tags`. Below 760px it is a select.
- **General writes through `PUT /api/config`**, which applies the catalog `set_config` uses
  (`src/lib/config/catalog.ts`): an unknown key or an invalid value is refused and nothing is
  written. It differs from the tool only in needing no approval: the owner is typing it.
- **Task limits** moved here from `/tasks`; a task's own limits stay on the task.

## Home

`/` (`src/components/home/Home.tsx`), from `GET /api/home`. It is the new-chat screen too: the
page renders `<Thread threadId={null} renderEmpty={…Home…} />`, so Home is the thread's empty
state and the thread lifecycle is unchanged. The first message creates the thread, the URL is
adopted with `replaceState`, and the same `Thread` shows the conversation with no remount.

- **Needs you** (the only amber block): a heading with an amber dot and an ink count, then every
  paused run as its own tile, with a lock for an approval or a ? for a question (a connected
  server's or Cameron's; an answer is never an approval), the task, what it waits on, when the
  run started, what it wrote so far, its summary, and a button to the run page: the first tile's
  is the amber **Review**, the others' the quiet **Open** (the link's label still says approve or
  answer). A pause of any other kind gets an hourglass, so a tile never claims an approval it
  isn't. There is no paused-at time yet: the line says when the run (or its latest resume) started.
- **A tile's amount** is shown only where the server can derive it honestly (`pendingAmountOf`,
  `src/lib/tasks/home.ts`): the run is paused on an approval and every pending call is
  `log_expense` with `type: "expense"` or `log_from_document` (always an expense), with an
  `amount` (its absolute value, as stored) and an explicit `currency`, all the same; the amount
  is their sum. Income never counts: any income call, or none typed, shows no amount. A missing or mixed currency, any other tool, or a thread
  that can't be read shows no amount. Cameron never fills in a currency. This reads each paused
  run's thread on every poll (usually one or two).
- **The header** (`homeHeaderOf`): "Good morning / afternoon / evening" and a line like
  `Friday 4 December · next run Sat 09:00`, computed on the server in the owner's time zone
  (`ownerTimezone()`), not the browser's. The response also carries `timezone`, and every time on
  Home is shown in it. There is no "N things happened since your last visit": a session's
  last-seen time is written at most every five minutes and is per device, so any count would be
  a guess.
- **Since you were away**: the latest five runs that aren't paused (not filtered by time), with
  **All activity →** to `/activity`. Each is one line: status dot, name, what it wrote
  (`writesLine`: "wrote nothing", "3 written · 2 without asking", "wrote nothing · 3 connected tool calls", failures always named), its summary
  or a failed run's error cut to 60 characters (`ROW_DESCRIPTION_MAX`, full text on hover) and the
  time. In a narrow column (a phone) the name and time stay on the first line, and what it wrote and
  its summary go under them. They link to the run page. The column is 720px wide, the groups are stacked, and clear space
  sits above the message box.
- **Coming up** (with **Automated tasks →**): at most five enabled tasks, soonest first, a date box and their next run; the number of tasks turned
  off is a footnote.
- **The message box** is pinned at the bottom, with no example prompts (a new owner has **Get
  started** instead). Its toolbar carries the
  **model chip** (`ModelPicker`, here and in every thread): the model this chat uses, with "this chat"
  when it is the chat's own, or "Choose a model" when none is set. It opens a picker (provider, model
  name) with two ways to save: **This chat only** or **Default for all chats**, which also clears the
  chat's own. A chat with its own can **go back to the default**. A choice made before the first
  message is held on screen (`ChatModelContext`) and saved with the chat. It shows nothing until the
  chat's model is known. The sidebar has no model row.
- **The fallback** (`showsTasks`): with no paused run, no run at all and no task turned on, Home
  shows [first run](#first-run) while a step is missing, then, with no data yet, the **Get
  started** tile, otherwise today's chat hero (`ChatHero`). Tasks that exist but are all off don't
  count. While the data loads Home is blank, not the hero, so it doesn't flash; an error shows the
  hero.

**The summary is stored, not read from the thread.** Home would otherwise load a checkpoint per
run on every poll. `task_run.summary` (migration `0017_task_run_summary`) is the run's last agent
message with text, capped at 1,000 characters, saved where a run settles: at the end of
`executeTask` and in `syncTaskRun` after a resume. It is cleared with the transcript. The run
page still reads the full report from the thread. Runs from before the column have none.

The write counts come from `write_record`, reading only each row's tool, allowance and its result's
`ok` / `error` fields (`outlinesForRuns`, gated writes only: memory writes aren't counted), counted by `countWrites` with the run page's own
failure rule (`failureOf`). Calls to connected tools are counted apart (`connected`), here, on the run
page and in the emails: they may only have read something.

## First run

What a new install needs before it can chat. The UI does only what Cameron can't do itself: sign
in (`/sign-in`) and choose its model. There is **no wizard route and no "onboarded" flag**: Home's
empty state renders the next missing step, derived from stored data by `GET /api/first-run`
(`readFirstRun`, `src/lib/firstRun/`), so a refresh resumes and a stack that already has a model
and settings lands straight on Home. A run, a paused run or an enabled task skips all of it.

1. **No model** (`readModelSettings()` is null): **Step 1, model.**
2. **Model set, `currency` or `timezone` not set by the owner** (`isSet`, the `get_config`
   meaning): **Step 2, currency and time zone.**
3. **Both done**: the normal Home.

- **Step 1** has a card per provider (the chosen one is the soft amber `--decision`), a model
  field, the base URL for an OpenAI-compatible endpoint, and the variable the provider reads,
  named plainly. It saves through `useModelSettings`, the same hook and route as
  `/settings/model`: one write path. **There is no key check**: the first message is the test, and
  a bad key fails there with its variable named (`describeRunError`).
  Both this step and `/settings/model` end with `SpendLimitNotice`: copy only, no setting stored,
  saying Cameron has no spending limit yet and linking the selected provider's own page on setting
  one (all four when none is chosen; `src/lib/config/spendLimits.ts`).
- **Step 2** is prefilled from the browser: the time zone from `Intl`, the currency from the
  locale's region (`currencyFromLocale`, a short list of regions, `USD` as the fallback). A
  prefilled value carries a "from your browser" pill, placed outside its `<label>` so the label
  stays the field's name; it goes away when the value is edited. Each value is written through
  `PUT /api/config` (`writeOwnerSetting`), so an invalid value is refused and nothing is written,
  and the owner's choice shows as set on `/settings/general`. The currency is written first, so if
  the time zone is then refused the currency stays saved. **With data** (`hasData`, e.g. an install
  from before time zones existed) the same form has no progress bar and no step count, is prefilled with the currency already chosen (never overwritten by the browser's guess), is titled
  "Confirm your currency and time zone", and says the server's zone was used until now only when
  the zone is unset (`settingsFraming`, pure).
- **Amber** is the primary button, a two-segment progress bar (the current step and those before
  it) and the chosen provider card. Nothing else.
- **"No data yet"** is no transaction and no chat thread (`hasData`). Task runs, memories and
  settings don't count (a stack with a run shows tasks instead). Home is then a greeting, one
  tile, **Get started with Cameron**, which **sends** `GET_STARTED_MESSAGE` (unlike a `?starter=`
  link, which only fills the box), and the message box with its model chip. Sending creates the
  first thread, so the tile is gone from then on. The message loads the `cameron-onboarding` skill,
  which takes it from there (a connection, a file or one expense, a first answer, a task):
  [ONBOARDING.md](ONBOARDING.md).
- **Cameron never speaks first**: nothing calls a model on page load; the tile sends only on a click.
- The query uses `gcTime: 0`, so a return to `/` reads fresh data instead of showing a step that
  was finished a moment ago.

## Activity

`/activity` lists everything Cameron did, wherever it started, newest first, under a mono heading
per day (`Today · Sun 6 Dec`, `Yesterday · …`) in the owner's time zone (the response's
`timezone`, not the browser's). `GET /api/activity` merges two sources by time and pages them with
one cursor; the page loads 30 and **Show older** asks for the next (`useInfiniteQuery`).

- **A write** (from `write_record`, only ones that succeeded: a refused or failed gated call is
  recorded but not listed): the time, a source icon (chat, task, email), what happened in plain
  words (`describeWrite`) with the amount beside it when the result honestly has one (a logged
  expense's own `amount` and `currency`, never guessed), where it came from (a link to the chat or
  the run, plain words when it is gone: "a chat that was deleted") and how it was allowed ("you
  approved", "allowed without asking", "no approval needed" for the memory tools), and the model that asked for it when known. **Undo** shows
  where the closed catalog has one; an undone entry stays, struck through and muted, marked
  "undone by you". **Remove** asks first ("only removes the record, not what Cameron wrote", and
  that it can't be undone from here when an undo was still open), then deletes the record and
  frees the uploads only it named.
- **A connected server's tool** is recorded and listed like a write, as "Used a connected tool:
  <name>". Every one is approved or granted first, reads included, and Cameron can't tell which ones
  changed something, so it doesn't say one did, and it leaves them out of **Only changes to my
  data** (`isConnectedTool`; the filter is in SQL, so a page stays full). One that did change
  something, such as a sent email, shows in the full list only.
- **A run** (from `task_run`, any status): its title, status, and its saved summary or a failed
  run's error, linking to the run page. A paused one carries the amber **Waiting for you** pill,
  also a link. Amber means nothing else here.
- **Filters**: where it started (All, Chats, Tasks, Email; a chat has no runs) and **Only changes
  to my data**, which is Cameron's own writes, memory writes included: no runs and no connected
  tools. Both are query
  parameters of the same endpoint, so a page boundary never lands inside a filtered gap. The page
  reads the same parameters (`?source=task`, `&changes=true`) and keeps the address in step, so a
  link opens a filtered view.

## Tasks

`/tasks` (`src/components/tasks/TasksView.tsx`): a `PageBar` whose action is the primary button
**New task in a chat**, then **Waiting for you** (paused runs), **Your tasks** and
**Recommended**. Run history is Activity's: the "All runs →" link in Your tasks opens
`/activity?source=task`, and each task row links its last run.

- **Your tasks** are rows (`panelRow`): title, "· recommended" for a joined shipped task, a "N
  waiting" pill, the description, a meta line (schedule in words · next run, or "off, only Run
  now" · what it may do unasked), then the quiet controls (limits, summary email, Edit, Delete,
  grants), with Run now and the switch on the right. A group of pills filters All / On / Off,
  each with its count; an empty filter says "No tasks here. Turn on a recommended one below, or
  describe one in a chat." Grouping, filters and wording are pure, in `taskList.ts`.
- **Recommended** are soft tinted tiles (`bg-surface-warm`, not amber: amber is decisions and the
  primary button): title, description, schedule in words, **Turn on**, and a "Needs …" line when
  its tools aren't available. Turning one on moves it into Your tasks. Details:
  [TASKS.md](TASKS.md#on-the-tasks-page).
- **Tasks are created in chat only** (`validate_task` → `create_task`): there is no form.

## The run page

`/tasks/runs/<id>` (`src/components/tasks/RunView.tsx`): a `PageBar` with the task, trigger and
status, then a main column and an aside (one column below `lg`).

- **Main**: a failed run's error first; **Cameron's report** (the run's last agent message, as
  markdown); while paused, **Waiting for you** with its decision cards and a **Resume run** row; the **Transcript**, folded
  and read-only (the chat's `MessageList`, without approval callbacks, not auto-scrolling).
- **Written by this run** (`RunWrites.tsx`), between the waiting bar and the transcript: one row
  per recorded write, MCP calls included: what it did in plain words (`describeWrite`), the tool,
  "ran without asking" or "approved by you", the time and the model that asked. A write with an undo has an **Undo**
  button (a plain bordered button, not amber: it is not an approval); an undone one is struck
  through and tagged `undone` (a pill); a refusal shows under its row. Arguments and result sit behind
  "details".
- **Aside**: the run's facts (trigger, when it was scheduled or asked for, started, finished,
  attempts, the models it ran on, the task's description) and **Ran without asking**, the run's fixed grants. A finished
  run with a thread has **Delete transcript**, which asks inline before deleting.
- **Waiting for you** reuses the chat's cards: `ToolActivityGroupCard` for the gated calls (one
  decision per call, `change` to undo), `ElicitationCard` for a server's question and
  `QuestionCard` for Cameron's own (`ask_owner`: the options as radio rows, the owner's own answer
  when the question takes one, decline, `change`; its text is rendered `**bold**`-only, as it can
  quote an email). A server's questions and Cameron's are answered together in one resume. An
  answered question stays in the transcript as the question and the answer (`QuestionAnswer`,
  always open). Decisions stay local until every call has one; **Resume run** sends them together (it reads **Send back to
  Cameron** when one is a denial, since a denial sends the step back). A refusal is shown on the
  bar and the decisions reset.
- While the run is `running` the page polls every 2 s and says it can be closed.
- Not yet: "Ask about this run".
