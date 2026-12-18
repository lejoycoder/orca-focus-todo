# Focus Todo

A clean, global personal to-do sidebar plugin for [Orca](https://github.com/orca-app), with **Orca Bot Item binding & real-time status sync**, **local `store.json` + zero-dependency CLI**, and **top-level category tabs**.

> **Attribution & License**
> Focus Todo is derived from and inspired by [`csavur/simple-todo`](https://github.com/csavur/simple-todo) by [Celal Savur](https://github.com/csavur), licensed under the [MIT License](LICENSE). We gratefully retain the original MIT license and copyright notice.

## Features

- **Top-Level Categories & Collapsible Overview**:
  - Persistent horizontal category pill tabs (`全部` + each category with open-task count badge) right in the panel header for one-click switching.
  - Drag any task card directly onto a category pill to re-categorize it (with drop highlight and undo toast), or pick/change categories in the New / Edit form.
  - Deleting a non-default category safely moves its tasks back to the default category (the default category can never be deleted).
  - Switching to `全部` groups tasks by category with persisted collapse/expand toggles, while keeping `Needs you` pinned above every category group.
  - Supports Markdown cards with interactive sub-checklists, priorities (`Urgent`, `High`, `Medium`, `Low`), due dates & desktop reminders, `#tags`, Orca `project` color dots, card tints, search, filtering, sorting, and drag-and-drop / keyboard reordering.
- **Single Local `store.json` + Zero-Dependency CLI (`bin/focus-todo.mjs`)**:
  - Stores `todos`, `lists` (top-level categories), and `refs` in a single local source-of-truth file: `~/.orca/focus-todo/store.json` (`schemaVersion: 1`, overridable via `ORCA_FOCUS_TODO_DIR`).
  - Smooth first-run migration from legacy `orca.storage` with zero data loss; panel view preferences (`view`, `sort`, `collapsedLists`, filters, colors) remain in `orca.storage`.
  - Uses a thin lockfile (`store.lock` with stale-lock takeover after 5s) + atomic temp-file rename so concurrent CLI and Worker writes never corrupt or lose tasks.
  - Worker watches `store.json` for external CLI updates, immediately syncing the panel, status bar, Bot Item status polling, and due reminders.
- **Orca Bot Item Binding & Live Sync**:
  - Bind any to-do (from its card, inside the New / Edit form, or via CLI `--item <Bot#N>`) to a local Orca Bot Item, with one-click bot filter pills and instant search by `#number`, `item:<number>`, or title.
  - Background polling every 20 seconds (plus refresh on panel open and a manual refresh button in the header) keeps status badges (`Needs you`, `In progress`, `Waiting`, `Planned`, `Done`, `Canceled`), item titles, and status summaries up to date.
  - Remote paired-machine bots (entries carrying a `server` field) are skipped by default and single-bot failures are isolated so an offline peer never stalls polling.
  - Click any `Bot #number` pill to jump directly to that Bot Item's Orca chat tab (or fall back to the Bot's Home workspace if the item has no active chat).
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

# List tasks (defaults to --open)
node bin/focus-todo.mjs list [--category <id|title>] [--open|--done|--all|--archived] [--json]

# Add a task (unknown or omitted --category falls back to the default category)
node bin/focus-todo.mjs add "<text>" [--category <id|title>] [--priority urgent|high|medium|low|none] \
  [--due YYYY-MM-DD] [--tag <t> ...] [--project <p>] [--item <Bot#N>] [--json]

# Mark done or reopen
node bin/focus-todo.mjs done <id|ref> [--undo] [--json]

# Move to an existing category (errors if category does not exist)
node bin/focus-todo.mjs move <id|ref> --category <id|title> [--json]

# Update task fields (use "none" or --clear-tags to clear)
node bin/focus-todo.mjs update <id|ref> [--text <t>] [--category <id|title>] [--priority <p>] \
  [--due <YYYY-MM-DD|none>] [--tag <t> ...] [--clear-tags] [--project <p|none>] [--item <Bot#N|none>] [--json]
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
