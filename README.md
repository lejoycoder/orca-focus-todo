# Focus Todo

A clean, global personal to-do sidebar plugin for [Orca](https://github.com/orca-app), with **Orca Bot Item binding & real-time status sync** and **bidirectional Obsidian vault sync**.

> **Attribution & License**
> Focus Todo is derived from and inspired by [`csavur/simple-todo`](https://github.com/csavur/simple-todo) by [Celal Savur](https://github.com/csavur), licensed under the [MIT License](LICENSE). We gratefully retain the original MIT license and copyright notice.

## Features

- **Global Personal To-dos**: Multiple lists + `All lists` overview, Markdown cards with interactive sub-checklists, priorities (`Urgent`, `High`, `Medium`, `Low`), due dates & desktop reminders, tags, Orca project color dots, card tints, search, filtering, sorting, and drag-and-drop / keyboard reordering.
- **Orca Bot Item Binding & Live Sync**:
  - Bind any to-do (from its card or inside the New / Edit form) to a local Orca Bot Item, with one-click bot filter pills and instant search by `#number`, `item:<number>`, or title.
  - Background polling every 20 seconds (plus refresh on panel open and a manual refresh button in the header) keeps status badges (`Needs you`, `In progress`, `Waiting`, `Planned`, `Done`, `Canceled`), item titles, and status summaries (questions, wait reasons, close notes) up to date.
  - Remote paired-machine bots (entries carrying a `server` field) are skipped by default and single-bot failures are isolated so an offline peer never stalls polling.
  - Click any `Bot #number` pill to jump directly to that Bot Item's Orca chat tab (or fall back to the Bot's Home workspace if the item has no active chat).
  - **Needs you pinning & persistent status bar toggle**: Open to-dos whose bound Bot Item is `needs_you` automatically pin to the top `Needs you` section and send a one-time desktop notification on first transition. The status bar item stays visible even at `0` open to-dos and clicks directly toggle the Focus Todo panel open or closed.
  - **Quick Toggle & New To-do shortcuts (with full-page fallback)**:
    - `Mod+Alt+Period` (`focus-todo.toggle`): Opens or collapses the Focus Todo sidebar panel without opening the composer.
    - `Mod+Alt+Shift+Period` (`focus-todo.quickAdd`): Opens the Focus Todo panel and focuses the New To-do form.
    - Keeps panel DOM alive across tab switches (`whenHidden: "keep"`) and automatically falls back to your configured `fallbackWorkspace`, last focused workspace, or first local Bot Home folder when triggered from full-page views (such as Activity or Automations) with no active workspace.
  - **Auto-tick on Done**: Controlled by `autoTickOnItemDone` (enabled by default; also toggleable from the list menu). When enabled, bound Bot Items transitioning to `done` automatically tick their to-do and show a sync hint; when disabled, only the status badge updates.
- **Bidirectional Obsidian Vault Sync**:
  - Point `vaultFolder` to a dedicated folder in your Obsidian vault (one Markdown note per list, compatible with the Obsidian Tasks plugin).
  - Bound Bot Items persist inside hidden `%%...%%` comments as `item:<bot>#<number>` (plus `uid:<uid>`), surviving Obsidian Sync round-trips without breaking Obsidian Tasks syntax.
- **Minimal Permissions & Clean Environment**:
  - Does **not** dispatch terminal coding agents, does **not** poll `~/.simple-todo/inbox.md`, and **never** writes into `~/.agents/skills` or `~/.claude/skills`.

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
| `vaultFolder` | `""` | Dedicated Obsidian vault folder for bidirectional Markdown sync. Leave empty for local-only storage. |
| `archiveAfterDays` | `14` | Automatically archive done to-dos after this many days (`0` disables auto-archive). |
| `dueReminders` | `true` | Show desktop notifications when to-dos become due or overdue. |

## Development & Verification

Run the one-command check script (TypeScript strict type-checking in an isolated temp folder, manifest validation, full test suite, and `.orca/` cleanliness check):

```powershell
pwsh -NoProfile -File .\scripts\check.ps1
```

> **Important**: Never leave a `.orca/` directory inside the plugin repository root—Orca refuses to start the plugin worker if `.orca/` is present. `scripts/check.ps1` generates temporary typings outside the repository and verifies cleanliness automatically.
