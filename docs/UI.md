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
- **The sidebar is the chat list only.** The old footer of page links moved into the header.
- **Needs you** counts paused task runs from `GET /api/tasks`, the only "waiting on the owner"
  the server knows today. It polls every 30 s and shares the `/tasks` page's query cache. It reads
  the runs that endpoint returns (the latest 50), so an older paused run is not counted. Chats
  left on an approval are not counted: nothing stores that per thread yet.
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

`/tasks` is the first screen built this way. The chat thread and the Setup pages still use the
older look.
