# Focus Todo

A clean, global personal to-do sidebar plugin for [Orca](https://github.com/orca-app), with **Orca Bot Item binding & real-time status sync**, **local `store.json` + zero-dependency CLI**, and **top-level category tabs**.

> **Attribution & License**
> Focus Todo is derived from and inspired by [`csavur/simple-todo`](https://github.com/csavur/simple-todo) by [Celal Savur](https://github.com/csavur), licensed under the [MIT License](LICENSE). We gratefully retain the original MIT license and copyright notice.

## Features

- **Slim 2-Layer Header, Top-Level Categories & Collapsible Overview**:
  - Compact 2-layer header: top bar with the `Focus Todo` brand, an amber `N 等你拍板` jump pill shown only when the current view has `Needs you` tasks, and a unified toolbar (`Sort`, `Search`, `Filter`, one-click `✓ 今日` completed-today toggle, `Refresh`, and primary `+ 新建` button); second row is the single horizontal category pill bar (`全部` + each category with open-task count badge and `+` quick add).
  - **Completion-Time Filter & Quick "Completed Today" View**: Click `✓ 今日` in the top bar for one-click access to tasks completed today (click again to return to normal open tasks), or open the Filter popover to filter by **完成时间** (`全部 / 今天 / 昨天 / 近 7 天 / 自定义` local calendar-day start–end range) with an `包含已归档任务` toggle (enabled by default). When active, the list focuses exclusively on matching completed tasks sorted by `doneAt` descending, shows a compact in-place status bar (range summary, count, quick preset switcher, inline date pickers, archived toggle, and `清除`), displays compact completion timestamps (`今天 10:15 完成` / `12-19 18:20 完成`, full local timestamp on hover), and labels archived hits with a light `已归档` badge. Active completion-time ranges stay session-scoped so reopening the panel never hides open tasks unexpectedly.
  - Open tasks start immediately below the category pill bar (no progress bar or redundant `Open N` header), with a collapsible `已完成` section at the bottom for completed tasks (`Archive done` / `Clear done`), and card metadata stays clean without `TODO-N` short-ref clutter (while `store.json` `refs`, ref search, and CLI `<id|ref>` stay 100% compatible).
  - Click any unselected category pill to switch in one click; click `▾` on the currently active non-`全部` category pill to open its compact management menu (rename, delete with safe fallback to the default category, export/import, archived view, and auto-tick toggle). The default category can never be deleted.
  - Drag any task card directly onto a category pill to re-categorize it (with drop highlight and undo toast), or pick/change categories in the New / Edit form.
  - Switching to `全部` groups tasks by category with persisted collapse/expand toggles, while keeping `Needs you` pinned above every category group.
  - Supports Markdown cards with interactive sub-checklists, CJK-aware narrow-sidebar auto-folding (long cards exceeding 5 visual lines collapse cleanly to ~4.5–5 lines with an on-demand `展开` / `收起` toggle while keeping visible top checkboxes directly tickable), priorities (`Urgent`, `High`, `Medium`, `Low`), due dates & desktop reminders, `#tags`, Bot binding badges, card tints, search (including Bot names and refs), Bot/priority/tag/due filtering, top-bar sorting, and drag-and-drop / keyboard (`ArrowUp`/`ArrowDown` on the left `⋮⋮` handle) reordering.
- **Direct Bot & Existing Chat Binding + One-Click Dispatch (Scheme B)**:
  - Bind any to-do directly to an Orca Bot (local or paired remote, e.g. `副机管家 (office-laptop)`) right in the New / Edit form or via CLI `--bot <name>`, and filter/search tasks by Bot (including `未绑定 Bot`).
  - Manually bind, change, or unbind an existing active local Bot chat from the slimmed card `···` menu (`Bind Bot Chat…` / `Change Bot Chat…` / `Unbind Bot Chat`), with local Bot filter pills, search, `Home` badge, and recent activity time. Binding a chat syncs `todo.bot`, clears old auto-bind suppression, immediately refreshes local Bot Items to auto-bind any matching Item in that chat, and displays a compact clickable `💬 <Bot> · <对话标题> ↗` backlink (falling back to `💬 <Bot> · 新聊天 ↗` when untitled).
  - Click the compact paper-plane icon button (`✈`) on any card (with dynamic hover tooltip: `续发到 <Bot> · <对话标题>` / `续发到 <Bot> 对话` / `发给 <Bot>` / `发给 Bot`) to open the inline dispatch bubble:
    - When a local Bot chat is already bound, defaults to **续发当前对话** (`--chat <chatId>`) with a one-click segmented toggle to **另开新聊天** (`--chat new`); switching to another Bot via `临时换人` automatically switches back to **另开新聊天**; if the bound chat was closed, shows a clear prompt to switch to **另开新聊天**.
    - Unbound tasks preselect the last used Bot and write `todo.bot` back on success; press `Enter` in the optional one-line note box to send immediately.
  - Sends a zero-duplication payload via `orca orchestration send --from todo --chat <chatId|new> --type handoff --subject <subject> [--body-file <tmp>]` (adding `--on <server>` for remote Bots): short single-line tasks lift into `--subject` and omit `--body-file` unless an optional `补充说明` note is entered; multi-line tasks lift a short heading into `--subject` and send only the remaining lines (+ optional note) in `--body-file`; overlong (>60 chars), list/quote/code-block, or `-`-prefixed tasks use a short fallback subject (`待办任务` / `续发待办`) with the complete task text in `--body-file`. Resolves newly created local chat IDs (matching `bodyNeedle` when using fallback subjects), automatically renames brand-new chats to the decoupled clean task title via `orca chat rename` (never renaming existing continued chats, and degrading gracefully on error), strips any legacy `focus-todo:` / `todo:` prefixes in card backlinks and chat pickers, updates the card's `todo.botChat` backlink, and optionally jumps straight to the chat (remembering the open-after-send preference).
  - **Automatic Bot Item Binding & Card Deduplication**: When the local Bot creates (or already has) an Item in that bound chat, Bot Item sync automatically binds `todo.botItem` by matching `chatId` (preferring active statuses `needs_you` > `in_progress` > `waiting` > `planned`, then newest closed item) and hides the redundant `💬 <Bot> · … ↗` row on the card. Manually unbinding a Bot Item sets `botChat.autoBindSuppressed` so polling will not re-bind that chat until you bind a chat or send a fresh chat.
  - Backward-compatible with legacy `store.json` files carrying `project` fields without losing data.
- **Single Local `store.json` + Zero-Dependency CLI (`bin/focus-todo.mjs`)**:
  - Stores `todos`, `lists` (top-level categories), and `refs` in a single local source-of-truth file: `~/.orca/focus-todo/store.json` (`schemaVersion: 1`, overridable via `ORCA_FOCUS_TODO_DIR`).
  - Smooth first-run migration from legacy `orca.storage` with zero data loss; panel view preferences (`view`, `sort`, `collapsedLists`, filters, colors) remain in `orca.storage`.
  - Uses a thin lockfile (`store.lock` with stale-lock takeover after 5s) + atomic temp-file rename so concurrent CLI and Worker writes never corrupt or lose tasks.
  - Worker watches `store.json` for external CLI updates, immediately syncing the panel, status bar, Bot Item status polling, and due reminders.
- **Orca Bot Item Binding & Live Sync**:
  - Bind any to-do (from its card, inside the New / Edit form, or via CLI `--item <Bot#N>`) to a local Orca Bot Item, with one-click bot filter pills and instant search by `#number`, `item:<number>`, or title.
  - Background polling every 20 seconds (plus refresh on panel open and a manual refresh button in the header) keeps status badges (`Needs you`, `In progress`, `Waiting`, `Planned`, `Done`, `Canceled`), item titles, concise status summaries (prioritizing `decisions[0].question` → `gist` → `text` for `Needs you`), and full hover details up to date.
  - Remote paired-machine bots (entries carrying a `server` field) are skipped by default and single-bot failures are isolated so an offline peer never stalls polling.
  - Compact Bot Item cards show `[Status] [Bot #N]` on the first line (omitting duplicate long item titles), strictly clamp `Needs you` / `Waiting` / `Canceled` summaries to 2 lines, expose the full item title and complete question/wait/close detail (up to 800 characters) on hover Tooltip, and make the entire Bot Item block clickable (excluding the top-right `×` unbind button) to jump directly to that Bot Item's Orca chat tab (or fall back to the Bot's Home workspace if the item has no active chat).
  - **Needs you pinning & persistent status bar toggle**: Open to-dos whose bound Bot Item is `needs_you` automatically pin to the top `Needs you` section and send a one-time desktop notification on first transition. The status bar item stays visible even at `0` open to-dos and clicks directly toggle the Focus Todo panel open or closed.
  - **Quick Toggle & New To-do shortcuts (with full-page fallback)**:
    - `Mod+Alt+Period` (`focus-todo.toggle`): Opens or collapses the Focus Todo sidebar panel without opening the composer.
    - `Mod+Alt+Shift+Period` (`focus-todo.quickAdd`): Opens the Focus Todo panel and focuses the New To-do form.
    - Keeps panel DOM alive across tab switches (`whenHidden: "keep"`) and automatically falls back to your configured `fallbackWorkspace`, last focused workspace, or first local Bot Home folder when triggered from full-page views with no active workspace.
  - **Auto-tick on Done**: Controlled by `autoTickOnItemDone` (enabled by default; also toggleable from the category menu).
- **Minimal Permissions & Clean Environment**:
  - Does **not** sync Obsidian vaults, does **not** dispatch terminal coding agents, does **not** poll `~/.simple-todo/inbox.md`, and **never** writes into `~/.agents/skills` or `~/.claude/skills`.

## CLI Usage (`bin/focus-todo.mjs`)

Zero external dependencies (requires Node.js 22.18+/24+):

```sh
# List categories with total & open counts
node bin/focus-todo.mjs categories [--json]

# List tasks (defaults to --open; filter by category and/or bound Bot)
node bin/focus-todo.mjs list [--category <id|title>] [--bot <name|none>] [--open|--done|--all|--archived] [--json]

# Add a task (unknown or omitted --category falls back to the default category)
node bin/focus-todo.mjs add "<text>" [--category <id|title>] [--priority urgent|high|medium|low|none] \
  [--due YYYY-MM-DD] [--tag <t> ...] [--bot <name|none>] [--item <Bot#N>] [--json]

# Mark done or reopen
node bin/focus-todo.mjs done <id|ref> [--undo] [--json]

# Move to an existing category (errors if category does not exist)
node bin/focus-todo.mjs move <id|ref> --category <id|title> [--json]

# Update task fields (use "none" or --clear-tags to clear)
node bin/focus-todo.mjs update <id|ref> [--text <t>] [--category <id|title>] [--priority <p>] \
  [--due <YYYY-MM-DD|none>] [--tag <t> ...] [--clear-tags] [--bot <name|none>] [--item <Bot#N|none>] [--json]
```

Set `ORCA_FOCUS_TODO_DIR` to point the CLI (and plugin worker) at an isolated directory for testing or scripts.

## Installation (Local Development Load)

1. Clone this repository:
   ```sh
   git clone https://github.com/lejoycoder/orca-focus-todo.git
   ```
2. Load it into Orca (Orca prints the approval fingerprint on first load):
   ```sh
   orca plugin dev load <path-to-orca-focus-todo>
   ```
3. Verify the plugin is running:
   ```sh
   orca plugin list
   orca plugin logs local.orca-focus-todo
   ```
4. Open the **Focus Todo** panel via the bottom-right status bar button or press `Mod+Alt+Period` to toggle the panel (`Mod+Alt+Shift+Period` to jump straight to New To-do).

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| `autoTickOnItemDone` | `true` | Automatically tick a to-do when its bound Bot Item transitions to `Done`. |
| `fallbackWorkspace` | `""` | Workspace or Bot name (or folder path/basename, e.g. `Shirley` or `~/.orca/bots/shirley`) to open when toggling Focus Todo from a full-page view with no active workspace. Leave empty to use the last focused workspace, or the first local Bot Home folder. |
| `archiveAfterDays` | `14` | Automatically archive done to-dos after this many days (`0` disables auto-archive). |
| `dueReminders` | `true` | Show desktop notifications when to-dos become due or overdue. |

## Development & Verification

Run the one-command check script (TypeScript strict type-checking in an isolated temp folder, manifest validation, full test suite, and `.orca/` cleanliness check):

```powershell
pwsh -NoProfile -File .\scripts\check.ps1
```

> **Important**: Never leave a `.orca/` directory inside the plugin repository root—Orca refuses to start the plugin worker if `.orca/` is present. `scripts/check.ps1` generates temporary typings outside the repository and verifies cleanliness automatically.
