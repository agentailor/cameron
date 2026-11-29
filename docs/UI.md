# The app shell and panel style

Cameron is a compact app, not a landing page. Since v8 it has two kinds of work to show: chats
(you asked) and task runs (Cameron acted while you were away). The shell is built so both have a
place, and so new screens use one style instead of being restyled later.

## The shell

`src/app/(app)/layout.tsx` wraps every app page in `AppShell` (`src/components/shell/`). The route
group only shares the layout; URLs are unchanged.

- **The header carries app-level navigation**: the mark in an ink square, the **Home** and
  **Tasks** tabs, the needs-you count, **Setup** and the status spot. Home is `/` and is active on
  chat threads too; Tasks is `/tasks`.
- **The sidebar is the chat list only.** The old footer of page links moved into the header. A
  task run's thread is not a chat and isn't listed (docs/TASKS.md).
- **Needs you** counts every paused task run, the only "waiting on the owner" the server knows
  today. It reads `GET /api/home` with Home's own query (`HOME_QUERY_KEY`, polled every 30 s), so
  the count and Home's Needs you never disagree, and it always links to Home. The endpoint lists
  paused runs by status with no limit, unlike `/api/tasks`' latest 50. Chats left on an approval
  are not counted: nothing stores that per thread yet.
- **Setup** is a menu linking to the existing pages (Model, Connections, Memory, Capabilities).
  Each stays its own page until they are merged; the header shows `/ setup / <page>` on them.
- The shell persists across navigation, so the mobile sidebar overlay closes on every route
  change instead of on remount.

## The panel style

`src/components/ui/panel.tsx` and `src/components/ui/approvalCard.tsx`. Same tokens as the rest
of the app (`globals.css`).

- **One paper ground.** Pages don't add their own tinted backgrounds.
- **Panels**: white (`--card`) with a 1px border, a small mono uppercase label (`Panel`,
  `monoLabel`), rows that divide themselves (`panelRow`) and an optional footnote strip.
- **`PageBar` + `PageBody`**: a page's title and one line about it under the header, then a single
  column of panels.
- **Status dots** (`Status`, `StatusDot`, `RUN_STATUS`): green done, amber waiting, red failed,
  ink pulsing while running. The dot and its words share a colour, so status never relies on the
  dot alone.
- **Ink accents** for counts, toggles and the mark. Compact type: 13px body, 11px mono labels.
- **Amber means something stops on the owner**, plus each page's primary CTA (`primaryButton`).
  `ApprovalCard` (amber border plus a 4px `--brand-soft` ring) is that treatment, shared by the
  chat's approval card, a server's question (`ElicitationCard`) and runs waiting for you on
  `/tasks`. Kinds differ by icon and label, never by colour. The amber `tagClass("waiting")` is for
  the same thing in a row.
- Rejected: big type, warm section bands, soft drop shadows.

`/tasks`, Home and the run page are built this way. The chat thread and the Setup pages still use the
older look.

## Home

`/` (`src/components/home/Home.tsx`), from `GET /api/home`. It is the new-chat screen too: the
page renders `<Thread threadId={null} renderEmpty={…Home…} />`, so Home is the thread's empty
state and the thread lifecycle is unchanged. The first message creates the thread, the URL is
adopted with `replaceState`, and the same `Thread` shows the conversation with no remount.

- **Needs you** (the only amber block, `ApprovalCard`): every paused run, tagged **APPROVE** (an
  approval), **ANSWER** (a connected server's question; an answer is never an approval) or
  **CONNECT** (a server it needs is missing, off or signed out, named from
  `task_run.missing_access`: "mail needs sign-in"), with
  the task, what it waits on, when the run started, what it wrote so far, its summary, and
  **Review** / **Answer** to the run page. A pause of any other kind is tagged **REVIEW**, so a
  tag never claims an approval it isn't. There is no paused-at time yet: the line says when the
  run (or its latest resume) started.
- **Recent runs**: the latest five runs that aren't paused, each with its status, time, what it
  wrote (`writesLine`: "wrote nothing", "3 written · 2 without asking", failures always named)
  and its summary, or a failed run's error. They link to the run page.
- **Coming up**: enabled tasks, soonest first, with their next run; the number of tasks turned
  off is a footnote.
- **The message box** is pinned at the bottom with the example prompts.
- **The fallback** (`showsTasks`): with no paused run, no run at all and no task turned on, Home
  is today's chat hero (`ChatHero`), so a new owner sees what they always saw. Tasks that exist
  but are all off don't count. While the data loads Home is blank, not the hero, so it doesn't
  flash; an error shows the hero.

**The summary is stored, not read from the thread.** Home would otherwise load a checkpoint per
run on every poll. `task_run.summary` (migration `0017_task_run_summary`) is the run's last agent
message with text, capped at 1,000 characters, saved where a run settles: at the end of
`executeTask` and in `syncTaskRun` after a resume. It is cleared with the transcript. The run
page still reads the full report from the thread. Runs from before the column have none.

The write counts come from `task_run_write`, reading only each row's source and its result's
`ok` / `error` fields (`outlinesForRuns`), counted by `countWrites` with the run page's own
failure rule (`failureOf`).

## The run page

`/tasks/runs/<id>` (`src/components/tasks/RunView.tsx`): a `PageBar` with the task, trigger and
status, then a main column and an aside (one column below `lg`).

- **Main**: a failed run's error first; **Cameron's report** (the run's last agent message, as
  markdown); while paused, what it waits on and a **Resume run** bar; the **Transcript**, folded
  and read-only (the chat's `MessageList`, without approval callbacks, not auto-scrolling).
- **Written by this run** (`RunWrites.tsx`), between the waiting bar and the transcript: one row
  per recorded write, MCP calls included: what it did in plain words (`describeWrite`), the tool,
  "ran without asking" or "approved by you", and the time. A write with an undo has an **Undo**
  button (a plain bordered button, not amber: it is not an approval); an undone one is struck
  through and tagged `undone`; a refusal shows under its row. Arguments and result sit behind
  "details".
- **Aside**: the run's facts (trigger, when it was scheduled or asked for, started, finished,
  attempts, the task's description) and **Ran without asking**, the run's fixed grants. A finished
  run with a thread has **Delete transcript**, which asks inline before deleting.
- **Waiting for you** reuses the chat's cards: `ToolActivityGroupCard` for the gated calls (one
  decision per call, `change` to undo) and `ElicitationCard` for a server's question. Decisions
  stay local until every call has one; **Resume run** sends them together (it reads **Send back to
  Cameron** when one is a denial, since a denial sends the step back). A refusal is shown on the
  bar and the decisions reset.
- **Missing access** (`MissingAccessCard.tsx`, amber like the other stops): the servers the run
  waits on, each with what to do ("mail needs sign-in · connect it in Connections"), **Open Connections** and
  **Continue**. Continue posts `{ continue: true }`; the server checks again first, and a
  refusal ("Still can't continue: mail needs sign-in…") shows under the bar. The paused call shows
  in the transcript as not finished: Continue runs it again.
- While the run is `running` the page polls every 2 s and says it can be closed.
- Not yet: "Ask about this run".
